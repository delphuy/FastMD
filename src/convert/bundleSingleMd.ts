/**
 * ★ 单文件 Markdown 导出（功能清单 17 / 功能组 4）：把文档源码里的本地图片引用
 * 内嵌成 data: Base64，产出零外部依赖、单文件即可分享的 .md。
 *
 * 设计意图与边界（沿坑 7 的「块边界保护」思想）：
 * - 扫描目标：Markdown 行内图片 ![alt](src)（含 <含空格> 包裹与 "title" 形态）与
 *   HTML 单行 <img src="…"> 标签；只替换 src 值区间，alt/title/其余属性原样保留。
 * - 必须跳过：围栏代码块（``` / ~~~ 内部整行）与行内代码（反引号内）——代码示例
 *   文本里的伪引用一律不替换也不计数（§4.3 边界用例）。
 * - 跳过协议引用：http(s):// 外链、data:（已内嵌）、blob:（会话态）、asset://
 *   （预览态形态，磁盘态源文不应出现，防御性跳过并保留原样）。
 * - 相对路径以文档目录为基准走 loadDocxAsset（与 Word 导出同口径，.. 越界由其
 *   内部拒绝）；绝对路径经 convertFileSrc 转 asset:// 直读（零 Rust 改动）；
 *   读不到的保留原引用并计入 failed——白名单外的绝对路径同样失败降级，不扩权。
 * - docPath 为空（未保存草稿）时相对路径无法解析：跳过计数，不崩溃。
 *
 * 纯函数核心（§4.3）：scanImageRefs / scanLineImages / maskInlineCode /
 * locateImgSrc / applyReplacements 不做任何 IO，逐分支自证见各函数注释；
 * bundleMarkdownDetailed 仅在其上编排「读字节 → 分类 → 回写」。
 * 契约导出 bundleMarkdownWithBase64(md, docPath) 是其 .md 投影（签名锁定 §1.3-17）。
 */
import { bytesToEmbeddedImageUri, loadDocxAsset, type DocxAsset } from './docxAssets';

/** 扫描产出：一个可内嵌的图片引用（src 值区间已换算为全文偏移） */
interface ImageRef {
  srcStart: number;
  srcEnd: number;
  /** 去掉 <…> 包裹后的引用文本（分类与加载用；空串 = 空引用，计入 skipped） */
  src: string;
}

export interface BundleResult {
  md: string;
  /** 成功内嵌为 data: 的图片数 */
  embedded: number;
  /** 尝试读取但失败（文件缺失/格式不支持/目录未授权），保留原引用 */
  failed: number;
  /** 协议引用 / 未保存草稿的相对路径 / 空引用，保留原样 */
  skipped: number;
}

// ---------- 纯函数核心：扫描（无 IO） ----------

/**
 * 行内代码遮蔽（纯函数）：返回与 content 等长的标记数组，true = 处于反引号代码内。
 * CommonMark 口径：长度 n 的反引号串只能被「恰好长度 n」的后继串闭合；未闭合的
 * 反引号串是字面量、不遮蔽其后内容（防 `` `code`` 整行被误保护）。自证：闭合区间
 * 覆盖开串+内容+闭串，逐字符标记，后继扫描只看标记不看内容。
 */
function maskInlineCode(content: string): boolean[] {
  const prot = new Array<boolean>(content.length).fill(false);
  let j = 0;
  while (j < content.length) {
    if (content[j] !== '`') {
      j++;
      continue;
    }
    let runEnd = j;
    while (runEnd < content.length && content[runEnd] === '`') runEnd++;
    const runLen = runEnd - j;
    // 向后找恰好等长的闭合串；更长/更短的串都跳过（不影响继续找）
    let k = runEnd;
    let close = -1;
    while (k < content.length) {
      if (content[k] === '`') {
        let k2 = k;
        while (k2 < content.length && content[k2] === '`') k2++;
        if (k2 - k === runLen) {
          close = k;
          break;
        }
        k = k2;
      } else {
        k++;
      }
    }
    if (close >= 0) {
      for (let q = j; q < close + runLen; q++) prot[q] = true;
      j = close + runLen;
    } else {
      j = runEnd;
    }
  }
  return prot;
}

/** Markdown 行内图片：![alt](dest)，dest 可 <…> 包裹、可带 "title"；组 2 = 括号内全部 */
const MD_IMG_RE = /!\[([^\]]*)\]\(([^)]*)\)/g;
/** HTML 单行 <img …> 标签（大小写不敏感；\b 防 <imgfoo 误命中） */
const HTML_IMG_RE = /<img\b[^>]*>/gi;

/**
 * 解析 <img …> 标签里 src 属性的值区间（相对标签起点、指向值本体，不含引号）。
 * 逐属性推进而非子串搜 src=：防 data-src 这类属性名误命中（按名边界解析，name
 * 必须整体等于 src）；无值 src（裸属性）不算引用返回 null。自证：i 每轮至少
 * 前进 1 字符（名至少 1 字），无死循环；值区不含收尾 '>'（stop = len-1）。
 */
function locateImgSrc(tag: string): { start: number; end: number } | null {
  const stop = tag.length - 1; // 尾部 '>' 不入内
  let i = 4; // 跳过 '<img'（大小写由 /i 匹配保证）
  while (i < stop) {
    while (i < stop && /[\s/]/.test(tag[i])) i++;
    if (i >= stop) break;
    const nameStart = i;
    while (i < stop && !/[\s=/>]/.test(tag[i])) i++;
    const name = tag.slice(nameStart, i).toLowerCase();
    while (i < stop && /\s/.test(tag[i])) i++;
    if (tag[i] !== '=') continue; // 裸属性（无值）：继续解析下一个
    i++;
    while (i < stop && /\s/.test(tag[i])) i++;
    const quote = tag[i];
    if (quote === '"' || quote === "'") {
      const valStart = i + 1;
      let valEnd = valStart;
      while (valEnd < stop && tag[valEnd] !== quote) valEnd++;
      if (name === 'src') return { start: valStart, end: valEnd };
      i = valEnd + 1;
    } else {
      const valStart = i;
      while (i < stop && !/\s/.test(tag[i])) i++;
      if (name === 'src') return { start: valStart, end: i };
    }
  }
  return null;
}

/**
 * 单行扫描（纯函数）：先遮蔽行内代码，再收图片引用；base = 该行首的全文偏移。
 * 自证要点：
 * - 偏移核对 content.slice(srcStart, srcEnd) === token，算错即防御性丢弃；
 * - 语法头（'![' / '<img'）到 src 尾整个区间任一字符落在行内代码内 → 丢弃
 *   （代码示例里的伪引用不替换也不计数）；
 * - 同行命中升序排列后剔除区间重叠（先到先得，防 <img src="![a](b)"> 嵌套串
 *   被双重替换），追加进全局 refs 时仍保持升序（行基偏移单调递增）。
 */
function scanLineImages(content: string, base: number, refs: ImageRef[]): void {
  const lower = content.toLowerCase();
  if (!content.includes('![') && !lower.includes('<img')) return; // 快速通道
  const prot = maskInlineCode(content);
  const inCode = (start: number, end: number): boolean => {
    if (prot[start]) return true;
    for (let q = start; q < end; q++) {
      if (prot[q]) return true;
    }
    return false;
  };
  const found: ImageRef[] = [];
  MD_IMG_RE.lastIndex = 0;
  for (let m = MD_IMG_RE.exec(content); m; m = MD_IMG_RE.exec(content)) {
    const alt = m[1] ?? '';
    const inner = m[2] ?? '';
    let p = 0;
    while (p < inner.length && /\s/.test(inner[p])) p++;
    let token: string;
    let inside: string;
    if (inner[p] === '<') {
      const gt = inner.indexOf('>', p);
      if (gt === -1) continue; // 残缺 <…> 包裹：放弃该引用（保留原样，不计数）
      token = inner.slice(p, gt + 1);
      inside = inner.slice(p + 1, gt);
    } else {
      let q = p;
      while (q < inner.length && !/\s/.test(inner[q])) q++;
      token = inner.slice(p, q);
      inside = token;
    }
    const srcStart = m.index + 4 + alt.length + p; // '![' + alt + '](' 之后
    const srcEnd = srcStart + token.length;
    if (content.slice(srcStart, srcEnd) !== token) continue; // 偏移自证失败：防御性放弃
    if (inCode(m.index, srcEnd)) continue;
    found.push({ srcStart: base + srcStart, srcEnd: base + srcEnd, src: inside.trim() });
  }
  HTML_IMG_RE.lastIndex = 0;
  for (let m = HTML_IMG_RE.exec(content); m; m = HTML_IMG_RE.exec(content)) {
    const loc = locateImgSrc(m[0]);
    if (!loc) continue;
    const srcStart = m.index + loc.start;
    const srcEnd = m.index + loc.end;
    if (inCode(m.index, srcEnd)) continue;
    found.push({ srcStart: base + srcStart, srcEnd: base + srcEnd, src: content.slice(srcStart, srcEnd).trim() });
  }
  found.sort((a, b) => a.srcStart - b.srcStart);
  for (let i = found.length - 1; i > 0; i--) {
    if (found[i].srcStart < found[i - 1].srcEnd) found.splice(i, 1);
  }
  refs.push(...found);
}

/**
 * 全文扫描（纯函数）：逐行推进（兼容 LF / CRLF / CR，行内容不含换行符，全部偏移
 * 按原文计算、从不重写换行）。围栏代码块状态机（CommonMark 口径）：
 * - 开栏：行首 ≤3 空格 + ```/~~~ ≥3 个；反引号栏的 info 串含反引号 / 波浪栏的
 *   info 串含波浪线 → 不是围栏（当普通行处理，交给行内代码遮蔽兜底）；
 * - 关栏：行首 ≤3 空格 + 同字符 ≥ 开栏长度 + 仅尾随空白；
 * - 栏内整行（含开/关行）不扫描。
 * 自证：行基偏移单调递增且每轮 next > pos（行首即换行符时 next ≥ pos+1），无死循环。
 */
function scanImageRefs(md: string): ImageRef[] {
  const refs: ImageRef[] = [];
  const n = md.length;
  let pos = 0;
  let fenceChar = ''; // '' = 不在围栏内；'`' | '~'
  let fenceLen = 0;
  while (pos < n) {
    let e = pos;
    while (e < n && md[e] !== '\n' && md[e] !== '\r') e++;
    const content = md.slice(pos, e);
    let next = e;
    if (next < n) {
      if (md[next] === '\r') next++;
      if (md[next] === '\n') next++;
    }
    if (fenceChar) {
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(content)) fenceChar = '';
    } else {
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(content);
      const marker = open?.[1] ?? '';
      const info = open?.[2] ?? '';
      const ch = marker[0] ?? '';
      const fenceable = !!open && !(ch === '`' && info.includes('`')) && !(ch === '~' && info.includes('~'));
      if (fenceable) {
        fenceChar = ch;
        fenceLen = marker.length;
      } else {
        scanLineImages(content, pos, refs);
      }
    }
    pos = next;
  }
  return refs;
}

// ---------- 纯函数核心：回写（无 IO） ----------

/**
 * 按引用区间从后往前回写（纯函数）：refs 升序且互不重叠，倒序替换保证未处理区间的
 * 偏移不失真；values[i] 为空的引用（跳过/失败项）原样保留。自证：区间外字符零
 * 改动，CRLF 换行原样通过（偏移全部基于原文）。
 */
function applyReplacements(md: string, refs: ImageRef[], values: Array<string | null>): string {
  let out = md;
  for (let i = refs.length - 1; i >= 0; i--) {
    const value = values[i];
    if (value == null) continue;
    const ref = refs[i];
    out = out.slice(0, ref.srcStart) + value + out.slice(ref.srcEnd);
  }
  return out;
}

// ---------- 编排（IO 只集中在这一层） ----------

/** 跳过的引用协议：外链 / 已内嵌 / 会话态 / 预览态（http://asset.localhost/… 归入 https?） */
const SKIP_PROTO_RE = /^(?:https?|data|blob|asset):/i;
/** Windows 盘符绝对路径（D:\… / D:/…） */
const WIN_ABS_RE = /^[a-zA-Z]:[\\/]/;
/** POSIX 绝对路径 / UNC 网络路径（/… 与 \\server\share\…） */
const ABS_RE = /^(?:\\\\|\/)/;

/**
 * 扫描 → 分类 → 读字节 → data: 内嵌 → 回写，逐项计数：
 * - 协议引用 / 空引用 / 未保存草稿的相对路径 → skipped（保留原样）；
 * - 相对路径以文档目录为基准（与 Word 导出同口径），绝对路径转 asset:// 直读；
 * - 读取失败（含白名单外目录）→ failed（保留原引用，单图失败不影响其余）；
 * - 成功 → bytesToDataUri 内嵌，embedded++。
 * @param md 文档源码（LF / CRLF / CR 均可，换行风格原样保留）
 * @param docPath 文档落盘路径（相对图片的基准目录）；空串 = 未保存草稿
 */
export async function bundleMarkdownDetailed(md: string, docPath: string): Promise<BundleResult> {
  const refs = scanImageRefs(md);
  // 文档目录（与 Workbench 导出链同式）：无分隔符的裸文件名视为无基准目录
  const parent = docPath.replace(/[\\/][^\\/]*$/, '');
  const baseDir = parent && parent !== docPath ? parent : undefined;
  const values: Array<string | null> = new Array(refs.length).fill(null);
  let embedded = 0;
  let failed = 0;
  let skipped = 0;
  for (let i = 0; i < refs.length; i++) {
    const src = refs[i].src;
    if (!src || SKIP_PROTO_RE.test(src)) {
      skipped++;
      continue;
    }
    const isAbs = WIN_ABS_RE.test(src) || ABS_RE.test(src);
    let asset: DocxAsset | null = null;
    try {
      if (isAbs) {
        // 绝对路径：转 asset:// 直读；白名单未放行的目录 fetch 失败 → failed 降级，不扩权
        const { convertFileSrc } = await import('@tauri-apps/api/core');
        asset = await loadDocxAsset(convertFileSrc(src));
      } else if (baseDir) {
        // 相对路径：以文档目录为基准（.. 越界由 loadDocxAsset 内部拒绝 → failed）
        asset = await loadDocxAsset(src, baseDir);
      } else {
        // 未保存草稿：相对路径无基准目录可解析 → skipped
        skipped++;
        continue;
      }
    } catch {
      asset = null; // 单图异常降级：保留原引用，不影响其余图片
    }
    if (!asset) {
      failed++;
      continue;
    }
    values[i] = bytesToEmbeddedImageUri(asset.data, asset.type);
    embedded++;
  }
  return { md: applyReplacements(md, refs, values), embedded, failed, skipped };
}

/**
 * 契约入口（§1.3-17 签名锁定）：返回内嵌完成的单文件 md 全文。
 * 调用方：Workbench.doExportSingleMd（点开导出才动态 import，D4 懒加载口径）。
 */
export async function bundleMarkdownWithBase64(md: string, docPath: string): Promise<string> {
  const result = await bundleMarkdownDetailed(md, docPath);
  return result.md;
}
