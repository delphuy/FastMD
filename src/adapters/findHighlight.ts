/**
 * ★ CodeMirror 6 文件内查找高亮/定位（md-editor-v3 内核与代码引擎共用）。
 *
 * 坑3：三引擎 v-show 常驻并存，本模块**不持有任何模块级 EditorView 单例**——
 * 持久状态只放进 StateField（findField），动作一律由引擎把自己的 view 显式传进 setCmFind()。
 * 命中口径完全委托 utils/mdReplace 的 collectLineHits（唯一真相源）：保证「面板第 k 处」、
 * 引擎装饰、替换落盘指向同一处文本；正则/零宽/选区语义全部由 mdReplace 统一裁决。
 *
 * 装饰两层（互不冲突）：
 * - 命中高亮 mk-cm-find / 当前命中 mk-cm-find-cur：按视口逐行收集（性能）；
 * - 「仅限选区」范围标记 mk-find-scope-sel（坑5.4）：独立 mark 装饰，面板存续期间常驻——
 *   命中跳转会覆盖 CM 真实选区，范围只能靠装饰记住，不能靠 selection 本身。
 */
import { StateEffect, StateField, type Extension, type Range, type TransactionSpec } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';

import { collectLineHits, type FindOptions } from '../utils/mdReplace';

/** 调用方（引擎）发来的查找请求：引擎把自己的 view 一并传入（坑3：宿主传 view） */
export interface FindRequest extends FindOptions {
  keyword: string;
}

/** 派发后的持久状态：selectionRange 归一为 null（不带 undefined），其余字段全量必填 */
interface FindState extends Required<FindRequest> {
  curFrom: number;
  curTo: number;
}

const NO_HIT = { matchIndex: -1, curFrom: -1, curTo: -1 };

const setFindEffect = StateEffect.define<FindState>();

/** 命中装饰数量熔断（坑5.2：超长文档只标记前 2000 处，防一次性 RangeSet 过大卡主线程） */
const MARK_CAP = 2000;

const findField = StateField.define<FindState>({
  create: () => ({ keyword: '', caseSensitive: false, isRegex: false, selectionRange: null, ...NO_HIT }),
  update: (value, tr) => {
    for (const e of tr.effects) if (e.is(setFindEffect)) return e.value;
    // 文档变更后旧命中偏移全部作废；selectionRange 保留（范围装饰在编辑后按钳制口径续用）
    return tr.docChanged ? { ...value, ...NO_HIT } : value;
  },
});

const markDeco = Decoration.mark({ class: 'mk-cm-find' });
const curDeco = Decoration.mark({ class: 'mk-cm-find mk-cm-find-cur' });
/** 「仅限选区」范围装饰：与命中高亮完全独立的一层（坑5.4） */
const scopeDeco = Decoration.mark({ class: 'mk-find-scope-sel' });

function buildDecorations(view: EditorView): DecorationSet {
  const s = view.state.field(findField);
  const sel = s.selectionRange ?? null;
  if (!s.keyword && !sel) return Decoration.none;
  const ranges: Range<Decoration>[] = [];
  if (sel) {
    // 编辑后面板快照可能越界/倒置：钳制到当前文档再落装饰，避免装饰区间越界抛错
    const from = Math.max(0, Math.min(sel.from, sel.to, view.state.doc.length));
    const to = Math.min(view.state.doc.length, Math.max(sel.from, sel.to));
    if (to > from) ranges.push(scopeDeco.range(from, to));
  }
  if (s.keyword) {
    let count = 0;
    for (const { from, to } of view.visibleRanges) {
      let pos = from;
      while (pos <= to && count < MARK_CAP) {
        const line = view.state.doc.lineAt(pos);
        // 行尾 \r 剥掉（与 mdReplace 的 CRLF 口径一致）；\r 只会在行尾，不会落进命中区间
        const seg = line.text.endsWith('\r') ? line.text.slice(0, -1) : line.text;
        const hits = collectLineHits(
          seg,
          s.keyword,
          {
            caseSensitive: s.caseSensitive,
            isRegex: s.isRegex,
            // 选区平移到行内坐标；collectLineHits 内部再钳制
            selectionRange: sel ? { from: sel.from - line.from, to: sel.to - line.from } : null,
          },
          MARK_CAP - count,
        );
        for (const h of hits) {
          const start = line.from + h.column - 1;
          const end = start + h.length;
          ranges.push((start === s.curFrom && end === s.curTo ? curDeco : markDeco).range(start, end));
          count += 1;
          if (count >= MARK_CAP) break;
        }
        pos = line.to + 1;
      }
      if (count >= MARK_CAP) break;
    }
  }
  return Decoration.set(ranges, true); // 排序合并：scope 装饰与命中装饰的添加顺序不保证
}

const findHighlightPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(setFindEffect)))) {
        this.decorations = buildDecorations(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

export const mkFindExtension: Extension = [findField, findHighlightPlugin];

/** 第 index 个命中的绝对偏移（口径与面板完全一致：同一 collectLineHits、同一选区过滤） */
function matchRangeAt(doc: string, keyword: string, opts: FindOptions, index: number): { from: number; to: number } | null {
  const hit = collectLineHits(doc, keyword, opts, index + 1)[index];
  if (!hit) return null;
  const from = hit.lineStart + hit.column - 1;
  return { from, to: from + hit.length };
}

/**
 * 查找/清除统一入口（引擎调）：null view 直接 false。
 * - keyword 为空 = 清除（含选区范围装饰）；
 * - matchIndex >= 0 = 定位第 index 个命中：派发真实 selection + 滚动居中
 *   （坑5.4 依赖：用户原选区已由独立装饰记下，这里覆盖 selection 不会丢范围）；
 * - 参数没变则幂等跳过（selectionRange 做 from/to 深比较）。
 */
export function setCmFind(view: EditorView | null, req: FindRequest): boolean {
  if (!view) return false;
  const { keyword, caseSensitive, isRegex, selectionRange = null, matchIndex = -1 } = req;
  const cur = view.state.field(findField, false);
  const selSame =
    (cur?.selectionRange ?? null) === selectionRange ||
    (!!cur?.selectionRange &&
      !!selectionRange &&
      cur.selectionRange.from === selectionRange.from &&
      cur.selectionRange.to === selectionRange.to);
  if (
    cur &&
    cur.keyword === keyword &&
    cur.caseSensitive === caseSensitive &&
    cur.isRegex === isRegex &&
    selSame &&
    cur.matchIndex === matchIndex
  ) {
    return true;
  }
  const opts: FindOptions = { caseSensitive, isRegex, selectionRange };
  const range = keyword && matchIndex >= 0 ? matchRangeAt(view.state.doc.toString(), keyword, opts, matchIndex) : null;
  const next: FindState = {
    keyword,
    caseSensitive,
    isRegex,
    selectionRange,
    matchIndex: range ? matchIndex : -1,
    curFrom: range?.from ?? -1,
    curTo: range?.to ?? -1,
  };
  const effects: StateEffect<unknown>[] = [setFindEffect.of(next)];
  const tr: TransactionSpec = { effects };
  if (range) {
    tr.selection = { anchor: range.from, head: range.to };
    effects.push(EditorView.scrollIntoView(range.from, { y: 'center' }));
  }
  view.dispatch(tr);
  return true;
}
