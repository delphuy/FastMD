/**
 * ★ Wiki 链接 CM6 侧（功能组2-10 · 坑 15）：编辑窗格内 `[[文件名]]` 的
 * 装饰（命中/断链着色）、Ctrl/⌘+点击打开、悬停 250ms 预览上报与 `[[` 名字补全。
 *
 * 坑 3 合规：模块级只有扩展配置、纯函数与 handler 注册表（宿主引擎经
 * setWikiLinkActions 注入 emit 闭包），不持有任何 EditorView 单例；
 * 事件处理器由 CM 每次调用时传入 view，随取随用。
 *
 * 点击口径裁决（规格未约束编辑态点击交互，防误触优先）：Ctrl/⌘+左键打开，
 * 单击不动光标照常编辑；渲染区（阅读/分栏预览）仍是单击直达（走引擎
 * onAnchorClick 拦截，与本扩展无关）。
 *
 * 围栏代码块 / 行内反引号内不装饰、不响应：按 @lezer/markdown 语法树
 * （节点名含 Code/Comment/HTML*）排除；补全源只在 `[[名字` 输入相（无 | #）触发。
 */
import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import { EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { getWikiRenderContext, parseWikiInner, resolveWikiTarget, type WikiLinkParts } from '../utils/wikiLink';

/** CM 侧悬停上报载荷（引擎补 docPath 无必要——Workbench 按 activeDocPath 解析） */
export interface WikiHoverCmPayload {
  /** 屏幕坐标（viewport 系，浮层定位用） */
  x: number;
  y: number;
  target: string;
  anchor: string;
  display: string;
  broken: boolean;
}

/** 宿主引擎注入的动作（MdEditorV3Engine setup 时挂上，卸载置 null） */
export interface WikiLinkActions {
  onOpen(target: string, anchor: string): void;
  onHover(payload: WikiHoverCmPayload): void;
  onHideHover(): void;
}

let actions: WikiLinkActions | null = null;

export function setWikiLinkActions(a: WikiLinkActions | null): void {
  actions = a;
}

/** 悬停延迟（坑 15：250ms） */
const WIKI_HOVER_DELAY = 250;

let hoverTimer: ReturnType<typeof setTimeout> | null = null;
/** 当前悬停目标键（target#anchor）：指针在同链接内移动不重启计时 */
let hoverKey = '';
/** 已真正上抛过 hover（决定离开时要不要发 onHideHover） */
let hoverShown = false;

function cancelHover(): void {
  if (hoverTimer) {
    clearTimeout(hoverTimer);
    hoverTimer = null;
  }
}

/** 单行内 `[[…]]` 命中扫描（from/to 为文档偏移；不合法内容返回空） */
interface WikiHit {
  from: number;
  to: number;
  parts: WikiLinkParts;
}

const WIKI_RE = /\[\[([^\[\]\n]*?)\]\]/g;

function scanLineWiki(lineText: string, lineFrom: number): WikiHit[] {
  const hits: WikiHit[] = [];
  WIKI_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKI_RE.exec(lineText)) !== null) {
    const parts = parseWikiInner(m[1]);
    if (parts) {
      hits.push({ from: lineFrom + m.index, to: lineFrom + m.index + m[0].length, parts });
    }
  }
  return hits;
}

/** 语法树排除：围栏代码 / 行内代码 / 注释 / 混排 HTML 内不算 wiki 链接 */
function inCodeNode(state: EditorState, pos: number): boolean {
  // resolveInner 返回非空 SyntaxNode，但 parent 链向上到根后为 null，须显式可空
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1);
  while (node) {
    const n = node.name;
    if (n.includes('Code') || n === 'Comment' || n.startsWith('HTML')) return true;
    node = node.parent;
  }
  return false;
}

/** 按行找光标所在的 wiki 命中（无则 null） */
function hitAtPos(state: EditorState, pos: number | null): WikiHit | null {
  if (pos == null) return null;
  const line = state.doc.lineAt(pos);
  const hit = scanLineWiki(line.text, line.from).find((h) => pos >= h.from && pos <= h.to);
  return hit && !inCodeNode(state, hit.from + 1) ? hit : null;
}

/** 可视区装饰：命中 .mk-wiki-link，断链追加 .mk-wiki-broken（预览侧同名类共用样式） */
const wikiMarkPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate): void {
      if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
    }
    build(view: EditorView): DecorationSet {
      const { state } = view;
      const ctx = getWikiRenderContext();
      const marks: Range<Decoration>[] = [];
      for (const range of view.visibleRanges) {
        for (let pos = range.from; pos <= range.to; ) {
          const line = state.doc.lineAt(pos);
          for (const hit of scanLineWiki(line.text, line.from)) {
            if (inCodeNode(state, hit.from + 1)) continue;
            const res = resolveWikiTarget(hit.parts.target, ctx.docPath, ctx.files);
            const cls = res.found ? 'mk-wiki-link' : 'mk-wiki-link mk-wiki-broken';
            marks.push(Decoration.mark({ class: cls }).range(hit.from, hit.to));
          }
          pos = line.to + 1;
        }
      }
      return Decoration.set(marks, true);
    }
  },
  { decorations: (v) => v.decorations },
);

/** `[[名字` 相触发的工作区 .md 补全（候选 = 文件基名剥 .md，短路径优先）。
 *  开始输入显示文本（|）或锚点（#）后即退出，只补名字段。 */
function wikiCompletionSource(ctx: CompletionContext): CompletionResult | null {
  const textBefore = ctx.state.sliceDoc(Math.max(0, ctx.pos - 200), ctx.pos);
  const m = /\[\[([^\[\]\n|#]*)$/.exec(textBefore);
  if (!m) return null;
  const query = m[1].trim().toLowerCase();
  const { files } = getWikiRenderContext();
  const options: Completion[] = [];
  for (const f of files) {
    const slash = f.lastIndexOf('\\') > f.lastIndexOf('/') ? f.lastIndexOf('\\') : f.lastIndexOf('/');
    const base = slash < 0 ? f : f.slice(slash + 1);
    if (!/\.md$/i.test(base)) continue;
    const name = base.replace(/\.md$/i, '');
    if (query && !name.toLowerCase().includes(query)) continue;
    const dir = f.replace(/\\/g, '/').slice(0, f.replace(/\\/g, '/').lastIndexOf('/'));
    options.push({
      label: name,
      detail: dir ? `…${dir.slice(-32)}` : '',
      apply: `${name}]]`,
      type: 'text',
    });
  }
  if (!options.length) return null;
  options.sort((a, b) => a.label.length - b.label.length || a.label.localeCompare(b.label));
  return {
    from: ctx.pos - m[1].length,
    options: options.slice(0, 24),
    validFor: /^[^\[\]\n|#]*$/,
  };
}

/** DOM 事件：Ctrl/⌘+左键打开；悬停 250ms 后上抛；离开/换目标取消并收浮层 */
const wikiDomHandlers = EditorView.domEventHandlers({
  mousedown(event: MouseEvent, view: EditorView): boolean {
    if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false;
    const hit = hitAtPos(view.state, view.posAtCoords({ x: event.clientX, y: event.clientY }));
    if (!hit) return false;
    event.preventDefault();
    actions?.onOpen(hit.parts.target, hit.parts.anchor);
    return true;
  },
  mousemove(event: MouseEvent, view: EditorView): boolean {
    const hit = hitAtPos(view.state, view.posAtCoords({ x: event.clientX, y: event.clientY }));
    const key = hit ? `${hit.parts.target}#${hit.parts.anchor}` : '';
    if (key === hoverKey) return false; // 同链接内移动 / 同空白处移动：不动作
    cancelHover();
    hoverKey = key;
    if (!hit) {
      if (hoverShown) {
        actions?.onHideHover();
        hoverShown = false;
      }
      return false;
    }
    const { parts } = hit;
    const res = resolveWikiTarget(parts.target, getWikiRenderContext().docPath, getWikiRenderContext().files);
    const x = event.clientX;
    const y = event.clientY;
    hoverTimer = setTimeout(() => {
      hoverTimer = null;
      if (!hoverKey) return;
      hoverShown = true;
      actions?.onHover({
        x,
        y,
        target: parts.target,
        anchor: parts.anchor,
        display: parts.display,
        broken: !res.found,
      });
    }, WIKI_HOVER_DELAY);
    return false;
  },
  mouseleave(): boolean {
    cancelHover();
    hoverKey = '';
    if (hoverShown) {
      actions?.onHideHover();
      hoverShown = false;
    }
    return false;
  },
});

/** 挂到内核 codeMirrorExtensions（mdRendererConfig 单一注册点，坑 4）。
 *  autocompletion 用 override：仓库无其他补全挂载（内核仅注释提及），
 *  override 确保 `[[` 弹的是且仅是工作区文档名。 */
export const wikiLinkCmExtension: Extension = [
  wikiMarkPlugin,
  wikiDomHandlers,
  autocompletion({ override: [wikiCompletionSource] }),
];
