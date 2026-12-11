/**
 * ★ 编辑器内核唯一契约（ARCHITECTURE §4）。
 * 业务层只允许依赖此处定义的类型与引擎组件（MdEditorV3Engine / CodeEditorEngine）
 * 暴露的能力；除 adapters/ 下引擎文件外任何文件禁止 import 'md-editor-v3'。
 *
 * 契约分两段（2026-10-09 拆分）：
 * - CommonEngineHandle：语言无关的通用能力，所有引擎必实现；
 * - MarkdownEngineHandle：Markdown 专属能力，仅 MdEditorV3Engine 实现。
 * 对外统一类型 EngineHandle = 通用必选 + Markdown 方法可选（Partial），
 * 业务层调用专属方法须用 `engineRef.value?.setHeading?.(...)` 双层可选链。
 */
import type { EditorMode, ThemeKind } from '../api/types';
import type { OutlineItem } from '../stores/editorStore';
import type { TableOp } from '../utils/mdTable';
import type { BlockFormatKind } from '../utils/mdLineFormat';
import type { FindOptions } from '../utils/mdReplace';

export type { EditorMode, OutlineItem, ThemeKind };

/** 编辑区右键菜单载荷：引擎拦截 contextmenu 后上报，上层据此唤起菜单。
 *  引擎已把光标落到点击处，菜单项只需回调 tableOp / insertTable / setBlockFormat 等 */
export interface EditorCtxPayload {
  x: number;
  y: number;
  /** 右键点是否落在表格块内：false 时只给「插入表格」 */
  inTable: boolean;
  /** 等宽对齐是否可用：长文本表补列宽会撑出数百字符行，故置灰 */
  wideAlignable: boolean;
  /** 上报来源引擎（缺省 = Markdown 引擎，保持既有调用点不变）。
   *  富文本（.mh）没有 Markdown 源码语义，菜单只保留「刷新 / 专注模式」两项视图级动作；
   *  代码引擎同样没有，改为给「搜索 / 复制 / 粘贴代码」三项。
   *  'frame' = HTML/SVG 预览窗格：内容既不是源码也不是可读正文，只给视图三项
   *  （刷新 / 全屏 / 导出为图片），由 frame 再分 svg 与 html。 */
  engine?: 'md' | 'mh' | 'code' | 'frame';
  /** engine='frame' 时说明是哪一种预览框：导出为图片只给 SVG
   *  （HTML 跑在 opaque origin 沙箱里，父页读不到它的画面，栅格化不了）。
   *  'image' = 图片预览面板：宿主是同源普通 DOM，右键在 ImagePreview 根节点上拦，
   *  菜单里刷新 / 全屏 / 预览工具条三档对它都成立（没有源码语义项） */
  frame?: 'html' | 'svg' | 'image';
  /** 阅读态：没有编辑光标、内容也不是源码，故只给视图级动作（搜索 / 复制全文 / 版式 / 切模式），
   *  表格·标题·行内格式这些 Markdown 源码语义项与「显示行号」（只画在 CM 编辑窗格）一并隐去 */
  read?: boolean;
}

/** 语言无关的通用引擎能力（所有引擎必实现） */
export interface CommonEngineHandle {
  /** 滚动到指定行。三态通用：编辑/分栏按 CM 行元素，阅读按 data-line 锚点；
   *  headingIndex >= 0 时按标题序号定位（大纲跳转用，仅 Markdown 引擎生效）。 */
  scrollToLine(line: number, headingIndex?: number): void;
  /** 在光标处插入文本；未挂载或未发生内容变化时返回 false。 */
  insert(text: string): boolean;
  /** 文件内查找高亮：编辑/分栏态 CM6 装饰 + 阅读态预览 mark；空关键词 = 清除。
   *  opts.caseSensitive = 大小写敏感（缺省 false）；
   *  opts.isRegex = 正则模式（仅 CM 系引擎支持；.mh 富文本无纯文本偏移模型，忽略该开关按纯文本匹配）；
   *  opts.matchIndex = 当前命中序号（搜索面板列表口径），CM 系引擎据此强化标记并落成真实选区；
   *  opts.selectionRange = 「仅限选区」快照区间，CM 系引擎据此画范围装饰并只统计区间内命中（坑5.4）；
   *  富文本引擎忽略 isRegex/matchIndex/selectionRange，改用 scrollToMatch 定位 */
  highlight(keyword: string, opts?: Partial<FindOptions>): void;
  /** 「仅限选区」的选区快照源：返回当前真实选区（空选区/无编辑器实例 = null）。
   *  仅 CM 系引擎实现；.mh 与阅读态取不到，调用方据此禁用「仅限选区」 */
  getSelectionRange?(): { from: number; to: number } | null;
  /** 清除全部查找高亮 */
  clearHighlight(): void;
  /** 滚动到第 index 个查找命中并标记为当前命中（可选能力，仅富文本引擎实现——
   *  CSS Custom Highlight API 方案，不触碰 Slate 托管 DOM） */
  scrollToMatch?(index: number): void;
  /**
   * 取当前滚动位置（引擎常驻 v-show 后按标签保存，2026-10-17）。
   * 无滚动宿主（未挂载 / 阅读态容器缺失）返回 0，调用方据此跳过恢复。
   */
  captureScroll?(): number;
  /**
   * 恢复滚动位置。引擎刚从 display:none 切回可见时布局尚未结算（display:none 期间
   * 滚动位置会被浏览器清零），故内部自带重试，调用方 fire-and-forget。
   */
  restoreScroll?(top: number): void;
  /**
   * 取跨会话阅读位置的滚动比例 0~1（阅读位置记忆，功能组3-13，坑13）。
   * 无滚动宿主或宿主不可见返回 null；0 表示已显示的文首。
   */
  captureReadingRatio?(): number | null;
  /**
   * 按比例恢复阅读位置（重开文档回到上次读到的位置）。与 restoreScroll 同源的
   * 逐帧重试，但每帧按当前布局重算像素目标（窗口/字号已变也能对位），且同样受
   * 显式定位（搜索跳转、大纲跳转）作废。调用方 fire-and-forget。
   */
  restoreReadingRatio?(ratio: number): void;
  /** 回到文档顶部（换文档时用：restoreScroll(0) 按「0 不是有效存档」被刻意跳过） */
  scrollToTop?(): void;
  /** 带缓动的回到顶部（码猫双击/右键菜单用；BackTop 浮标走引擎内部同一套缓动） */
  smoothBackToTop?(): void;
  /** 当前阅读进度 0~1：量「读者在看的那一栏」（阅读态 / 分栏预览）。
   *  未挂载或内容不足一屏返回 0——码猫据它决定要不要说「看了一半 / 看完了」 */
  readingProgress?(): number;
  /**
   * 当前阅读位置对应的标题序号（滚动联动：内容滚到哪个标题，大纲选中哪一条）。
   * 量的是「读者在看的那一栏」——md 分栏量预览、阅读态量阅读栏，-1 = 无标题/未挂载。
   */
  activeHeadingIndex?(): number;
  /** 阅读态右键「复制全文」的取文口径（两引擎刻意不同，见各自实现）：
   *  md = 与落盘一致的 Markdown 源码，.mh = 渲染后的纯文本（HTML 源码对读者没用） */
  copyAllText?(): string;
  /** 长图导出用：当前内容列的内容盒宽度（CSS px），让长图行宽与屏幕上所见一致。
   *  量不出返回 0，调用方按中等版式兜底；代码引擎不实现。 */
  getContentWidth?(): number;
}

/** 右键菜单的复制取文口径：仅代码引擎实现——Markdown/富文本没有「复制代码」语义 */
export interface CopyScopeHandle {
  /** 选区非空取选区，无选区取全文 */
  copyScopeText(): string;
}

/** Markdown 专属能力（仅 MdEditorV3Engine 实现；代码引擎不暴露） */
export interface MarkdownEngineHandle {
  /** 用前后缀包裹当前选区（无选区时插入占位文本）：加粗/斜体/链接/图片占位/代码块等格式快捷键 */
  wrapSelection(prefix: string, suffix: string, placeholder?: string): void;
  /** 为光标所在行（或选区覆盖各行）设置 N 级标题（1~6，行首语义，幂等剥旧前缀）。
   *  example = 目标是一整行空行时补进去的示例文字（不传则空行原样不动） */
  setHeading(level: number, example?: string): void;
  /** 逐行为选区覆盖行施加块级格式：引用 / 无序 / 有序（自动编号）/ 任务项（保留勾选态）/ 正文。
   *  既有块标记先剥净再补新标记，各档之间来回转换不会叠加前缀；example 同 setHeading */
  setBlockFormat(kind: BlockFormatKind, example?: string): void;
  /** 切换编辑器页面内全屏（同工具栏 pageFullscreen 图标，F11 快捷键共用） */
  togglePageFullscreen(): void;
  /** 当前是否处于页面内全屏（右键菜单据此显示「全屏」还是「退出全屏」）。
   *  由 md / .mh 引擎实现；代码引擎的全屏类挂在上层 .editor-area 上，状态本就在上层。 */
  isPageFullscreen?(): boolean;
  /** 导出 PDF：md-editor-v3 官方 ExportPDF 机制（window.print 只打印内嵌预览体）。三态通用。 */
  exportPdf(): Promise<void>;
  /** Word 导出用的预览 HTML 快照：同步内容到导出宿主 → 等渲染（mermaid/katex 完成）→ 取 innerHTML。
   *  复用 waitExportPreviewReady 等待机制；编辑态同样可用（宿主恒驻）。 */
  getExportPreviewHtml(): Promise<string>;
  /** 右键「复制为公众号 / 知乎」用的渲染快照：同一条等待链，但**保留 mermaid 源码**
   *  （平台编辑器会剥掉内联 svg，转换层据此降级为代码块），也不做尺寸量测。 */
  getCopyPreviewHtml(): Promise<string>;
  /** 表格编辑：对光标所在表格执行行/列增删、紧凑规整（normalize）或等宽对齐（align-wide）。
   *  返回 false = 光标不在表格内 / 该操作对当前表不适用（如宽表等宽对齐），调用方据此提示 */
  tableOp(op: TableOp): boolean;
  /** 在光标处插入表格骨架（rows 数据行 × cols 列，含表头） */
  insertTable(rows?: number, cols?: number): void;
  /** 焦点交还编辑区：右键菜单项点完焦点停在按钮上，操作后需能直接接着打字 */
  focusEditor(): void;
  /** 段落级移动：把光标所在的语法感知块（utils/mdParagraph.ts，坑 7：围栏代码块内部空行
   *  不切断、$$ 数学块 / GFM 表格 / 连续列表整体算一个块）上移/下移一格。
   *  一次调用 = 一次 CM6 Transaction（单步撤销）；越界（首块上移 / 末块下移）
   *  或其余无位移情形返回 false，调用方据此不提示也不留空撤销步。 */
  moveParagraph?(dir: 'up' | 'down'): boolean;
  /** 快速复制段落：在光标所在块下方插入该块副本（中间补一个空行分隔），光标原位不动，
   *  便于连续微调两份内容；同样单事务完成，返回 false = 光标不在任何可定位块内。 */
  duplicateParagraph?(): boolean;
  /** 标题折叠（功能组2-8）：折叠全部标题区段（可选 level = 只折该层级）。
   *  编辑/分栏态走 CM6 折叠（cmHeadingFold），阅读态无 CM 实例走预览 DOM 折叠
   *  （previewHeadingFold）；折叠不持久化，切文档即清场。仅 Markdown 引擎实现。 */
  foldAllHeadings?(level?: number): void;
  /** 展开全部标题折叠（CM 折叠区间与阅读态 DOM 隐藏态一并清空）。 */
  unfoldAllHeadings?(): void;
  /** 替换图片引用（功能组5-20）：把正文 Markdown 里 oldSrc 的图片改为 newSrc。
   *  lineOrIndex = 预览块 data-line（1 起，优先在该行内匹配防串改），-1 或该行
   *  未命中时全文逐行查找；仅改写 `![...](src)` 的 src 段，alt/title 原样保留。
   *  编辑/分屏态单次 CM6 dispatch（联动脏标记与自动保存），阅读态无 CM 实例时
   *  直接改写 modelValue 单向上报；未找到匹配返回 false。仅 Markdown 引擎实现。 */
  replaceImageSrc?(lineOrIndex: number, oldSrc: string, newSrc: string): boolean;
}

/** 段落源码浮窗载荷：引擎在渲染区（阅读态 / 分栏预览）捕获段落 hover（约 200ms 延时）后
 *  上报，上层把 ParagraphSourcePopover 定位到屏幕坐标 (x, y)。
 *  行号口径与预览 data-line 一致（1 起，含）；endLine 为 null 表示已到文档末块
 *  （没有下一个 data-line 锚点可借），source 切片时以文档末行为界。 */
export interface ParaSourcePayload {
  x: number;
  y: number;
  /** 段落起始行（1 起，含） */
  startLine: number;
  /** 段落结束行的下一行（1 起，不含）；null = 文档末块 */
  endLine: number | null;
  /** 该段 Markdown 源码切片（按 props.modelValue 行切片，\r 已剥） */
  source: string;
}

/** Wiki 链接悬停载荷（功能组2-10 · 坑 15）：编辑窗格（CM 扩展）与渲染区
 *  （预览 DOM 委托）两条链共用同一形状，引擎均延时约 250ms 后上报；
 *  (x, y) 为触发点屏幕坐标，Workbench 定位 WikiPreviewPopover。 */
export interface WikiHoverPayload {
  x: number;
  y: number;
  /** `[[…]]` 内的原始目标文本（可带路径段 / 可省 .md），点击与预览的重解析真相源 */
  target: string;
  /** `#` 后的标题名（无则空串） */
  anchor: string;
  /** 显示文本 */
  display: string;
  /** 上报时目标不存在（断链）：Workbench 直接给「目标不存在」浮层态 */
  broken: boolean;
}

/** Wiki 悬停浮层的内容态：Workbench 读取并粗渲染后填入组件；
 *  denied = 目标不在已授权工作区内（不发起读取，坑 15 授权检查） */
export type WikiPreviewState =
  | { kind: 'loading' }
  | { kind: 'ok'; html: string; truncated: boolean }
  | { kind: 'denied' }
  | { kind: 'broken' };

/** 引擎组件对外暴露的方法（defineExpose 契约）：通用必选 + Markdown 方法可选 */
export type EngineHandle =
  CommonEngineHandle & Partial<MarkdownEngineHandle> & Partial<RichTextEngineHandle> & Partial<CmReplaceHandle>
  & Partial<CopyScopeHandle>;

/** 文本级替换能力：只有 CodeMirror 系引擎（md / code）实现。
 *  .mh 富文本的内容模型是 HTML、命中口径与纯文本不同，故不实现（业务层用 `?.` 调用并据此隐藏替换入口）。
 *  偏移量以「文档全文」为基准，与 tab.content 同源；两处方法都带一致性校验，
 *  防止「查找之后文本又变了」替错位置——校验不过返回 false，由调用方提示重新查找。 */
export interface CmReplaceHandle {
  /** 替换一处：doc[from,to) 必须等于 expect */
  replaceRange(from: number, to: number, replacement: string, expect: string): boolean;
  /** 整篇替换（一次事务 = 一步撤销）：当前文档必须等于 baseText */
  replaceDocText(nextText: string, baseText: string): boolean;
}

/** 富文本（wangEditor）专属能力：仅 WangEditorEngine 实现 */
export interface RichTextEngineHandle {
  /** 取显示态 HTML（图片为 asset:// URL，docxAssets 可直接 fetch）；Word 导出用 */
  getDisplayHtml(): string;
}
