/**
 * ★ 预览区标题折叠（功能组2-8）：纯 DOM 工具，无框架依赖。
 *
 * 覆盖两处 DOM：阅读态正文（.read-scroll 内的预览）与分栏态右侧预览栏——
 * 两处都是 markdown-it 渲染的扁平块序列（标题与正文块互为同级兄弟），
 * 折叠即「从标题的下一个兄弟起，到下一个同级或更高级标题前」隐藏。
 *
 * 折叠不持久化：预览重渲染会整块重建 DOM（按钮与隐藏态随之丢失），重渲染后
 * 由引擎的 onHtmlChanged 钩子重新装饰（规格接受「不持久化」口径）。
 * 样式类约定见 global.css「标题折叠」一节：.mk-heading-fold-btn / .mk-heading-folded。
 */

const HEADING_SEL = 'h1,h2,h3,h4,h5,h6';

/** 元素是几级标题（非标题返回 0） */
function headingLevel(el: Element): number {
  const m = /^h([1-6])$/i.exec(el.tagName);
  return m ? Number(m[1]) : 0;
}

/** 给容器内每个标题注入折叠按钮（重渲染后由引擎补调；已有按钮的标题跳过，
 *  保留其折叠态——用于内核未重建 DOM 的场景） */
export function decoratePreviewFoldButtons(root: HTMLElement): void {
  for (const h of root.querySelectorAll(HEADING_SEL)) {
    if (h.querySelector(':scope > .mk-heading-fold-btn')) continue;
    const btn = document.createElement('span');
    btn.className = 'mk-heading-fold-btn';
    // 按钮统一插在标题行最前，锚位稳定；标题里的链接/行内码不受影响
    btn.setAttribute('data-folded', '0');
    btn.setAttribute('aria-hidden', 'true');
    h.insertBefore(btn, h.firstChild);
  }
}

/** 单个标题折叠/展开切换：隐藏（或恢复）其后兄弟，直到下一个同级或更高级标题 */
export function togglePreviewHeadingFold(heading: Element): void {
  const btn = heading.querySelector(':scope > .mk-heading-fold-btn');
  const fold = btn?.getAttribute('data-folded') !== '1';
  const level = headingLevel(heading);
  if (!level) return;
  let sib = heading.nextElementSibling;
  while (sib) {
    const lv = headingLevel(sib);
    if (lv > 0 && lv <= level) break; // 下一个同级/更高级标题：本折叠区到此为止
    sib.classList.toggle('mk-heading-folded', fold);
    sib = sib.nextElementSibling;
  }
  btn?.setAttribute('data-folded', fold ? '1' : '0');
}

/** 点击委托判定：命中折叠交互（按钮或标题本体）时切换并返回 true，其余返回 false。
 *  - 点按钮 → 折叠按钮所属标题；
 *  - 点标题本体也折叠，但链接/图片除外（它们有自己的行为，不吞）。
 *  调用方（引擎 rootRef 捕获监听）负责先问本函数再走链接拦截等既有逻辑。 */
export function handlePreviewFoldClick(target: EventTarget | null, root: HTMLElement): boolean {
  if (!(target instanceof Element)) return false;
  const btn = target.closest('.mk-heading-fold-btn');
  let heading: Element | null = null;
  if (btn && root.contains(btn)) {
    heading = btn.closest(HEADING_SEL);
  } else if (!target.closest('a, img, .mk-heading-fold-btn')) {
    const hit = target.closest(HEADING_SEL);
    if (hit && root.contains(hit)) heading = hit;
  }
  if (!heading) return false;
  togglePreviewHeadingFold(heading);
  return true;
}

/** 全部折叠（阅读态大纲「全部折叠」按钮的 DOM 路线）：逐标题折叠到下一个同级或更高级标题；
 *  level 给定时只折该层级（与 IMarkdownEngine.foldAllHeadings 的可选参数同口径） */
export function foldAllPreviewHeadings(root: HTMLElement, level?: number): void {
  for (const h of root.querySelectorAll(HEADING_SEL)) {
    const own = headingLevel(h);
    if (!own) continue;
    if (level !== undefined && own !== level) continue;
    let sib = h.nextElementSibling;
    while (sib) {
      const lv = headingLevel(sib);
      if (lv > 0 && lv <= own) break; // 下一个同级/更高级标题：本折叠区到此为止
      sib.classList.add('mk-heading-folded');
      sib = sib.nextElementSibling;
    }
    h.querySelector(':scope > .mk-heading-fold-btn')?.setAttribute('data-folded', '1');
  }
}

/** 全部展开（阅读态大纲「全部展开」按钮的 DOM 路线）：清掉全部隐藏态与按钮标记 */
export function unfoldAllPreviewHeadings(root: HTMLElement): void {
  root.querySelectorAll('.mk-heading-folded').forEach((el) => el.classList.remove('mk-heading-folded'));
  root.querySelectorAll('.mk-heading-fold-btn').forEach((el) => el.setAttribute('data-folded', '0'));
}
