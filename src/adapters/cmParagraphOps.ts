/**
 * ★ 段落级操作（功能组1-4）——CM6 侧交互层：行侧浮动手柄 + 拖拽换位 + 快捷键。
 *
 * 坑 3 合规：模块级只保存标签文案等纯配置值（setParagraphOpsLabels 由宿主引擎
 * 的 i18n watch 即时覆盖），绝不保存 EditorView 单例；所有段落动作由宿主引擎
 * 显式传 view（getTableView），或经 keymap / 手柄在各自 view 实例上就地执行。
 *
 * 坑 7 合规：文本重组全部委托 ../utils/mdParagraph 纯算法（语法感知分块），
 * 本层只负责把结果以「单次整篇 replace 事务」落进文档——一次 Ctrl+Z 撤销
 * 整段操作，不产生中间态；移动 null（越界 / 无位移）时直接跳过不派发。
 *
 * 交互形态：
 * - 手柄（.mk-para-handle）：悬停段落时浮现在行号列旁，含拖拽把手 + 上移 /
 *   下移 / 复制三键；mousemove 经 rAF 节流定位，滚动时同步重算坐标。
 * - 拖拽（.mk-para-drop-line）：把手 dragstart 写入自定义 MIME，view.dom 捕获
 *   阶段拦下 dragover / drop（阻止 CM 把拖拽当文本插入），按指针 y 与目标块
 *   首行中点比较得到 before / after 落点，drop 时一次性换位。
 * - 快捷键：Ctrl+Shift+↑ / ↓ 上移 / 下移，Ctrl+Shift+D 复制（均已核实与
 *   md-editor-v3 内核快捷键表、Workbench.onKeydown、@codemirror/commands
 *   defaultKeymap 无冲突）。
 */
import { EditorView, ViewPlugin, keymap, type ViewUpdate } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import {
  duplicateParagraphBlock,
  locateParagraphBlock,
  moveParagraphBlock,
  type ParagraphBlock,
  type ParagraphOpResult,
} from '../utils/mdParagraph';

/** 手柄提示文案：模块级纯配置（英文兜底），宿主引擎经 watch 即时覆盖为当前语言 */
export interface ParagraphOpsLabels {
  up: string;
  down: string;
  duplicate: string;
  drag: string;
}

let paraLabels: ParagraphOpsLabels = {
  up: 'Move paragraph up',
  down: 'Move paragraph down',
  duplicate: 'Duplicate paragraph',
  drag: 'Drag to move paragraph',
};

/** 引擎侧 i18n watch 调用；已有手柄在下次 placeHandle 时拿到新标签 */
export function setParagraphOpsLabels(labels: Partial<ParagraphOpsLabels>): void {
  paraLabels = { ...paraLabels, ...labels };
}

/**
 * 宿主引擎需要向本模块暴露的最小 CM6 视图结构（与既有 CmTableView 契约同构）。
 * ★ 本仓 @codemirror/view 6.43.x 仍是旧版签名：posAtCoords 返回 number | null
 *  （新版返回 {pos, inside} 对象——那是 6.6x+ 的 API，勿照抄官方新文档）；
 *  coordsAtPos 返回 Rect | null，两者与 node_modules 实测 d.ts 一一核对过。
 */
export interface ParaOpsCmView {
  state: {
    doc: { toString(): string; length: number };
    selection: { main: { anchor: number; head: number } };
  };
  dispatch(spec: {
    changes?: { from: number; to: number; insert: string };
    selection?: { anchor: number; head: number };
    scrollIntoView?: boolean;
  }): void;
  focus(): void;
  posAtCoords(coords: { x: number; y: number }): number | null;
  coordsAtPos(pos: number): { left: number; right: number; top: number; bottom: number } | null;
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  readonly scrollDOM: HTMLElement;
}

/**
 * 把纯算法结果落成单次整篇 replace 事务（坑 7：一次 Ctrl+Z 撤销整个操作）。
 * 光标映射裁决：
 * - 移动：光标跟随被移动块——块内保持相对偏移，块外收敛到新块首
 *   （连续按快捷键 / 连续点手柄时始终作用于同一段，符合 Typora 直觉）。
 * - 复制：光标原地不动（用户在原位继续写作）；块后偏移按插入长度平移。
 */
function applyResult(
  view: ParaOpsCmView,
  block: ParagraphBlock,
  result: ParagraphOpResult | null,
  mode: 'move' | 'duplicate',
): boolean {
  if (!result) return false;
  const { anchor, head } = view.state.selection.main;
  const len = block.to - block.from;
  const inBlock = (p: number) => p >= block.from && p <= block.to;
  let newAnchor = anchor;
  let newHead = head;
  if (mode === 'move') {
    newHead = inBlock(head)
      ? result.moved.from + Math.min(head - block.from, len)
      : result.moved.from;
    newAnchor = inBlock(anchor)
      ? result.moved.from + Math.min(anchor - block.from, len)
      : newHead;
  } else {
    const shift = result.text.length - view.state.doc.length;
    if (head > block.to) newHead = head + shift;
    if (anchor > block.to) newAnchor = anchor + shift;
  }
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: result.text },
    selection: { anchor: newAnchor, head: newHead },
    scrollIntoView: mode === 'move',
  });
  view.focus();
  return true;
}

/** 快捷键 / 手柄按钮入口：按当前光标定位块后上移 / 下移一位 */
export function applyParagraphMove(view: ParaOpsCmView, dir: 'up' | 'down'): boolean {
  const text = view.state.doc.toString();
  const block = locateParagraphBlock(text, view.state.selection.main.head);
  if (!block) return false;
  return applyResult(view, block, moveParagraphBlock(text, block, dir), 'move');
}

/** 拖拽 drop 入口：把拖拽块换位到目标块 before / after（无位移时算法返回 null，跳过派发） */
export function applyParagraphMoveTo(
  view: ParaOpsCmView,
  block: ParagraphBlock,
  target: { block: ParagraphBlock; side: 'before' | 'after' },
): boolean {
  const text = view.state.doc.toString();
  return applyResult(view, block, moveParagraphBlock(text, block, target), 'move');
}

/** 快捷键 / 手柄按钮入口：复制当前光标所在块，副本插到原块之后 */
export function applyParagraphDuplicate(view: ParaOpsCmView): boolean {
  const text = view.state.doc.toString();
  const block = locateParagraphBlock(text, view.state.selection.main.head);
  if (!block) return false;
  return applyResult(view, block, duplicateParagraphBlock(text, block), 'duplicate');
}

/** 行侧手柄竖排宽度（与 global.css 的 .mk-para-handle 定宽保持一致） */
const HANDLE_W = 24;

/** 手柄按钮内嵌 SVG（与 @lucide/vue 同源 path，原生 DOM 不能引 Vue 组件） */
const PARA_ICONS = {
  grip:
    '<circle cx="9" cy="5" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="9" cy="19" r="1"/>' +
    '<circle cx="15" cy="5" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="19" r="1"/>',
  up: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  down: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  dup: '<path d="M15 12v6"/><path d="M12 15h6"/><rect x="8" y="8" width="14" height="14" rx="2"/>' +
    '<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
};

function paraIconSvg(inner: string): string {
  return (
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    inner +
    '</svg>'
  );
}

/**
 * 段落手柄插件：实例字段保存自身 view 引用是 CM6 插件的标准做法
 * （实例与 view 一一对应、随 view 销毁，与坑 3 禁止的模块级单例不同源）。
 */
class ParagraphHandlePlugin {
  private view: EditorView;
  private handle: HTMLElement;
  private dropLine: HTMLElement;
  private grip: HTMLElement;
  private block: ParagraphBlock | null = null;
  private lastMouse: { x: number; y: number } | null = null;
  private raf = 0;
  private dragging = false;
  private dragTarget: { block: ParagraphBlock; side: 'before' | 'after' } | null = null;
  private cleanups: Array<() => void> = [];

  constructor(view: EditorView) {
    this.view = view;
    this.handle = document.createElement('div');
    this.handle.className = 'mk-para-handle';
    this.handle.style.display = 'none';

    const mkBtn = (cls: string, icon: string): HTMLElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `mk-para-btn ${cls}`;
      b.innerHTML = paraIconSvg(icon);
      // mousedown 阻止默认：不抢 CM 焦点、不清选区，动作在 click 里执行
      b.addEventListener('mousedown', (e) => e.preventDefault());
      this.handle.appendChild(b);
      return b;
    };

    this.grip = mkBtn('mk-para-grip', PARA_ICONS.grip);
    this.grip.draggable = true;
    const btnUp = mkBtn('mk-para-act', PARA_ICONS.up);
    const btnDown = mkBtn('mk-para-act', PARA_ICONS.down);
    const btnDup = mkBtn('mk-para-act', PARA_ICONS.dup);
    btnUp.addEventListener('click', () => applyParagraphMove(this.view, 'up'));
    btnDown.addEventListener('click', () => applyParagraphMove(this.view, 'down'));
    btnDup.addEventListener('click', () => applyParagraphDuplicate(this.view));

    this.dropLine = document.createElement('div');
    this.dropLine.className = 'mk-para-drop-line';
    this.dropLine.style.display = 'none';
    view.dom.append(this.handle, this.dropLine);

    // 悬停定位：mousemove 记录坐标 + rAF 节流；滚动时重新换算视口坐标
    const onMove = (e: MouseEvent) => {
      this.lastMouse = { x: e.clientX, y: e.clientY };
      this.scheduleSync();
    };
    const onLeave = () => {
      if (!this.dragging) this.hide();
    };
    const onScroll = () => this.scheduleSync();
    view.contentDOM.addEventListener('mousemove', onMove, { passive: true });
    view.contentDOM.addEventListener('mouseleave', onLeave);
    view.scrollDOM.addEventListener('scroll', onScroll, { passive: true });

    // 拖拽：view.dom 捕获阶段拦截 dragover / drop，阻止 CM 把拖拽当文本插入
    const onDragOver = (e: DragEvent) => this.onDragOver(e);
    const onDrop = (e: DragEvent) => this.onDrop(e);
    const onDragLeave = (e: DragEvent) => this.onDragLeave(e);
    view.dom.addEventListener('dragover', onDragOver, true);
    view.dom.addEventListener('drop', onDrop, true);
    view.dom.addEventListener('dragleave', onDragLeave);

    const onDragStart = (e: DragEvent) => this.onDragStart(e);
    const onDragEnd = () => this.endDrag();
    this.grip.addEventListener('dragstart', onDragStart);
    this.grip.addEventListener('dragend', onDragEnd);

    this.cleanups.push(
      () => view.contentDOM.removeEventListener('mousemove', onMove),
      () => view.contentDOM.removeEventListener('mouseleave', onLeave),
      () => view.scrollDOM.removeEventListener('scroll', onScroll),
      () => view.dom.removeEventListener('dragover', onDragOver, true),
      () => view.dom.removeEventListener('drop', onDrop, true),
      () => view.dom.removeEventListener('dragleave', onDragLeave),
      () => this.grip.removeEventListener('dragstart', onDragStart),
      () => this.grip.removeEventListener('dragend', onDragEnd),
    );
  }

  update(u: ViewUpdate): void {
    if (!u.docChanged) return;
    if (!this.lastMouse) {
      this.block = null;
      this.hide();
      return;
    }
    this.scheduleSync();
  }

  destroy(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    for (const off of this.cleanups) off();
    this.cleanups = [];
    this.handle.remove();
    this.dropLine.remove();
  }

  private hide(): void {
    this.handle.style.display = 'none';
  }

  private scheduleSync(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.syncHandle();
    });
  }

  /** 由 lastMouse 重新定位块并刷新手柄（文档变化 / 鼠标移动 / 滚动共用） */
  private syncHandle(): void {
    const m = this.lastMouse;
    if (!m) return;
    if (this.dragging) {
      // 拖拽中手柄钉在原块上跟随，落点线由 dragover 实时更新
      if (this.block) this.placeHandle();
      return;
    }
    const pos = this.view.posAtCoords({ x: m.x, y: m.y });
    const text = this.view.state.doc.toString();
    this.block = pos == null ? null : locateParagraphBlock(text, pos);
    if (!this.block) {
      this.hide();
      return;
    }
    this.placeHandle();
  }

  /** 手柄定位：块首行垂直居中、水平外挂在内容列左缘之外（行号列区域） */
  private placeHandle(): void {
    const b = this.block;
    if (!b) {
      this.hide();
      return;
    }
    const coords = this.view.coordsAtPos(b.from);
    if (!coords) {
      this.hide();
      return;
    }
    // 标签就地同步：语言切换后无需重建 DOM，下一次悬停即生效
    this.grip.title = paraLabels.drag;
    const acts = this.handle.querySelectorAll<HTMLElement>('.mk-para-act');
    const titles = [paraLabels.up, paraLabels.down, paraLabels.duplicate];
    acts.forEach((el, i) => {
      if (titles[i] != null) el.title = titles[i];
    });
    const domRect = this.view.dom.getBoundingClientRect();
    const contentRect = this.view.contentDOM.getBoundingClientRect();
    const top = (coords.top + coords.bottom) / 2 - domRect.top - this.handle.offsetHeight / 2;
    const left = contentRect.left - domRect.left - HANDLE_W - 6;
    if (left < 2) {
      // 无行号列 / 列太窄：退到内容左缘内侧，避免被编辑器视口裁掉
      this.handle.style.left = '2px';
    } else {
      this.handle.style.left = `${Math.round(left)}px`;
    }
    this.handle.style.top = `${Math.round(top)}px`;
    this.handle.style.display = 'flex';
  }

  /** 落点线定位：目标块 before（首行上缘）/ after（末行下缘），横跨内容列宽 */
  private placeDropLine(target: ParagraphBlock, side: 'before' | 'after'): void {
    const coords = this.view.coordsAtPos(side === 'before' ? target.from : target.to);
    if (!coords) {
      this.dropLine.style.display = 'none';
      return;
    }
    const domRect = this.view.dom.getBoundingClientRect();
    const contentRect = this.view.contentDOM.getBoundingClientRect();
    const top = (side === 'before' ? coords.top : coords.bottom) - domRect.top;
    this.dropLine.style.display = 'block';
    this.dropLine.style.top = `${Math.round(top)}px`;
    this.dropLine.style.left = `${Math.round(contentRect.left - domRect.left)}px`;
    this.dropLine.style.width = `${Math.round(contentRect.width)}px`;
  }

  private onDragStart(e: DragEvent): void {
    if (!this.block || !e.dataTransfer) return;
    // 自定义 MIME：CM 原生 drop 只认文本类数据，无法把它误当文本插入
    e.dataTransfer.setData('application/x-mk-para', `${this.block.from}:${this.block.to}`);
    e.dataTransfer.effectAllowed = 'move';
    this.dragging = true;
    this.dragTarget = null;
  }

  private onDragOver(e: DragEvent): void {
    if (!this.dragging || !this.block || !e.dataTransfer) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const pos = this.view.posAtCoords({ x: e.clientX, y: e.clientY });
    const target =
      pos == null ? null : locateParagraphBlock(this.view.state.doc.toString(), pos);
    if (!target || (target.from === this.block.from && target.to === this.block.to)) {
      this.dragTarget = null;
      this.dropLine.style.display = 'none';
      return;
    }
    const coords = this.view.coordsAtPos(target.from);
    if (!coords) {
      this.dragTarget = null;
      this.dropLine.style.display = 'none';
      return;
    }
    // 指针 y 与目标块首行中点比较决定 before / after 落点
    const side: 'before' | 'after' =
      e.clientY < (coords.top + coords.bottom) / 2 ? 'before' : 'after';
    this.dragTarget = { block: target, side };
    this.placeDropLine(target, side);
  }

  private onDrop(e: DragEvent): void {
    if (!this.dragging || !e.dataTransfer) return;
    e.preventDefault();
    e.stopPropagation();
    const { block, dragTarget } = this;
    if (block && dragTarget) applyParagraphMoveTo(this.view, block, dragTarget);
    this.endDrag();
  }

  private onDragLeave(e: DragEvent): void {
    if (!this.dragging) return;
    const to = e.relatedTarget as Node | null;
    if (to && this.view.dom.contains(to)) return;
    this.dragTarget = null;
    this.dropLine.style.display = 'none';
  }

  private endDrag(): void {
    this.dragging = false;
    this.dragTarget = null;
    this.dropLine.style.display = 'none';
  }
}

/** 段落级操作 CM6 扩展：快捷键 + 悬停手柄 / 拖拽插件（经 mdRendererConfig 单点注册，坑 4） */
export const paragraphOpsExtension: Extension = [
  keymap.of([
    { key: 'Mod-Shift-ArrowUp', run: (view: EditorView) => applyParagraphMove(view, 'up') },
    { key: 'Mod-Shift-ArrowDown', run: (view: EditorView) => applyParagraphMove(view, 'down') },
    { key: 'Mod-Shift-d', run: (view: EditorView) => applyParagraphDuplicate(view) },
  ]),
  ViewPlugin.fromClass(ParagraphHandlePlugin),
];
