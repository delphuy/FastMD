/**
 * ★ Wiki 链接核心（功能组2-10 · 坑 15）：`[[文件名]]` 语法的解析、重名解析
 * 与 markdown-it 渲染插件，全部为纯函数 + 模块级渲染上下文（坑 3 同款注入模式：
 * 引擎 / Workbench 调 setter 注入当前文档路径与工作区 .md 索引，本模块不持任何
 * 编辑器实例，可独立单测）。
 *
 * 支持的三种语法（`.md` 后缀可省略）：
 *   [[文件名]]           —— 链接工作区内任意 .md 文档
 *   [[文件名|显示文本]]   —— 自定义链接文字
 *   [[文件名#标题名]]     —— 直达目标文档的某个标题
 * 组合形态 [[文件名#标题|显示文本]] 同样支持（先按 | 分割，再在目标段找 #）。
 *
 * 围栏代码块与行内反引号内不解析：这由 markdown-it 解析管线天然保证——
 * fence 是块级原始 token 不进 inline 规则链；行内 code 由 backticks 规则先于
 * 本规则消费（本规则注册在 link 之前、backticks 之后），无需自行判重。
 *
 * 重名解析优先级（resolveWikiTarget，坑 15 验收点）：
 *   ① 目标带路径段 → 路径后缀精确匹配（完整路径等于或以 /目标 结尾）
 *   ② 目标为裸名 → 当前文档同目录同名优先
 *   ③ 多候选 → 路径最短优先（再按字典序稳定）
 *   ④ 无工作区时调用方传入「当前文档同级目录」清单即可复用同一纯函数
 *   ⑤ 仍无命中 → 断链（渲染 .mk-wiki-broken 弱化样式）
 *
 * 大小写口径：目标 Windows 文件系统不区分大小写，匹配统一 lowercase
 * （保留原路径返回，只影响比较）。
 *
 * 渲染产物：`<a class="mk-wiki-link[ mk-wiki-broken]" data-wiki-target="…"
 * data-wiki-anchor="…">显示文本</a>`——不带 href，避免内核 normalizeLink
 * 把目标名当路径改写；点击拦截在引擎 onAnchorClick 的 href 检查之前完成。
 * 悬停预览渲染（renderWikiSummary）为全转义后的手工粗渲染，不新建
 * markdown-it 实例（零新增依赖红线），不渲染 Mermaid 与图片。
 */
import type { WorkspaceNode } from '../api/types';

/** 解析结果：[[目标|显示]] 拆出的三段（target 恒非空；anchor/display 可为空串） */
export interface WikiLinkParts {
  /** 目标文档名（可带路径段，不含 #锚点；.md 后缀可有可无） */
  target: string;
  /** 显示文本：`|` 后的部分，未指定时取目标名剥 .md */
  display: string;
  /** `#` 后的标题名（无则空串） */
  anchor: string;
}

/** 重名解析结果：path 为命中的工作区绝对路径（原始大小写）；found=false 即断链 */
export interface WikiResolution {
  found: boolean;
  path: string | null;
  display: string;
}

/** 渲染上下文：文档路径由引擎 docPath watch 注入，文件索引由 Workbench 从 ws.tree 派生注入 */
export interface WikiRenderContext {
  docPath: string | null;
  files: readonly string[];
}

const renderCtx: WikiRenderContext = { docPath: null, files: [] };

/** 合并式注入（Partial）：docPath 与 files 由两个调用点分别写，互不覆盖 */
export function setWikiRenderContext(partial: Partial<WikiRenderContext>): void {
  Object.assign(renderCtx, partial);
}

export function getWikiRenderContext(): Readonly<WikiRenderContext> {
  return renderCtx;
}

/** 预览截断上限（坑 15：浮层只取目标文档前 2000 字符） */
export const WIKI_PREVIEW_LIMIT = 2000;

/** 目标名最大长度防御：超长串（误粘贴等）不当作 wiki 语法 */
const WIKI_TARGET_MAX = 512;

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 路径归一化：反斜杠→斜杠、去前缀 ./、lowercase（仅用于比较，不回传） */
function normSeg(p: string): string {
  let s = p.replace(/\\/g, '/').trim().toLowerCase();
  while (s.startsWith('./')) s = s.slice(2);
  return s;
}

function lastSeg(normPath: string): string {
  const i = normPath.lastIndexOf('/');
  return i < 0 ? normPath : normPath.slice(i + 1);
}

function stripMd(name: string): string {
  return name.replace(/\.md$/i, '');
}

/**
 * 解析 `[[...]]` 内部文本。空目标 / 目标为纯锚点（[[#标题]]）/ 仅空白 / 超长
 * 一律返回 null（原样输出，不当作 wiki 语法）——规格只定义三种语法，保守不扩展。
 */
export function parseWikiInner(raw: string): WikiLinkParts | null {
  const inner = raw.trim();
  if (!inner || inner.length > WIKI_TARGET_MAX) return null;
  const bar = inner.indexOf('|');
  const targetSeg = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
  const displayRaw = bar >= 0 ? inner.slice(bar + 1).trim() : '';
  let target = targetSeg;
  let anchor = '';
  const hash = target.indexOf('#');
  if (hash >= 0) {
    anchor = target.slice(hash + 1).trim();
    target = target.slice(0, hash).trim();
  }
  if (!target) return null;
  return { target, display: displayRaw || stripMd(target), anchor };
}

/**
 * 重名解析（纯函数，坑 15 优先级 ①②③④⑤）。
 * @param target  链接目标（可带路径段 / 可省 .md）
 * @param docPath 当前文档绝对路径（同目录优先级的参照；null = 草稿态）
 * @param files  可检索的 .md 绝对路径集合：有工作区 = 全树扁平索引；
 *               无工作区 = 调用方用同级目录清单传入（同样走本函数）
 */
export function resolveWikiTarget(
  target: string,
  docPath: string | null,
  files: readonly string[],
): WikiResolution {
  const raw = target.trim();
  const display = raw ? stripMd(raw) : raw;
  if (!raw) return { found: false, path: null, display };
  const withMd = /\.md$/i.test(raw) ? raw : `${raw}.md`;
  const nRaw = normSeg(raw);
  const nMd = normSeg(withMd);
  // 路径段含 ..（含 ../ 越权相对段）一律不命中：文件索引内不会出现 .. 段，
  // 与其按错误语义匹配不如明确断链
  if (nMd.split('/').includes('..')) return { found: false, path: null, display };
  const isPlain = !/[\\/]/.test(raw);
  const nDoc = docPath ? normSeg(docPath) : null;
  const nDocDir = nDoc ? nDoc.slice(0, nDoc.lastIndexOf('/')) : null;

  let best: string | null = null;
  let bestScore: [number, number] | null = null;
  for (const f of files) {
    const nf = normSeg(f);
    if (!nf) continue;
    let match: boolean;
    if (isPlain) {
      // 裸名：文件基名（含 .md 比较）等于目标（± 后缀）
      const seg = lastSeg(nf);
      match = seg === nRaw || seg === nMd;
    } else {
      // 带路径：整路径精确等于，或以 /目标 结尾的后缀命中
      match = nf === nRaw || nf === nMd || nf.endsWith(`/${nRaw}`) || nf.endsWith(`/${nMd}`);
    }
    if (!match) continue;
    const dirOf = nf.slice(0, nf.lastIndexOf('/'));
    // ② 同目录同名优先（排 0 组）→ ③ 路径最短 → 字典序稳定
    const score: [number, number] = [nDocDir != null && dirOf === nDocDir ? 0 : 1, nf.length];
    if (!bestScore || score[0] < bestScore[0] || (score[0] === bestScore[0] && score[1] < bestScore[1])) {
      best = f;
      bestScore = score;
    }
  }
  return best ? { found: true, path: best, display } : { found: false, path: null, display };
}

/** 工作区树 → .md 文件绝对路径扁平索引（顺序 = 树遍历序；排序交给 resolve） */
export function buildWikiFileIndex(tree: WorkspaceNode | null): string[] {
  const out: string[] = [];
  const walk = (node: WorkspaceNode): void => {
    if (node.kind === 'file' && /\.md$/i.test(node.name)) out.push(node.path);
    for (const c of node.children ?? []) walk(c);
  };
  if (tree) walk(tree);
  return out;
}

// ---------------------------------------------------------------------------
// markdown-it 插件。类型只声明本插件触达的最小接口（结构化兼容真实实例），
// 避免 utils 层 import 内核传递依赖的类型；单测可用任何鸭子类型实例驱动。
// ---------------------------------------------------------------------------

interface WikiToken {
  type: string;
  attrs: [string, string][] | null;
  content: string;
  meta: WikiLinkParts | null;
}

interface WikiInlineState {
  /** 位置均为当前 inline 块的原文偏移 */
  pos: number;
  posMax: number;
  src: string;
  push(type: string, tag: string, nesting: number): WikiToken;
}

interface WikiMarkdownIt {
  inline: { ruler: { before(beforeName: string, ruleName: string, fn: (state: WikiInlineState, silent: boolean) => boolean): void } };
  /**
   * 真实 renderer.rules 的值是 5 参 RenderRule 且索引可 undefined（RenderRuleRecord）。
   * 鸭子接口不引 md-it 类型，值类型放宽为 rest-never 签名即可让 MarkdownIt 结构可赋值
   * （never 对任何参数型协变成立，且任意参数个数都收得下）。
   */
  renderer: { rules: Record<string, ((...args: never[]) => string) | undefined> };
}

/** inline 规则：注册在 link 之前（backticks 在更早位置，行内代码先被吃掉） */
function wikiInlineRule(state: WikiInlineState, silent: boolean): boolean {
  const { src, pos, posMax } = state;
  if (pos + 1 >= posMax) return false;
  if (src.charCodeAt(pos) !== 0x5b /* [ */ || src.charCodeAt(pos + 1) !== 0x5b) return false;
  const close = src.indexOf(']]', pos + 2);
  if (close < 0 || close + 2 > posMax) return false;
  const parts = parseWikiInner(src.slice(pos + 2, close));
  if (!parts) return false;
  if (!silent) {
    const tok = state.push('mk_wiki_link', 'a', 0);
    tok.attrs = null;
    tok.content = parts.display;
    tok.meta = parts;
  }
  state.pos = close + 2;
  return true;
}

/**
 * markdown-it 插件：`[[…]]` → mk_wiki_link token → 渲染为可拦截的裸 <a>。
 * 渲染时经 resolveWikiTarget 判定断链并挂 .mk-wiki-broken；点击时的存在性
 * 判定在 Workbench 用同一纯函数重算（渲染与点击同源，避免两套口径）。
 */
export function wikiLinkMdPlugin(md: WikiMarkdownIt): void {
  md.inline.ruler.before('link', 'mk_wiki_link', wikiInlineRule);
  // 渲染器独立成显式类型 const：直接内联写会被 rest-never 目标类型把参数推断成 never
  const renderRule = (tokens: WikiToken[], idx: number): string => {
    const parts = tokens[idx].meta;
    if (!parts) return '';
    const res = resolveWikiTarget(parts.target, renderCtx.docPath, renderCtx.files);
    const cls = res.found ? 'mk-wiki-link' : 'mk-wiki-link mk-wiki-broken';
    return `<a class="${cls}" data-wiki-target="${escHtml(parts.target)}" data-wiki-anchor="${escHtml(parts.anchor)}">${escHtml(parts.display)}</a>`;
  };
  md.renderer.rules.mk_wiki_link = renderRule;
}

// ---------------------------------------------------------------------------
// 悬停预览的轻量渲染（纯函数）：只读前 2000 字符，全转义后做粗粒度替换，
// 产物只含本函数生成的标签（XSS 面 = 0）；不渲染 Mermaid / 图片 / 表格。
// ---------------------------------------------------------------------------

export interface WikiSummaryRender {
  html: string;
  truncated: boolean;
}

/** 行内粗渲染：先整体转义，再做标记替换（标记符号不受转义影响） */
function inlineRender(s: string): string {
  let t = escHtml(s);
  t = t.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  t = t.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  t = t.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  // 图片 / 链接剥语法保留可见文本（浮层不发资源请求、不做路径解析）
  t = t.replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, '[$1]');
  t = t.replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1');
  return t;
}

/**
 * 目标文档前 2000 字符的浮层渲染：标题统一 h4、列表保序、围栏代码转 pre、
 * 引用转 blockquote、分隔线转 hr；其余行合并为段落。表格行按普通段落呈现
 * （浮层宽度有限，列对齐无意义）。
 */
export function renderWikiSummary(src: string, limit = WIKI_PREVIEW_LIMIT): WikiSummaryRender {
  const truncated = src.length > limit;
  const text = truncated ? src.slice(0, limit) : src;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let listTag: 'ul' | 'ol' | null = null;
  const closeList = (): void => {
    if (listTag) {
      out.push(`</${listTag}>`);
      listTag = null;
    }
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    // 围栏代码：``` / ~~~ 起到闭合行或文档末尾
    const fence = /^\s*(?:```+|~~~+)\s*\S*\s*$/.exec(line);
    if (fence) {
      closeList();
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*(?:```+|~~~+)\s*$/.test(lines[i])) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1; // 跳过闭合行（含未闭合直接到末尾）
      out.push(`<pre class="mk-wiki-pop-pre">${escHtml(body.join('\n'))}</pre>`);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      closeList();
      out.push(`<h4 class="mk-wiki-pop-h">${inlineRender(h[2])}</h4>`);
      i += 1;
      continue;
    }
    const hr = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line);
    if (hr) {
      closeList();
      out.push('<hr class="mk-wiki-pop-hr" />');
      i += 1;
      continue;
    }
    const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      const tag: 'ul' | 'ol' = ul ? 'ul' : 'ol';
      if (listTag !== tag) {
        closeList();
        out.push(`<${tag} class="mk-wiki-pop-list">`);
        listTag = tag;
      }
      out.push(`<li>${inlineRender((ul ?? ol)![1])}</li>`);
      i += 1;
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      closeList();
      const body: string[] = [quote[1]];
      i += 1;
      while (i < lines.length) {
        const q = /^\s*>\s?(.*)$/.exec(lines[i]);
        if (!q) break;
        body.push(q[1]);
        i += 1;
      }
      out.push(`<blockquote class="mk-wiki-pop-quote">${inlineRender(body.join(' '))}</blockquote>`);
      continue;
    }
    if (!line.trim()) {
      closeList();
      i += 1;
      continue;
    }
    // 普通段落：连续非空非结构行合并（表格行也走这里，转义后按文本呈现）
    const para: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const nx = lines[i];
      if (
        !nx.trim() ||
        /^(#{1,6})\s+/.test(nx) ||
        /^\s*[-*+]\s+/.test(nx) ||
        /^\s*\d+[.)]\s+/.test(nx) ||
        /^\s*(?:```+|~~~+)/.test(nx) ||
        /^\s*>\s?/.test(nx) ||
        /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(nx)
      ) {
        break;
      }
      para.push(nx);
      i += 1;
    }
    out.push(`<p class="mk-wiki-pop-p">${inlineRender(para.join(' '))}</p>`);
  }
  closeList();
  return { html: out.join('\n'), truncated };
}
