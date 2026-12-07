/**
 * ★ 文档内查找/替换的纯计算层：命中区间、正则展开与替换结果都在这里算，引擎只做「校验后落盘」。
 *
 * 面板命中列表（SearchHub.fileMatches）、CM 查找高亮（findHighlight.setCmFind）与替换落盘
 * （Workbench.onReplace）严格共用同一个 collectLineHits——只按「行」匹配，关键词含换行不算命中。
 * 这样「第 k 处 / 共 n 处」、引擎当前命中标记、替换的第 k 个区间永远指向同一处文本。
 *
 * 口径两档（坑5）：
 * - 纯文本（isRegex=false）：行内 indexOf + 大小写折叠，与既有实现行为一致；
 * - 正则（isRegex=true）：'gm'/'gim'（m 让 ^/$ 按行锚定，不开 'u' 保持 JS 默认语义），
 *   每行先剥掉行尾 \r 再匹配（CRLF 下 ^/$ 仍锚定可见文本，VSCode 同款）。
 *
 * 正则三条硬口径（断言脚本逐条覆盖）：
 * - 零宽命中（^、$、a*、(?=…) 等）一律跳过：不进面板、不参与替换（避免替换出空串与死循环），
 *   跳过后手动推进 lastIndex（UTF-16 代理对感知，不拆半个字符）；
 *   TODO: [需要人工确认] - VSCode 对零宽命中「可定位但按空串替换」，这里取更稳妥的读法：
 *   直接不计数。若产品要求改为「定位但跳过替换」，只动 collectLineHits 的过滤位即可。
 * - 非法正则（[、( 未闭合）编译失败 → 按无命中处理，绝不抛出；面板用 tryCompileRegex 预判提示；
 * - 替换模板支持 $1..$9（未参与分组 = 空串）、$&（整段命中）、$$（字面 $）；纯文本模式 $ 一律字面量。
 */

/** 「仅限选区」快照区间：文档级字符偏移（UTF-16 code unit），[from, to) 左闭右开 */
export interface SelectionRange {
  from: number;
  to: number;
}

/** 查找口径：大小写 + 正则开关 + 选区范围（null/缺省 = 全文档）+ 当前命中序号 */
export interface FindOptions {
  caseSensitive: boolean;
  isRegex: boolean;
  /** 仅统计完整落在 [from, to) 内的命中；引擎还据此画选区范围装饰 */
  selectionRange?: SelectionRange | null;
  /** 当前命中序号（面板「第 k 处」口径）；缺省/-1 = 只画高亮不定位 */
  matchIndex?: number;
}

/** 行级命中：column 从 1 起（与面板行内定位一致）；lineText 为去掉行尾 \r 的原文 */
export interface LineHit {
  /** 1-based 行号（按 \n 切） */
  line: number;
  /** 1-based 字符列 */
  column: number;
  /** 命中长度（UTF-16 code unit；零宽命中不会出现在结果里） */
  length: number;
  /** 该行行首的全文偏移（含之前所有行的 \r） */
  lineStart: number;
  /** 该行去掉行尾 \r 后的文本 */
  lineText: string;
  /** 正则模式的原始匹配（供 $1..$9/$& 展开）；纯文本模式为 null */
  match: RegExpExecArray | null;
}

export interface MatchRange {
  from: number;
  to: number;
}

export interface ReplaceRequest {
  mode: 'one' | 'all';
  keyword: string;
  replacement: string;
  caseSensitive: boolean;
  /** 坑5.3：正则模式替换展开 $1..$9/$&/$$；纯文本模式 $ 为字面量 */
  isRegex: boolean;
  /** 「仅限选区」快照（null/缺省 = 全文档） */
  selectionRange?: SelectionRange | null;
  /** mode='one' 时要替换的命中序号（面板口径） */
  index: number;
}

/** 命中收集熔断（坑5.2：防宽正则 + 超大文档拖死主线程） */
const MATCH_CAP = 2000;

/** 编译查找正则：flags 固定 'gm'/'gim'（行锚定 + 全局）；非法语法返回 null（坑5.1：绝不抛出） */
export function tryCompileRegex(keyword: string, caseSensitive: boolean): RegExp | null {
  try {
    return new RegExp(keyword, caseSensitive ? 'gm' : 'gim');
  } catch {
    return null;
  }
}

/**
 * 零宽命中后手动推进 lastIndex（坑5.2）：不加这一步 exec 会停在同一位死循环。
 * 代理对感知：停在高位代理且下一位是低位代理时一步跨两个 code unit，不拆半个字符。
 */
function bumpLastIndex(re: RegExp, text: string): void {
  const code = text.charCodeAt(re.lastIndex);
  const next = text.charCodeAt(re.lastIndex + 1);
  const surrogatePair = code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
  re.lastIndex += surrogatePair ? 2 : 1;
}

/**
 * 全文收集命中（唯一真相源）：面板列表、引擎当前命中、替换区间全部从这里取数。
 * - 按行匹配：\n 切行、行尾 \r 剥掉（正则 ^/$ 的 CRLF 口径见文件头）；空行不参与匹配；
 * - 选区过滤：命中区间 [from, to) 必须完整落在选区内（编辑后越界的快照先钳制再判）；
 * - 正则零宽命中跳过（见文件头）；非法正则 → 空结果；
 * - cap 熔断：默认 2000；定位第 k 处时传 k+1 提前截断（findMatchAt 的省扫技巧）。
 */
export function collectLineHits(text: string, keyword: string, opts: FindOptions, cap: number = MATCH_CAP): LineHit[] {
  const hits: LineHit[] = [];
  if (!keyword || cap <= 0) return hits;
  const { caseSensitive, isRegex, selectionRange = null } = opts;
  // 选区钳制：面板快照可能因后续编辑越界/倒置，这里统一收敛到合法区间
  const lo = selectionRange ? Math.max(0, Math.min(selectionRange.from, selectionRange.to)) : 0;
  const hi = selectionRange ? Math.min(text.length, Math.max(selectionRange.from, selectionRange.to)) : text.length;
  if (selectionRange && hi <= lo) return hits;
  const re = isRegex ? tryCompileRegex(keyword, caseSensitive) : null;
  if (isRegex && !re) return hits; // 非法正则 = 无命中（坑5.1：不抛出）
  let line = 0;
  let lineStart = 0;
  for (const raw of text.split('\n')) {
    line += 1;
    const lineText = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (lineText.length > 0) {
      if (re) {
        // 正则：行内 exec 循环；lastIndex 单调推进（非零宽命中天然前进，零宽靠 bump），不会死锁
        re.lastIndex = 0;
        while (re.lastIndex <= lineText.length && hits.length < cap) {
          const m = re.exec(lineText);
          if (!m) break;
          if (m[0].length === 0) {
            if (re.lastIndex > lineText.length) break;
            bumpLastIndex(re, lineText);
            continue;
          }
          const from = lineStart + m.index;
          if (from >= lo && from + m[0].length <= hi) {
            hits.push({ line, column: m.index + 1, length: m[0].length, lineStart, lineText, match: m });
          }
        }
      } else {
        // 纯文本：沿用既有行内 indexOf + 大小写折叠口径
        const hay = caseSensitive ? lineText : lineText.toLowerCase();
        const needle = caseSensitive ? keyword : keyword.toLowerCase();
        let at = hay.indexOf(needle);
        while (at !== -1 && hits.length < cap) {
          const from = lineStart + at;
          if (from >= lo && from + needle.length <= hi) {
            hits.push({ line, column: at + 1, length: needle.length, lineStart, lineText, match: null });
          }
          at = hay.indexOf(needle, at + needle.length);
        }
      }
    }
    lineStart += raw.length + 1; // +1 = 行尾换行符 \n 本身
  }
  return hits;
}

/** 命中区间列表（collectLineHits 的薄封装）；下标与面板「第 k 处」一一对应 */
export function findMatchRanges(text: string, keyword: string, opts: FindOptions): MatchRange[] {
  return collectLineHits(text, keyword, opts).map((h) => {
    const from = h.lineStart + h.column - 1;
    return { from, to: from + h.length };
  });
}

/** 第 index 个命中（面板口径）；cap 技巧：只收集到第 index+1 个就停，大文档不必全量扫。
 *  index 超出 MATCH_CAP = 面板列表里根本不存在这个序号 → 直接 null（绝不击穿共享熔断） */
export function findMatchAt(text: string, keyword: string, opts: FindOptions, index: number): LineHit | null {
  if (index < 0 || index >= MATCH_CAP) return null;
  return collectLineHits(text, keyword, opts, index + 1)[index] ?? null;
}

const REPLACEMENT_TOKEN = /\$(\$|[1-9]|&)/g;

/**
 * 正则替换模板展开（坑5.3）：$1..$9 → 捕获组（未参与分组 = 空串）、$& → 整段命中、$$ → 字面 $。
 * 其余形态保持字面（$0 原样；$10 按 JS replace 语义拆成 $1 + '0'）。纯文本模式不走这里。
 */
export function expandReplacement(match: RegExpExecArray, template: string): string {
  return template.replace(REPLACEMENT_TOKEN, (_whole, token: string) => {
    if (token === '$') return '$';
    if (token === '&') return match[0];
    const group = match[Number(token)];
    return group === undefined ? '' : group;
  });
}

/**
 * 全部替换：按命中区间升序拼接（collectLineHits 保证区间升序且互不重叠，行内命中不会吞掉 \r），
 * 正则模式逐命中展开模板再拼（坑5.3）。
 */
export function replaceAll(
  text: string,
  keyword: string,
  replacement: string,
  opts: FindOptions,
): { text: string; count: number } {
  const hits = collectLineHits(text, keyword, opts);
  if (hits.length === 0) return { text, count: 0 };
  let out = '';
  let cursor = 0;
  for (const h of hits) {
    const from = h.lineStart + h.column - 1;
    const to = from + h.length;
    out += text.slice(cursor, from);
    out += opts.isRegex && h.match ? expandReplacement(h.match, replacement) : replacement;
    cursor = to;
  }
  out += text.slice(cursor);
  return { text: out, count: hits.length };
}
