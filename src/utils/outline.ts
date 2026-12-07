import type { OutlineItem } from '../stores/editorStore';

/**
 * 从 Markdown 文本提取标题大纲（跳过代码块内的 # 行）。
 * 原 editorStore 与 MdEditorV3Engine 各有一份相同实现（P2-20 重复实现），
 * 此收为唯一实现：editorStore.syncFromContent（状态/字数统计）与
 * MdEditorV3Engine（大纲 UI 的 outline emit）共用，行为不变。
 */
export function extractOutline(content: string): OutlineItem[] {
  const items: OutlineItem[] = [];
  let inCode = false;
  let index = 0;
  content.split('\n').forEach((raw, i) => {
    const line = raw.trimEnd();
    if (/^(```|~~~)/.test(line.trim())) {
      inCode = !inCode;
      return;
    }
    if (inCode) return;
    const m = /^(#{1,6})\s+(.*)$/.exec(line);
    if (m) {
      items.push({
        index: index++,
        text: m[2].replace(/#+\s*$/, '').trim(),
        level: m[1].length,
        line: i + 1,
      });
    }
  });
  return items;
}

/** 有直接子标题的标题行号集合（大纲树「可折叠」节点 = 下一条标题更深层级）。
 *  「全部折叠」收拢到只剩顶层条目；无子节点的叶子标题不进集合（折了也没有可隐藏的子树） */
export function collapsibleOutlineLines(items: OutlineItem[]): number[] {
  const lines: number[] = [];
  for (let i = 0; i < items.length; i++) {
    const next = items[i + 1];
    if (next && next.level > items[i].level) lines.push(items[i].line);
  }
  return lines;
}

/** 按折叠标题集合过滤出可见的大纲条目：任一祖先标题处于折叠态，其后代条目全部隐藏。
 *  - 集合是内存级状态（editorStore.collapsedHeadings，切文档即清空），不随编辑校正；
 *  - 集合里的行号若已漂移到当前大纲之外（上方增删行），按「不命中」静默失效处理。
 *  大纲面板（OutlinePanel）与右缘浮标（OutlineRail）共用本实现，两处树态一致（P2-20）。 */
export function filterCollapsedOutline(
  items: OutlineItem[],
  collapsed: ReadonlySet<number>,
): OutlineItem[] {
  if (collapsed.size === 0) return items;
  const out: OutlineItem[] = [];
  // 仍在折叠区间内的祖先栈：出现同级或更浅标题即弹栈（上方折叠区已到边界）
  const stack: OutlineItem[] = [];
  for (const item of items) {
    while (stack.length > 0 && stack[stack.length - 1].level >= item.level) stack.pop();
    if (stack.length > 0) continue; // 落在某个折叠祖先的区间内 → 隐藏
    out.push(item);
    if (collapsed.has(item.line)) stack.push(item);
  }
  return out;
}
