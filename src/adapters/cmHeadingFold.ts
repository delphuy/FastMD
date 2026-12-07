/**
 * ★ CM6 标题折叠（功能组2-8）：折叠状态 + 快捷键 + 全折/全展纯函数。
 *
 * 设计边界（为什么没有自写 foldService / foldGutter）：
 * 1. 折叠区间不自算：内核 markdown() 扩展（@codemirror/lang-markdown）自带的
 *    headerIndent foldService 已按语法树给出「标题行 → 下一个同级或更高级标题前」
 *    的区间（围栏代码块内的 # 天然不参与），自写一份只会因 facet 先序被内核抢先，
 *    变成永不生效的死代码。本文件只补内核缺的三块：foldState（codeFolding）、
 *    快捷键、批量折叠句柄。
 * 2. 不加 foldGutter：应用侧行号是 data-ln 属性 + ::before 负边距画的（见
 *    cmLineNumber.ts 记录的取舍——真实 gutter 列与负边距行号条几何相撞，内核自身
 *    也不注册任何 gutter）。折叠入口按规格走降级路线：大纲面板按钮 + Ctrl/⌘+Shift+[ ]。
 *
 * 坑 3 合规：模块级只有扩展配置与纯函数，不持有任何 EditorView 单例；
 * 批量操作所需的 view 由宿主引擎（MdEditorV3Engine）经 getTableView() 传入。
 */
import {
  codeFolding,
  foldable,
  foldEffect,
  foldedRanges,
  toggleFold,
  unfoldCode,
  unfoldEffect,
} from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { extractOutline } from '../utils/outline';

/** 经 mdRendererConfig 的 codeMirrorExtensions 钩子挂进内核唯一 config()：
 *  codeFolding 提供 foldState（折叠区间存储 + 「…」占位，占位可点击展开） */
export const headingFoldExtension: Extension = [
  codeFolding(),
  keymap.of([
    // Ctrl/⌘+Shift+[：光标处标题折叠/展开切换（toggleFold：已折叠则展开）
    { key: 'Mod-Shift-[', run: toggleFold, preventDefault: true },
    // Ctrl/⌘+Shift+]：光标处展开（对未折叠处为无害空操作）
    { key: 'Mod-Shift-]', run: unfoldCode, preventDefault: true },
  ]),
];

/** 批量折叠所需的最小 CM6 视图结构（引擎按 getTableView() 的既有口径传引用，
 *  运行时即内核真实 EditorView，与 @codemirror/language 同为扁平共享实例） */
export interface HeadingFoldView {
  state: EditorState;
  dispatch(spec: { effects?: unknown }): void;
}

/** 列出当前已折叠的全部区间（foldedRanges 装饰集 → 普通数组） */
function listFoldedRanges(state: EditorState): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  const cur = foldedRanges(state).iter();
  while (cur.value) {
    out.push({ from: cur.from, to: cur.to });
    cur.next();
  }
  return out;
}

/** 枚举当前文档全部标题的折叠区间（标题行起，到下一个同级或更高级标题前，文档末自然闭合）。
 *  区间由内核 headerIndent 给出（foldable 查语法树），这里只做「标题行枚举」——
 *  复用 utils/outline.ts 的唯一大纲实现（P2-20），保证与大纲面板看到的标题集合一致。
 *  level 给定时只取该层级的标题（缺省 = 全部层级）。 */
export function headingFoldRanges(
  view: HeadingFoldView,
  level?: number,
): { from: number; to: number }[] {
  const { doc } = view.state;
  const ranges: { from: number; to: number }[] = [];
  for (const item of extractOutline(doc.toString())) {
    if (level !== undefined && item.level !== level) continue;
    // 行号口径为 1-based 且以 \n 切行；行号越界（编辑中的瞬态）钳到文档末行
    const line = doc.line(Math.min(item.line, doc.lines));
    const range = foldable(view.state, line.from, line.to);
    if (range) ranges.push({ from: range.from, to: range.to });
  }
  return ranges;
}

/** 全部折叠：对未折叠的标题区间逐个派发 foldEffect（一次事务 = 一步撤销）。
 *  逐区间全折而非只折最外层：展开外层后内层仍保持折叠，层级递进展开（手风琴式）。 */
export function foldAllHeadingsInCm(view: HeadingFoldView, level?: number): void {
  const folded = listFoldedRanges(view.state);
  const effects = headingFoldRanges(view, level).filter(
    (r) => !folded.some((f) => f.from === r.from && f.to === r.to),
  );
  if (effects.length > 0) view.dispatch({ effects: effects.map((r) => foldEffect.of(r)) });
}

/** 全部展开：应用内除标题外没有其他折叠入口，foldedRanges 里只可能是标题折叠，逐区间反向派发 */
export function unfoldAllHeadingsInCm(view: HeadingFoldView): void {
  const effects = listFoldedRanges(view.state);
  if (effects.length > 0) view.dispatch({ effects: effects.map((r) => unfoldEffect.of(r)) });
}
