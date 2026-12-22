/** 编辑区与预览共用层级计数。只替换可见标记，保留 Markdown 源文和撤销记录。 */
import { syntaxTree } from '@codemirror/language';
import { Decoration, ViewPlugin, WidgetType, type EditorView, type ViewUpdate } from '@codemirror/view';

export class ListMarkers {
  private levels: { ordered: boolean; value: number }[] = [];

  open(ordered: boolean, start = 1) {
    // 缩进前的 2. 可能成为首个子项，子列表从 1 重新编号。
    this.levels.push({ ordered, value: this.levels.length ? 0 : start - 1 });
  }

  close() {
    this.levels.pop();
  }

  next() {
    const current = this.levels.at(-1);
    if (!current) return '';
    current.value++;
    if (!current.ordered) return ['●', '○', '–'][(this.levels.length - 1) % 3];
    const parts = [];
    for (let i = this.levels.length - 1; i >= 0 && this.levels[i].ordered; i--) {
      parts.unshift(this.levels[i].value);
    }
    return parts.length === 1 ? parts[0] + '.' : parts.join('.');
  }
}

class ListLabel extends WidgetType {
  constructor(readonly label: string) { super(); }
  eq(other: ListLabel) { return other.label === this.label; }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'mk-list-label';
    span.textContent = this.label;
    return span;
  }
}

function labels(view: EditorView) {
  const markers = new ListMarkers();
  const ranges: ReturnType<Decoration['range']>[] = [];
  const { from, to } = view.viewport;
  syntaxTree(view.state).iterate({
    to,
    enter(node) {
      if (node.name === 'OrderedList' || node.name === 'BulletList') {
        const ordered = node.name === 'OrderedList';
        const mark = ordered && node.node.firstChild?.firstChild;
        markers.open(ordered, mark ? parseInt(view.state.sliceDoc(mark.from, mark.to), 10) : 1);
      } else if (node.name === 'ListMark') {
        const label = markers.next();
        if (label && node.from >= from) {
          ranges.push(Decoration.replace({ widget: new ListLabel(label) }).range(node.from, node.to));
        }
      } else if (!['Document', 'ListItem', 'Blockquote'].includes(node.name)) {
        return false;
      }
    },
    leave(node) {
      if (node.name === 'OrderedList' || node.name === 'BulletList') markers.close();
    },
  });
  return Decoration.set(ranges);
}

export const listMarkerExtension = ViewPlugin.define(view => ({
  decorations: labels(view),
  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.decorations = labels(update.view);
    }
  },
}), { decorations: plugin => plugin.decorations });
