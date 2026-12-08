/**
 * ★ 段落级操作（功能组1-4）——块识别与移动/复制的纯算法层（坑 7 裁决）。
 *
 * Markdown 编辑区是 CM6 源码流而非块级 AST 编辑器，这里以行扫描状态机近似
 * CommonMark 块结构，供段落手柄 / 快捷键 / 拖拽三类编辑态入口共用：
 * - 识别为一个整体块（严禁从中间空行拆断拖走）：围栏代码块（``` 与 ~~~，内部
 *   空行不拆）、多行 $$ 公式块、GFM 表格、连续非空行组成的普通块（含连续列表、
 *   连续引用——按空行分隔自然成块）。
 * - 空行是块分隔符：松散列表（条目间有空行）拆成多块，移动粒度即条目段，属
 *   有意裁决——拖走一段比拖走整个列表更符合直觉；引用段内空行同理拆块。
 * - setext 下划线行（--- / ===）不参与打断，天然延续上一行，setext 标题不会被
 *   拦腰拆开；ATX 标题 / 围栏开始 / $$ 开始可打断普通块（GFM 表格不能打断段落，
 *   只能在块首行起始）。
 * - 全部函数只做纯文本变换：分隔符与行尾按字节原样保留（CRLF 守恒），移动 /
 *   复制各产出一份新全文，由适配层用单次 CM6 Transaction 整篇替换（坑 7：
 *   一次 Ctrl+Z 撤销整个操作）。
 */

/** 一个 Markdown 块在原文中的字符区间：from 含、to 不含（to 为末行内容结尾，不含尾随换行） */
export interface ParagraphBlock {
  from: number;
  to: number;
}

/** 移动方向：'up' / 'down' 与相邻块换位；对象形式用于拖拽落点——移动到目标块的 before / after */
export type ParagraphMoveDir =
  | 'up'
  | 'down'
  | { block: ParagraphBlock; side: 'before' | 'after' };

/** 移动 / 复制的结果：新全文 + 被移动（或新副本）块在新文中的区间 */
export interface ParagraphOpResult {
  text: string;
  moved: ParagraphBlock;
}

interface ScanLine {
  /** 行内容起点（不含行尾符） */
  start: number;
  /** 行内容终点（不含行尾符） */
  end: number;
}

/** 按行切片：兼容 \r\n / \n / 孤立 \r 三种行尾，行内容不含行尾符 */
function splitLines(text: string): ScanLine[] {
  const lines: ScanLine[] = [];
  const n = text.length;
  let i = 0;
  while (i <= n) {
    // 末尾空行（文本以换行结束）：不产出哨兵行，循环在 i === n 时补最后一行
    const start = i;
    let end = start;
    while (end < n && text[end] !== '\r' && text[end] !== '\n') end++;
    lines.push({ start, end });
    if (end >= n) break;
    // 跳过行尾符（\r\n 算一个）
    i = text[end] === '\r' && end + 1 < n && text[end + 1] === '\n' ? end + 2 : end + 1;
  }
  return lines;
}

/** 空行：仅含空格 / 制表符（CommonMark 口径） */
function isBlank(content: string): boolean {
  return /^[\t ]*$/.test(content);
}

/** 围栏开始：0-3 空格缩进 + ``` 或 ~~~（反引号串 info 不得含反引号，波浪串 info 不得含波浪，CommonMark §4.5）。
 *  导出供 MdEditorV3Engine 的粘贴编排复用（坑 6 ②级：光标在围栏内时不做富文本转换） */
export function matchFenceOpen(content: string): { ch: '`' | '~'; len: number } | null {
  const m = /^ {0,3}(`{3,}|~{3,})([\s\S]*)$/.exec(content);
  if (!m) return null;
  const fence = m[1];
  const info = m[2];
  const ch = fence[0] as '`' | '~';
  if (ch === '`' && info.includes('`')) return null;
  if (ch === '~' && info.includes('~')) return null;
  return { ch, len: fence.length };
}

/** 围栏结束：0-3 空格 + 同字符围栏（长度 ≥ 开始串）+ 行尾空白（与 matchFenceOpen 成对导出） */
export function matchFenceClose(content: string, ch: '`' | '~', len: number): boolean {
  const m = new RegExp(`^ {0,3}(${ch === '`' ? '`{3,}' : '~{3,'})[ \\t]*$`).exec(content);
  return !!m && m[1].length >= len;
}

/** $$ 公式块判定：single = 单行 $$…$$ 自闭合；open = 起始多行公式块 */
type MathKind = 'none' | 'single' | 'open';

function mathKind(content: string): MathKind {
  const s = content.trim();
  if (!s.startsWith('$$')) return 'none';
  // 单行形态要求首尾均为 $$ 且总长 ≥ 4（$$$$ 是空内容的单行公式；$$ 只算开启符）
  if (s.length >= 4 && s.endsWith('$$')) return 'single';
  return 'open';
}

/** GFM 表格分隔行：含 |，剥去首尾管道后每格均为 :--: 形分隔（空格容忍，空格非法） */
function isTableDelimiter(content: string): boolean {
  if (!content.includes('|')) return false;
  let s = content.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  if (!s) return false;
  return s.split('|').every((cell) => /^:?-+:?$/.test(cell.trim()));
}

/** ATX 标题：0-3 空格 + 1-6 个 # + 空白或行尾（CommonMark §4.2） */
function isAtxHeading(content: string): boolean {
  return /^ {0,3}#{1,6}(?:[ \t]+|$)/.test(content);
}

/**
 * 扫描全文的块结构（按位置升序；块间为空行或被结构打断处的行尾）。
 * 导出供算法断言与拖拽落点换算复用，业务层一般只经 locate 间接消费。
 */
export function listParagraphBlocks(text: string): ParagraphBlock[] {
  const lines = splitLines(text);
  const n = lines.length;
  const blocks: ParagraphBlock[] = [];
  const at = (i: number) => text.slice(lines[i].start, lines[i].end);
  let i = 0;
  while (i < n) {
    if (isBlank(at(i))) {
      i++;
      continue;
    }
    const from = lines[i].start;

    // 围栏代码块：吃到闭合行或文档末尾（未闭合 → 整体到 EOF），内部空行不拆断
    const fence = matchFenceOpen(at(i));
    if (fence) {
      let last = i;
      let j = i + 1;
      while (j < n) {
        last = j;
        if (matchFenceClose(at(j), fence.ch, fence.len)) {
          j++;
          break;
        }
        j++;
      }
      blocks.push({ from, to: lines[last].end });
      i = j;
      continue;
    }

    // $$ 公式块：单行自闭合；多行吃到首个含 $$ 的行（未闭合 → EOF）
    const mk = mathKind(at(i));
    if (mk !== 'none') {
      let last = i;
      let j = i + 1;
      if (mk === 'open') {
        while (j < n) {
          last = j;
          j++;
          if (at(last).includes('$$')) break;
        }
      }
      blocks.push({ from, to: lines[last].end });
      i = j;
      continue;
    }

    // ATX 标题：单行成块，可打断普通块
    if (isAtxHeading(at(i))) {
      blocks.push({ from, to: lines[i].end });
      i++;
      continue;
    }

    // GFM 表格：仅块首行可起始（GFM 规定表格不能打断段落），表头 + 分隔行起算，
    // 正文行沿用普通块的推进规则（空行 / 围栏 / $$ / ATX 打断）
    const tableStart =
      at(i).includes('|') && i + 1 < n && isTableDelimiter(at(i + 1)) ? i + 2 : i + 1;

    // 普通块（或表格正文）：连续非空行；setext 下划线（---/===）等非空行天然延续；
    // 围栏 / $$ / ATX 可中途打断
    let j = tableStart;
    while (j < n) {
      const c = at(j);
      if (isBlank(c)) break;
      if (matchFenceOpen(c)) break;
      if (mathKind(c) !== 'none') break;
      if (isAtxHeading(c)) break;
      j++;
    }
    blocks.push({ from, to: lines[j - 1].end });
    i = j;
  }
  return blocks;
}

/**
 * 定位偏移所在块：块内任一偏移（含首尾，覆盖代码块内部空行）直接命中；
 * 落在分隔区（空行 / 文档首尾空白）时优先取后一个块，没有则退回前一个；
 * 空文档 / 全空白返回 null。
 */
export function locateParagraphBlock(text: string, offset: number): ParagraphBlock | null {
  const blocks = listParagraphBlocks(text);
  for (const b of blocks) {
    if (offset >= b.from && offset <= b.to) return b;
  }
  let next: ParagraphBlock | null = null;
  let prev: ParagraphBlock | null = null;
  for (const b of blocks) {
    if (!next && b.from > offset) next = b;
    if (b.to < offset) prev = b;
  }
  return next ?? prev;
}

/** 块间重组：把第 i 槽内容与第 j 槽换位（中间槽整体平移一位），分隔符按原位保留 */
function rotateBlocks(
  text: string,
  blocks: ParagraphBlock[],
  i: number,
  j: number,
): ParagraphOpResult {
  const contents = blocks.map((b) => text.slice(b.from, b.to));
  const n = blocks.length;
  // order[m] = 新序列第 m 槽取原块下标：i 槽直达 j 槽，被跨过的槽整体平移一位，
  // 恒等重排拼回原文——保证分隔符与行尾按字节守恒
  const order: number[] = [];
  for (let m = 0; m < n; m++) {
    if (j > i) order.push(m === j ? i : m >= i && m < j ? m + 1 : m);
    else order.push(m === j ? i : m > j && m <= i ? m - 1 : m);
  }
  let out = '';
  let moved: ParagraphBlock = { from: 0, to: 0 };
  for (let m = 0; m < n; m++) {
    const sepStart = m === 0 ? 0 : blocks[m - 1].to;
    out += text.slice(sepStart, blocks[m].from);
    const content = contents[order[m]];
    if (order[m] === i) moved = { from: out.length, to: out.length + content.length };
    out += content;
  }
  out += text.slice(blocks[n - 1].to);
  return { text: out, moved };
}

/**
 * 移动块：'up' / 'down' 与相邻块换位；拖拽对象形式落到目标块 before / after。
 * 越界（首块上移 / 末块下移）、落到自身或原槽位（无位移）返回 null——适配层
 * 依此跳过派发，不产生空事务与多余撤销步；其余按 rotate 语义重组：
 * 分隔符留在原位、只换块内容，空白结构与 CRLF 全域守恒。
 */
export function moveParagraphBlock(
  text: string,
  block: ParagraphBlock,
  dir: ParagraphMoveDir,
): ParagraphOpResult | null {
  const blocks = listParagraphBlocks(text);
  const i = blocks.findIndex((b) => b.from === block.from && b.to === block.to);
  if (i < 0) return null;
  let j: number;
  if (dir === 'up') j = i - 1;
  else if (dir === 'down') j = i + 1;
  else {
    const k = blocks.findIndex(
      (b) => b.from === dir.block.from && b.to === dir.block.to,
    );
    if (k < 0 || k === i) return null;
    // 落点换算成换位下标：拖到目标上方 / 下方，等价于与 k-1 / k（或 k / k+1）换位
    j = dir.side === 'before' ? (i < k ? k - 1 : k) : i < k ? k : k + 1;
  }
  if (j === i || j < 0 || j >= blocks.length) return null;
  return rotateBlocks(text, blocks, i, j);
}

/**
 * 快速复制块：在原块之后插入「空行 + 空行 + 副本」（行尾风格随原文，CRLF 文档
 * 保持 CRLF）。恒以空行分隔，防止副本与相邻段落 / 列表发生惰性延续合并；
 * 返回的 moved 指向新副本区间，光标 ≤ block.to 不受插入影响。
 */
export function duplicateParagraphBlock(
  text: string,
  block: ParagraphBlock,
): ParagraphOpResult | null {
  const copy = text.slice(block.from, block.to);
  if (!copy) return null;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const insert = eol + eol + copy;
  const out = text.slice(0, block.to) + insert + text.slice(block.to);
  const from = block.to + insert.length - copy.length;
  return { text: out, moved: { from, to: from + copy.length } };
}
