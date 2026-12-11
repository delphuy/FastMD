/** 与 src-tauri/src/models.rs 一一对应（手写维护，改 Rust 结构体必须同步改这里） */

export type NodeKind = 'file' | 'dir';

export interface WorkspaceNode {
  name: string;
  path: string;
  kind: NodeKind;
  children?: WorkspaceNode[];
  size?: number;
  mtimeMs?: number;
}

export interface FileContent {
  path: string;
  content: string;
  /** "utf-8" | "utf-8-bom" | "GBK" | ... */
  encoding: string;
  hadBom: boolean;
  /** 是否 UTF-8 可无损写回（含 BOM）。保存链路已改为按 `encoding` 回写，
   *  非 UTF-8 文档（GBK / UTF-16）同样能就地保存，该字段仅作状态展示与旧快照兼容 */
  isUtf8: boolean;
  /** 读取时按探测编码解码出现过非法字节（正文已含 U+FFFD）。
   *  这种文档禁止就地保存（后端会拒绝），只能另存为 UTF-8 */
  hadDecodeErrors: boolean;
  size: number;
  mtimeMs: number;
}

export interface SaveResult {
  path: string;
  size: number;
  mtimeMs: number;
}

/** 版本历史快照元数据（坑12）：与 Rust DocVersionMeta 一一对应，index.json 单条 */
export interface DocVersionMeta {
  /** 快照 id：保存时刻的毫秒时间戳字符串（即快照文件名主干） */
  id: string;
  savedAtMs: number;
  /** 快照字符数（列表展示用） */
  charCount: number;
  /** 锁定不被上限淘汰（本版仅建模，无锁定 UI） */
  locked: boolean;
}

/** 单版完整内容：DocVersionContent（meta 平铺 + 正文） */
export type DocVersionContent = DocVersionMeta & { content: string };

export interface FileMeta {
  path: string;
  size: number;
  mtimeMs: number;
  isDir: boolean;
  isReadonly: boolean;
}

/** 应用内文件选择器的一条条目；kind 仅快捷位置（home/documents/…）与盘符根（root）有值 */
export interface DirEntry {
  name: string;
  path: string;
  kind: string | null;
  /** 隐藏项：默认不列出，选择器里的开关打开才显示 */
  hidden: boolean;
}

/** 一次目录浏览的结果：当前位置 + 子目录（+ 文件模式的当前目录文件）
 *  + 常用位置 + 盘符根 */
export interface DirBrowse {
  path: string;
  parent: string | null;
  dirs: DirEntry[];
  /** 文件/保存模式才列出；文件夹模式恒为空 */
  files: DirEntry[];
  /** 请求路径本身指向文件时回填，供前端预选 */
  selected: string | null;
  places: DirEntry[];
  roots: DirEntry[];
  truncated: boolean;
}

export interface SearchQuery {
  root: string;
  query: string;
  caseSensitive: boolean;
  isRegex: boolean;
  includeGlob: string | null;
  maxResults?: number;
}

export interface SearchHit {
  path: string;
  relPath: string;
  /** 1-based */
  line: number;
  column: number;
  lineText: string;
  matchStart: number;
  matchEnd: number;
}

export interface SavedImage {
  absPath: string;
  relPath: string;
  fileName: string;
}

export interface RecentFile {
  path: string;
  openedAtMs: number;
}

/** 收藏文件（跨工作区直达）：存于设置而非工作区，切换/关闭工作区后依旧可见 */
export interface FavoriteItem {
  path: string;
  /** 加入收藏的时间戳（ms）：列表按它新→旧排序 */
  addedAtMs: number;
  /** 显示别名（可选）：有值时优先于文件名展示 */
  alias?: string;
}

/** 解析后的模式（明/暗）：驱动 `data-theme`，全应用「是否暗色」的唯一判据 */
export type ThemeKind = 'light' | 'dark';
/** 模式偏好：system = 跟随系统（仅切模式，配色各模式下各自保留）；light/dark = 手动锁定 */
export type ThemeModePref = 'system' | ThemeKind;
/** 明色六套配色（paper = 素白，出厂默认；azure = 晴蓝，取自 logo 渐变；
 *  sage = 青竹绿调、rose = 樱粉调，主题画廊#24 扩充） */
export type LightPalette = 'paper' | 'fog' | 'sepia' | 'azure' | 'sage' | 'rose';
/** 暗色六套配色（graphite = 石墨，出厂默认；nebula = 星蓝，取自 logo 渐变；
 *  forest = 松墨绿调、plum = 暮紫调，主题画廊#24 扩充） */
export type DarkPalette = 'graphite' | 'midnight' | 'ember' | 'nebula' | 'forest' | 'plum';
export type ThemePalette = LightPalette | DarkPalette;
export type EditorMode = 'edit' | 'split' | 'read';
/** 内容版式：窄 / 中 / 宽 = 正文列限宽三档；full = 自适应铺满（不给阅读列上限） */
export type ReadLayout = 'narrow' | 'medium' | 'wide' | 'full';

/** 编辑内核（语义=新建文件默认格式）：markdown→.md / wangeditor→.mh（唯一定义处） */
export type EditorKernel = 'markdown' | 'wangeditor';

/** 欢迎页版式：auto = 宽窗用书桌、窄窗用经典（出厂默认）| desk = 书桌（Bento）
 *  | classic = 经典（品牌居中 + 左右两列）。两版数据同源，只是信息密度不同 */
export type WelcomeLayout = 'auto' | 'desk' | 'classic';

/** 预览浮块工具条的显隐档（图片 / HTML / SVG 三个面板共用同一份，不是各面板一份）：
 *  auto = 鼠标进面板或 Tab 到条上才浮出（出厂默认）| shown = 常驻 | hidden = 彻底不出现。
 *  hidden 下条子不可聚焦也不可拖，只能从预览窗格右键调回——所以图片面板也接了同一套菜单 */
export type PreviewBarMode = 'auto' | 'shown' | 'hidden';

/** 正文预览区「回到顶部」按钮的显现方式（md 阅读/分栏 与 .mh 共用一份）：
 *  auto = 指针移入右下角热区才浮出（出厂默认，不打扰阅读）| always = 滚动后常驻。
 *  两种档位都以「已向下滚过一段」为前提，文档没超出屏宽时按钮不出现 */
export type BackTopMode = 'auto' | 'always';

export interface AppSettings {
  /** @deprecated 旧版单字段（仅 light/dark）。保留只为旧配置迁移与回滚兼容：
   *  运行时由 themeMode 解析结果回写，真正决定外观的是 themeMode + 两套 palette */
  theme: ThemeKind;
  /** 模式偏好：system（跟随系统）/ light / dark */
  themeMode: ThemeModePref;
  /** 明色模式下的配色（paper 素白 / fog 冷灰 / sepia 米黄 / azure 晴蓝 / sage 青竹 / rose 樱粉） */
  themePaletteLight: LightPalette;
  /** 暗色模式下的配色（graphite 石墨 / midnight 午夜蓝 / ember 暖褐 / nebula 星蓝 / forest 松墨 / plum 暮紫） */
  themePaletteDark: DarkPalette;
  /** 全局字号（px）：0.5px 一档，见 FONT_STEP */
  fontSize: number;
  /** 全局字体（CSS font-family 值，空字符串 = 应用默认 Geist 栈）。
   *  作用于界面与正文；代码编辑/代码块固定等宽，不跟随 */
  fontFamily: string;
  editorMode: EditorMode;
  autoSave: boolean;
  autoSaveDelayMs: number;
  lastWorkspace: string | null;
  /** 历史工作区（最近在前，去重，上限 10）：点击树根目录名可切换 */
  recentWorkspaces: string[];
  recentFiles: RecentFile[];
  /** 收藏文件：与工作区无关（跨工作区可见），侧栏收藏区直达 */
  favoriteFiles: FavoriteItem[];
  language: string;
  previewTheme: string;
  /** 内容版式（编辑/分栏/阅读通用）：窄 760 / 中 1020（默认）/ 宽 1320 / 自适应铺满 */
  readLayout: ReadLayout;
  /** 正文行距倍数（功能清单#23）：出厂 1.75，滑块 1.0~3.0 一档 0.05（后端 save 夹紧）。
   *  编辑区与预览同步生效；标题、代码块、表格的节奏不跟随 */
  lineHeight: number;
  /** 每行字数（功能清单#23）：0 = 跟随内容版式档位（出厂默认）；>0（常用 35~60，
   *  上限 120）按「字数 × 字号」覆写正文列宽——点版式任一档会自动清零回跟随 */
  charsPerLine: number;
  /** 顶栏「编辑 / 分栏 / 阅读」三按钮组位置：center 顶栏水平居中（默认）/ left 跟随左侧功能区 */
  modeBarPosition: 'center' | 'left';
  scrollSync: boolean;
  wordWrap: boolean;
  /** 代码/文本引擎的自动换行：默认关（长行横向滚动），右键菜单里开。
   *  不复用上面的 wordWrap——那个字段出厂即 true 且早已写进用户的 settings.json，
   *  拿过来做「默认关」的开关会读出旧值 true，改不动；md 内核的换行由 md-editor-v3 恒开，与本项无关 */
  codeLineWrap: boolean;
  /** 编辑器顶部功能栏（格式工具条）显隐：false = 隐藏，正文区上移 */
  showToolbar: boolean;
  /** 专注模式：当前段落保持原样、其余淡出。md/code 走 CM6 行装饰（按空行分段），
   *  .mh 给 Slate 顶层块挂类；阅读态一律不生效 */
  focusMode: boolean;
  /** 专注粒度：paragraph = 按空行分段、整块清晰（默认，与既有行为一致）；
   *  line = 仅光标所在行清晰。只作用于 md / code 编辑态，.mh 与阅读态恒为块级 */
  focusScope: 'paragraph' | 'line';
  /** 打字机模式：光标所在行始终保持在编辑器视口垂直居中，打字时内容自然上滚。
   *  仅作用于 md / code 的 CM 系编辑内核；.mh 与只读预览标签不消费该字段 */
  typewriterMode: boolean;
  /** 显示行号：Markdown 编辑窗格左侧画一列行号（数字取自每行 data-ln 属性，代码引擎由 basicSetup 自带） */
  showLineNumbers: boolean;
  /** ←/→ 同目录文件切换：预览类恒可用；文本类仅编辑器失焦时生效（否则方向键归光标）。
   *  出厂开；关掉后应用层与预览帧内转发都不再切文件 */
  siblingNav: boolean;
  /** 点弹窗外（遮罩）是否关闭弹窗：出厂关 = 只能用「取消 / 关闭」、右上角 × 或 Esc 关闭。
   *  设置 / 文件夹与文件选择 / Word 转换 / 确认框等所有带遮罩的弹窗共用这一份口径 */
  dialogCloseOnMask: boolean;
  /** 大纲呈现方式：classic = 右侧面板 / fresh = 视口右缘的短横线浮标（出厂默认，
   *  md 双栏与阅读态、.mh 阅读态通用） */
  outlineStyle: 'classic' | 'fresh';
  /** 新建文件默认格式：markdown→.md（默认）/ wangeditor→.mh；不影响已打开文件 */
  editorEngine: EditorKernel;
  /** 欢迎页版式（见 WelcomeLayout）：出厂 auto，按欢迎区实际可用尺寸自适应 */
  welcomeLayout: WelcomeLayout;
  /** 导出 Word 正文字体基线（D2）：中文字体 */
  wordFontZh: string;
  /** 导出 Word 正文字体基线（D2）：西文字体 */
  wordFontEn: string;
  /** 导出 Word 正文字体基线（D2）：正文字号（pt） */
  wordFontSize: number;
  /** MD 导出 Word 引擎："builtin"（自研 HTML→docx 映射，公式/图表走光栅化，默认）| "community"（@mohtasham/md-to-docx 试点：原生 OMML 公式 + 语法高亮；仅 md 标签生效） */
  wordExportEngine: 'builtin' | 'community';
  /** Word 转 MH 管线："semantic"（mammoth 语义净化，默认）| "fidelity"（docx-preview 高保真试点：保留颜色/字号/对齐） */
  wordImportFidelity: 'semantic' | 'fidelity';
  /** SVG 预览「导出为图片」四周留白（px）：导出画幅 = 适应窗口那一档 + 2×该值。
   *  默认 2——他要的是几乎贴边，给到几十就成"图中间一个小图"了 */
  exportPadding: number;
  /** 预览浮块工具条显隐档（右键「预览工具条」三档，见 PreviewBarMode） */
  previewBarMode: PreviewBarMode;
  /** 浮块横向落位：条身**中心**占面板宽的比例 0~1。存比例而不是 px——分栏把预览拖窄后
   *   它仍贴着同一侧；实际渲染前会按浮块自然宽再夹一次，保证不会被 overflow 裁掉半截 */
  previewBarX: number;
  /** 浮块纵向落位：条身**下缘**离面板底缘的 px（默认 8 贴底）。窗口变高时它该待在底边，
   *   所以纵向存 px 而不是比例 */
  previewBarBottom: number;
  /** 正文预览区「回到顶部」按钮开关（设置-操作）。默认开：长 md / .mh 文档滚下去后
   *   右下角浮出一颗回到顶部的小圆钮（见 BackTopMode） */
  backTopEnabled: boolean;
  /** 「回到顶部」显现方式：auto = 指针移入右下角才浮出（默认）/ always = 滚动后常驻。
   *  与开关分开两个字段：关掉再打开时能记住上次选的方式 */
  backTopMode: BackTopMode;
  /** 文件树每行末尾显示文件大小（只对文件；目录不显示）。出厂关：窄侧栏下两列会挤掉名字 */
  fileTreeShowSize: boolean;
  /** 文件树每行末尾显示修改时间。出厂关，同上看宽度取舍 */
  fileTreeShowMtime: boolean;
  /** 文件树排序方式（目录恒在前，同组内按此规则；缺值的目录退化为名称序） */
  fileTreeSort: FileTreeSort;
  /** 记住用户拖出来的侧栏宽度（设置-操作可关；关掉后每次启动都用默认 260） */
  fileTreeRememberWidth: boolean;
  /** 侧栏宽度（px）：仅当上面开关开着时生效，拖拽松手时写入 */
  fileTreeWidth: number;
  /** 欢迎页书桌版左栏宽度（px）：与工作台侧栏分开存——书桌要留空间给卡片，
   *  两处宽度互相不干扰，但共用「记住侧栏宽度」这一个开关 */
  welcomeRailWidth: number;
  /** 书桌右下角那只「码猫」是否显示。关掉后整只猫不出现（含定时提醒） */
  petEnabled: boolean;
  /** 码猫提示话量：quiet 只留保存失败等必说项 / normal 标准 / chatty 话痨 */
  petTipsLevel: PetTipsLevel;
  /** 已经说过的功能小贴士（onceKey），跨文档、跨启动只提示一次 */
  petTipsSeen: string[];
  /** 版本历史开关（坑12）：保存时留存快照；关掉后留存钩子短路，不再新增版本 */
  versionHistoryEnabled: boolean;
  /** 每文档保留的版本上限（5~200，后端 save 时夹紧）：超限淘汰最旧未锁定条目 */
  versionHistoryMaxPerDoc: number;
  /** 阅读位置记忆（功能组3-13，坑13）：重开文档回到上次读到的位置（按滚动比例还原，
   *  窗口大小、字号变了也能对位）。关掉后停止记录与恢复，已存的位置数据保留 */
  rememberReadingPos: boolean;
  /** 智能粘贴 HTML（功能组5-19，坑 6）：开着时剪贴板 text/html 经 DOMPurify+turndown
   *  转为 Markdown 插入；Ctrl+Shift+V 与代码围栏内恒走纯文本不受此开关影响 */
  smartPasteHtml: boolean;
  /** 图片压缩质量（功能组5-20，1~100，后端 save 时夹紧）：jpg/webp Canvas 重编码档位 */
  imageCompressQuality?: number;
  /** 兼容已安装版本的图床配置。 */
  imageHost?: Record<string, unknown>;
  /** 文件夹独立外观（功能清单#25）：目录键（小写、去尾部分隔符，见
   *  utils/folderAppearance.ts 的 normalizeFolderKey）→ 该目录的覆盖条目。
   *  与 Rust 侧 models.rs 的 FolderAppearance 互为镜像；空键条目由后端 save 过滤。
   *  键只存应用配置（坑9 零污染），绝不在用户笔记目录里落隐藏配置文件 */
  folderAppearances: Record<string, FolderAppearance>;
}

/** 单个文件夹的外观覆盖（功能清单#25）：全部字段可选——未设置的字段回全局值。
 *  与 Rust 侧 models.rs 的 FolderAppearance 逐字段镜像（serde camelCase） */
export interface FolderAppearance {
  fontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
  charsPerLine?: number;
  readLayout?: ReadLayout;
  previewTheme?: string;
}

/** 码猫提示话量三档（设置-码猫；与 petStore 的限流间隔一一对应） */
export type PetTipsLevel = 'quiet' | 'normal' | 'chatty';

/** 便携模式运行时状态（功能清单#26）：设置-关于页展示当前数据形态。
 *  与 Rust 侧 models.rs 的 PortableStatus 镜像（serde camelCase） */
export interface PortableStatus {
  /** 便携态是否激活（EXE 同级 fastmd-data 存在且可写） */
  isPortable: boolean;
  /** 实际生效的数据目录（便携 = EXE 同级 fastmd-data；安装 = 系统配置目录） */
  dataDir: string;
  /** 安装态下是否具备切换条件（EXE 同级可写）；便携态恒 false */
  canEnable: boolean;
}

/** 文件树排序：名称 / 修改时间 / 大小，各两向 */
export type FileTreeSort =
  | 'name-asc'
  | 'name-desc'
  | 'mtime-desc'
  | 'mtime-asc'
  | 'size-desc'
  | 'size-asc';

/** 字号档位（顶栏 ± 按钮、Ctrl+滚轮、Ctrl+=/Ctrl+-、设置滑块共用同一组常量）：
 *  12~24px，一档 0.5px。半档是有意的——docx 导出按半磅取整（fontSize × 2），
 *  0.5px 一档刚好落进整数半磅，不会导出出 31.5 这种值 */
export const FONT_MIN = 12;
export const FONT_MAX = 24;
export const FONT_STEP = 0.5;

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  themeMode: 'light',
  themePaletteLight: 'paper',
  themePaletteDark: 'graphite',
  fontSize: 13,
  fontFamily: '',
  editorMode: 'split',
  autoSave: false,
  autoSaveDelayMs: 800,
  lastWorkspace: null,
  recentWorkspaces: [],
  recentFiles: [],
  favoriteFiles: [],
  language: 'zh-CN',
  previewTheme: 'default',
  readLayout: 'medium',
  lineHeight: 1.75,
  charsPerLine: 0,
  modeBarPosition: 'center',
  scrollSync: true,
  wordWrap: true,
  codeLineWrap: false,
  showToolbar: true,
  focusMode: false,
  focusScope: 'paragraph',
  typewriterMode: false,
  showLineNumbers: false,
  siblingNav: true,
  dialogCloseOnMask: false,
  outlineStyle: 'fresh',
  editorEngine: 'markdown',
  welcomeLayout: 'auto',
  wordFontZh: '等线',
  wordFontEn: 'Calibri',
  wordFontSize: 11,
  wordExportEngine: 'builtin',
  wordImportFidelity: 'semantic',
  exportPadding: 2,
  previewBarMode: 'auto',
  previewBarX: 0.5,
  previewBarBottom: 8,
  backTopEnabled: true,
  backTopMode: 'auto',
  fileTreeShowSize: false,
  fileTreeShowMtime: false,
  fileTreeSort: 'name-asc',
  fileTreeRememberWidth: true,
  fileTreeWidth: 260,
  welcomeRailWidth: 208,
  petEnabled: true,
  petTipsLevel: 'normal',
  petTipsSeen: [],
  versionHistoryEnabled: true,
  versionHistoryMaxPerDoc: 30,
  rememberReadingPos: true,
  smartPasteHtml: true,
  imageCompressQuality: 85,
  folderAppearances: {},
};

/** 单份文档的阅读位置存档（功能组3-13，坑13）：reading-pos.json 的一条 map 项。
 *  与 Rust 侧 models.rs 的 ReadingPosEntry 逐字段镜像（serde camelCase）。
 *  ratio 存 0~1 归一化比例（窗口尺寸/字号/版式变了仍指同一相对位置）；line 是
 *  光标行（1 起）兜底；atMs 兼作超量淘汰的 LRU 键。字段宽容缺省：单条残缺不废整表 */
export interface ReadingPosEntry {
  /** 滚动进度 0~1（不足一屏时为 0，即「没有值得记的位置」） */
  ratio: number;
  /** 光标所在行（1 起）：ratio 无效时的按行兜底定位 */
  line: number;
  /** 最后更新时间（Unix 毫秒）：LRU 淘汰键 */
  atMs: number;
}

/** 阅读位置存档表：绝对路径 → 存档。整表 get/set（命令名锁定 AGENTS.md §1.3
 *  第 13 行），与 Rust 侧 models.rs 的 ReadingPosMap 互为镜像 */
export type ReadingPosMap = Record<string, ReadingPosEntry>;

/** EPUB 导出载荷（功能组4-16）：前端切好章节、收齐图片后整包递交，
 *  Rust 侧只生成目录文件并打包。与 models.rs 的 EpubPayload 镜像（serde camelCase） */
export interface EpubPayload {
  /** 书名（OPF dc:title） */
  title: string;
  /** 作者（OPF dc:creator），空串 = 不署名 */
  author: string;
  /** 语言码（OPF dc:language），弹窗不暴露、固定 zh-CN */
  language: string;
  /** 切好的章节，顺序即阅读顺序 */
  chapters: EpubChapter[];
  /** 收齐的图片（base64），manifest 全量登记 */
  images: EpubImage[];
}

/** 单个章节：file 是 OEBPS 内相对文件名（chap{NN}.xhtml），xhtml 是成品文档 */
export interface EpubChapter {
  file: string;
  xhtml: string;
}

/** 内嵌图片：name 是 images/ 下的文件名（img{NNNN}.{ext}），mediaType 由资产类型判定 */
export interface EpubImage {
  name: string;
  mediaType: string;
  dataBase64: string;
}

/** CSS 模板元数据（功能组4-18 批量导出）：与 models.rs 的 CssTemplateMeta 镜像
 *  （serde camelCase）。name = 模板名（文件名去 .css 扩展），css = 模板全文 */
export interface CssTemplateMeta {
  /** 模板名（同名为同一条模板，保存即覆盖） */
  name: string;
  /** 模板 CSS 全文（导出时追加在收集样式之后） */
  css: string;
}

/** 闪念条目（功能清单#22）：全局快速记录的小卡片，整表存
 *  `$DATA/fleeting-notes.json`（安装态 $APPCONFIG / 便携态 EXE 同级 fastmd-data）。
 *  与 Rust 侧 models.rs 的 FleetingNote 逐字段镜像（serde camelCase） */
export interface FleetingNote {
  /** 条目 id：crypto.randomUUID（附时间戳兜底），跨会话稳定 */
  id: string;
  /** 卡片正文（纯文本，可多行；归档时原样进文档） */
  text: string;
  /** 创建时刻（Unix 毫秒）；列表按它倒序展示，新的在前 */
  createdAtMs: number;
  /** 归档去向（保留契约字段）：归档即从列表移除，此字段仅作溯源记录 */
  archivedTo?: string | null;
}
