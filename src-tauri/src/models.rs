use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    pub path: String,
    pub content: String,
    /// "utf-8" | "utf-8-bom" | "gbk" | ...
    pub encoding: String,
    pub had_bom: bool,
    /// 内容是否本来就是 UTF-8（含 BOM）：仅作信息展示；
    /// 就地保存按 `encoding` 原样回写，不再据此拦截
    pub is_utf8: bool,
    /// 按探测出的编码解码时出现了无法解码的字节（已被替换成 U+FFFD）。
    /// 前端标记为不可就地保存：写回会丢掉原始字节，只能另存为 UTF-8。
    pub had_decode_errors: bool,
    pub size: u64,
    pub mtime_ms: i64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub path: String,
    pub size: u64,
    pub mtime_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    File,
    Dir,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceNode {
    pub name: String,
    pub path: String,
    pub kind: NodeKind,
    pub children: Option<Vec<WorkspaceNode>>,
    pub size: Option<u64>,
    pub mtime_ms: Option<i64>,
}

/// 应用内文件选择器的一条条目。`kind` 只给快捷位置（home/documents/…）
/// 与盘符根（root）用，普通子目录/文件为 None；选择器只列名字，不读内容。
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub kind: Option<String>,
    /// 隐藏项（点开头，或 Windows 的隐藏/系统属性）：前端据此默认过滤，
    /// 打开「显示隐藏项」开关才列出
    pub hidden: bool,
}

/// 选择器一次浏览的结果：当前位置 + 子目录（+ 文件模式的当前目录文件）
/// + 常用位置 + 盘符根
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirBrowse {
    pub path: String,
    pub parent: Option<String>,
    pub dirs: Vec<DirEntry>,
    /// 文件/保存模式才列出；文件夹模式恒为空
    pub files: Vec<DirEntry>,
    /// 请求路径本身指向一个文件时回填，供前端预选；否则为空
    pub selected: Option<String>,
    pub places: Vec<DirEntry>,
    pub roots: Vec<DirEntry>,
    /// 子目录或文件超过上限被截断：前端据此提示，避免用户误以为目录里只有这些
    pub truncated: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMeta {
    pub path: String,
    pub size: u64,
    pub mtime_ms: i64,
    pub is_dir: bool,
    pub is_readonly: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub root: String,
    pub query: String,
    pub case_sensitive: bool,
    pub is_regex: bool,
    pub include_glob: Option<String>,
    pub max_results: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub rel_path: String,
    /// 1-based
    pub line: usize,
    /// 1-based 字符列
    pub column: usize,
    pub line_text: String,
    pub match_start: usize,
    pub match_end: usize,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedImage {
    pub abs_path: String,
    /// 相对当前 md 文件，如 "./assets/img.png"
    pub rel_path: String,
    pub file_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentFile {
    pub path: String,
    pub opened_at_ms: i64,
}

/// 收藏文件（跨工作区直达）：存于设置而非工作区，切换/关闭工作区后依旧可见。
/// 与 RecentFile 分开建模：addedAtMs 是「加入收藏」的时间，语义与「最近打开」不同
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteItem {
    pub path: String,
    pub added_at_ms: i64,
    /// 显示别名（可选）：有值时前端优先于文件名展示；缺键/为 null 反序列化都落 None
    pub alias: Option<String>,
}

/// 单个文件夹的外观覆盖（功能清单#25）：全部字段可选——未设置的字段由前端
/// effectiveAppearance 回落全局值（字段级覆盖，不是整条覆盖）。与前端
/// src/api/types.ts 的 FolderAppearance 逐字段镜像（serde camelCase）。
/// 值不做后端夹紧：与全局外观字段同口径，合法区间由前端控件保证
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FolderAppearance {
    /// CSS font-family 值（None = 未覆盖；空字符串 = 应用默认栈）
    pub font_family: Option<String>,
    /// 字号 px（0.5px 一档，12~24 由前端控件保证）
    pub font_size: Option<f64>,
    /// 行距倍数（1.0~3.0 由前端控件保证）
    pub line_height: Option<f64>,
    /// 每行字数（0 = 跟随版式档位，合法值；1~120 由前端控件保证）
    pub chars_per_line: Option<u32>,
    /// 内容版式："narrow" | "medium" | "wide" | "full"
    pub read_layout: Option<String>,
    /// md 预览主题（default / github / vuepress / …）
    pub preview_theme: Option<String>,
}

/// 版本历史快照元数据（功能组3-11，坑12）：index.json 里的单条索引。
/// id 即快照文件名主干（保存时刻的毫秒时间戳，同毫秒碰撞时 +1 递增）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocVersionMeta {
    pub id: String,
    pub saved_at_ms: i64,
    /// 快照字符数（列表展示用）
    pub char_count: u32,
    /// 锁定不被上限淘汰（本版仅建模，锁定 UI 不在范围内）
    #[serde(default)]
    pub locked: bool,
}

/// 版本内容（读取单版时返回）：meta 字段平铺 + 正文，前端类型即 DocVersionMeta & { content }
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocVersionContent {
    #[serde(flatten)]
    pub meta: DocVersionMeta,
    pub content: String,
}

fn default_read_layout() -> String {
    "medium".into()
}

/// 正文行距倍数（功能清单#23 排版自定义）：出厂 1.75，滑块 1.0~3.0 一档 0.05；
/// 越界由 settings_service::save 夹回。作用于 md 编辑/预览与 .mh 正文，代码块不跟随
fn default_line_height() -> f64 {
    1.75
}

/// 每行字数（功能清单#23 排版自定义）：0 = 跟随内容版式档位（出厂默认）；
/// >0（常用 35~60）按「字数 × 字号」覆写正文列宽。越界由 settings_service::save 夹回 0~120
fn default_chars_per_line() -> u32 {
    0
}

fn default_mode_bar_position() -> String {
    "center".into()
}

fn default_editor_engine() -> String {
    "markdown".into()
}

/// 欢迎页版式："auto"（默认，按欢迎区可用尺寸自适应）| "desk"（书桌 Bento）| "classic"（经典）
fn default_welcome_layout() -> String {
    "auto".into()
}

/// 大纲呈现方式："classic" = 右侧面板 | "fresh" = 右缘短横线浮标（出厂默认）
fn default_outline_style() -> String {
    "fresh".into()
}

fn default_word_font_zh() -> String {
    "等线".into()
}

fn default_word_font_en() -> String {
    "Calibri".into()
}

fn default_word_font_size() -> u32 {
    11
}

fn default_word_export_engine() -> String {
    "builtin".into()
}

fn default_word_import_fidelity() -> String {
    "semantic".into()
}

/// SVG 导出图片四周留白（px）：默认 2，几乎贴边
fn default_export_padding() -> u32 {
    2
}

/// 预览浮块工具条显隐档："auto"（进面板才浮出）| "shown"（常驻）| "hidden"（彻底不出现）
fn default_preview_bar_mode() -> String {
    "auto".into()
}

/// 浮块横向落位：条身中心占面板宽的比例，默认 0.5 = 居中
fn default_preview_bar_x() -> f64 {
    0.5
}

/// 浮块纵向落位：条身下缘离面板底缘的 px，默认 8 = 贴底
fn default_preview_bar_bottom() -> f64 {
    8.0
}

/// 预览区「回到顶部」按钮显现方式："auto"（指针移入右下角才浮出，出厂默认）| "always"（滚动后常驻）
fn default_back_top_mode() -> String {
    "auto".into()
}

/// 「回到顶部」按钮开关：出厂开（长文档滚下去才出现，短文档不受影响）
fn default_back_top_enabled() -> bool {
    true
}

/// 文件树显示文件大小：出厂关（窄侧栏下两列会挤掉文件名，需要时在设置里打开）
fn default_file_tree_show_size() -> bool {
    false
}

/// 文件树显示修改时间：出厂关
fn default_file_tree_show_mtime() -> bool {
    false
}

/// 文件树排序方式：出厂按名称升序（与目录树一直以来的行为一致）
fn default_file_tree_sort() -> String {
    "name-asc".into()
}

/// 记住侧栏宽度：出厂开
fn default_file_tree_remember_width() -> bool {
    true
}

/// 侧栏宽度默认值：260（要放得下名字 + 行末两列）
fn default_file_tree_width() -> f64 {
    260.0
}

/// 书桌版左栏宽度默认值：208（书桌要留空间给卡片，比工作台侧栏窄）
fn default_welcome_rail_width() -> f64 {
    208.0
}

/// 码猫陪伴：出厂开
fn default_pet_enabled() -> bool {
    true
}

/// 码猫提示话量：出厂「标准」
fn default_pet_tips_level() -> String {
    "normal".into()
}

/// ←/→ 同目录文件切换：出厂开
fn default_sibling_nav() -> bool {
    true
}

/// 专注模式粒度出厂值："paragraph"（按空行分段、整段保持清晰，与 v0.1 起既有行为一致，
/// 旧 settings.json 无此键时落到该默认，升级零行为变化）；"line" 档只亮光标所在行。
/// 仅作用于 md/code 编辑态，.mh 与阅读态恒按块级、不消费该字段
fn default_focus_scope() -> String {
    "paragraph".into()
}

/// 明色配色出厂值：素白（= v0.1 起的原有外观，升级零视觉变化）
fn default_theme_palette_light() -> String {
    "paper".into()
}

/// 暗色配色出厂值：石墨（= v0.1 起的原有暗色，升级零视觉变化）
fn default_theme_palette_dark() -> String {
    "graphite".into()
}

fn default_version_history_enabled() -> bool {
    true
}

fn default_version_history_max_per_doc() -> u32 {
    30
}

/// 阅读位置记忆开关（功能组3-13，坑13）：出厂开；关掉后停止采集与恢复（已存数据保留）
fn default_remember_reading_pos() -> bool {
    true
}

/// 智能粘贴 HTML 开关（功能组5-19，坑 6）：出厂开；Ctrl+Shift+V 与代码围栏内不受其影响
fn default_smart_paste_html() -> bool {
    true
}

/// 图片压缩质量（功能组5-20 图片增强）：1~100，前端 Canvas 重编码 jpg/webp 时用；
/// 非法值（0/越界）由 settings_service::save 夹回 1~100
fn default_image_compress_quality() -> u32 {
    85
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    /// @deprecated 旧版单字段（light/dark）。保留只为迁移与回滚兼容：
    /// 真正决定外观的是 theme_mode + 两套 palette，前端每次 applyTheme 会把解析结果回写此字段
    pub theme: String,
    /// 模式偏好："system"（跟随系统）| "light" | "dark"。
    /// **空字符串 = 本版之前的旧配置**（只有 theme 没有 themeMode）→ 前端按 theme 迁移成手动模式，
    /// 这样升级用户不会被"跟随系统"意外改掉原来的亮暗选择
    #[serde(default)]
    pub theme_mode: String,
    /// 明色配色："paper"（素白，默认）| "fog"（冷灰）| "sepia"（米黄）| "azure"（晴蓝）
    /// | "sage"（青竹）| "rose"（樱粉）
    #[serde(default = "default_theme_palette_light")]
    pub theme_palette_light: String,
    /// 暗色配色："graphite"（石墨，默认）| "midnight"（午夜蓝）| "ember"（暖褐）| "nebula"（星蓝）
    /// | "forest"（松墨）| "plum"（暮紫）
    #[serde(default = "default_theme_palette_dark")]
    pub theme_palette_dark: String,
    /// 全局字号（px）：前端以 0.5px 为一档增减，故必须是浮点不是 u32
    /// （存成整数会让 15.5 这种值在 `set_settings` 反序列化时直接报错，整个设置写不进去）
    pub font_size: f64,
    /// 全局字体（CSS font-family 值，空字符串 = 应用默认 Geist 栈）。
    /// 作用于界面与正文；代码编辑/代码块固定等宽，不跟随
    #[serde(default)]
    pub font_family: String,
    /// "edit" | "split" | "read"
    pub editor_mode: String,
    pub auto_save: bool,
    pub auto_save_delay_ms: u32,
    pub last_workspace: Option<String>,
    /// 历史工作区（最近在前，去重，上限 10）：树根目录名点击切换
    pub recent_workspaces: Vec<String>,
    pub recent_files: Vec<RecentFile>,
    /// 收藏文件（跨工作区）：容器级 serde default 兜底，旧配置缺键落空列表（同 recent_files）
    pub favorite_files: Vec<FavoriteItem>,
    pub language: String,
    pub preview_theme: String,
    /// 内容版式（编辑/分栏/阅读通用）："narrow" | "medium" | "wide"（默认 medium）
    #[serde(default = "default_read_layout")]
    pub read_layout: String,
    /// 正文行距倍数（功能清单#23）：出厂 1.75；前端滑块 1.0~3.0 一档 0.05，
    /// 越界由 settings_service::save 夹回。md 编辑区经量测链跟随预览主题，代码块不受影响
    #[serde(default = "default_line_height")]
    pub line_height: f64,
    /// 每行字数（功能清单#23）：0 = 跟随内容版式档位（出厂）；>0 时前端挂 chars-ovr 类，
    /// 按「字数 × 字号」覆写 --mk-content-w；点版式任一档会清零回跟随
    #[serde(default = "default_chars_per_line")]
    pub chars_per_line: u32,
    /// 顶栏模式切换三按钮组位置："center"（默认）| "left"
    #[serde(default = "default_mode_bar_position")]
    pub mode_bar_position: String,
    pub scroll_sync: bool,
    pub word_wrap: bool,
    /// 代码/文本引擎自动换行（右键菜单档位）：默认关，长行横向滚动。
    /// 与 word_wrap 分开：后者出厂即 true 且早已落进用户 settings.json，做「默认关」的开关读不出新默认值
    pub code_line_wrap: bool,
    /// 编辑器顶部功能栏显隐（false = 隐藏，正文区上移）
    pub show_toolbar: bool,
    /// 专注模式：当前段落保持原样、其余淡出（md/code 走 CM6 行装饰，.mh 给 Slate 块挂类）
    pub focus_mode: bool,
    /// 专注粒度："paragraph"（默认，按空行分块、整块清晰）| "line"（仅光标所在行清晰）。
    /// 非法值由 settings_service::save 落回 "paragraph"；.mh 与阅读态不消费该字段
    #[serde(default = "default_focus_scope")]
    pub focus_scope: String,
    /// 打字机模式：光标所在行始终保持在编辑器视口垂直居中（打字时视口滚动自动补偿）。
    /// 仅作用于 md/code 的 CM 系编辑内核；.mh 与只读预览标签不消费该字段
    pub typewriter_mode: bool,
    /// 显示行号：Markdown 编辑窗格左侧一列行号（data-ln 属性 + CSS 伪元素）
    pub show_line_numbers: bool,
    /// ←/→ 同目录文件切换：预览类恒可用，文本类仅编辑器失焦时生效
    #[serde(default = "default_sibling_nav")]
    pub sibling_nav: bool,
    /// 点弹窗外（遮罩）是否关闭弹窗：出厂关（缺失字段的旧配置同为关），
    /// 只能用「取消 / 关闭」、右上角 × 或 Esc 关闭
    pub dialog_close_on_mask: bool,
    /// 大纲呈现方式："classic"（右侧面板）| "fresh"（右缘短横线浮标，掠过展开）
    #[serde(default = "default_outline_style")]
    pub outline_style: String,
    /// 新建文件默认格式："markdown"（默认）| "wangeditor"（新建 .mh）
    #[serde(default = "default_editor_engine")]
    pub editor_engine: String,
    /// 欢迎页版式："auto"（默认）| "desk" | "classic"。
    /// **必须与前端 welcomeLayout 同名同步**，否则设置改了不持久化
    #[serde(default = "default_welcome_layout")]
    pub welcome_layout: String,
    /// 导出 Word 正文字体基线（D2）：中文字体（2026-10-13 补：此前缺失导致设置不持久化）
    #[serde(default = "default_word_font_zh")]
    pub word_font_zh: String,
    /// 导出 Word 正文字体基线（D2）：西文字体
    #[serde(default = "default_word_font_en")]
    pub word_font_en: String,
    /// 导出 Word 正文字体基线（D2）：正文字号（pt）
    #[serde(default = "default_word_font_size")]
    pub word_font_size: u32,
    /// MD 导出 Word 引擎："builtin"（默认）| "community"（@mohtasham/md-to-docx 试点）
    #[serde(default = "default_word_export_engine")]
    pub word_export_engine: String,
    /// Word 转 MH 管线："semantic"（默认）| "fidelity"（docx-preview 高保真试点）
    #[serde(default = "default_word_import_fidelity")]
    pub word_import_fidelity: String,
    /// SVG 预览「导出为图片」的留白（px）：先按内容裁掉四周空白，再在四边各加这么多
    #[serde(default = "default_export_padding")]
    pub export_padding: u32,
    /// 预览浮块工具条显隐档："auto" | "shown" | "hidden"（图片/HTML/SVG 三面板共用一份）
    #[serde(default = "default_preview_bar_mode")]
    pub preview_bar_mode: String,
    /// 浮块横向落位：条身中心占面板宽的比例（0~1，渲染前前端还会按浮块自然宽夹一次）
    #[serde(default = "default_preview_bar_x")]
    pub preview_bar_x: f64,
    /// 浮块纵向落位：条身下缘离面板底缘的 px
    #[serde(default = "default_preview_bar_bottom")]
    pub preview_bar_bottom: f64,
    /// 正文预览区「回到顶部」按钮开关（长 md / .mh 文档，设置-操作）
    #[serde(default = "default_back_top_enabled")]
    pub back_top_enabled: bool,
    /// 「回到顶部」显现方式："auto"（指针移入右下角才浮出）| "always"（滚动后常驻）
    #[serde(default = "default_back_top_mode")]
    pub back_top_mode: String,
    /// 文件树每行末尾显示文件大小（只对文件）
    #[serde(default = "default_file_tree_show_size")]
    pub file_tree_show_size: bool,
    /// 文件树每行末尾显示修改时间
    #[serde(default = "default_file_tree_show_mtime")]
    pub file_tree_show_mtime: bool,
    /// 文件树排序方式："name-asc"（默认）| "name-desc" | "mtime-desc" | "mtime-asc" | "size-desc" | "size-asc"
    #[serde(default = "default_file_tree_sort")]
    pub file_tree_sort: String,
    /// 记住用户拖出来的侧栏宽度（设置-操作可关）
    #[serde(default = "default_file_tree_remember_width")]
    pub file_tree_remember_width: bool,
    /// 侧栏宽度（px）：仅 remember 开着时生效
    #[serde(default = "default_file_tree_width")]
    pub file_tree_width: f64,
    /// 欢迎页书桌版左栏宽度（px）：与工作台侧栏分开存，共用同一个 remember 开关
    #[serde(default = "default_welcome_rail_width")]
    pub welcome_rail_width: f64,
    /// 「码猫」开关：书桌右下角那只猫是否显示（关掉后含定时提醒一起停）
    #[serde(default = "default_pet_enabled")]
    pub pet_enabled: bool,
    /// 码猫提示话量："quiet" | "normal"（默认）| "chatty"
    #[serde(default = "default_pet_tips_level")]
    pub pet_tips_level: String,
    /// 已经说过的功能小贴士（onceKey），跨文档、跨启动只提示一次
    #[serde(default)]
    pub pet_tips_seen: Vec<String>,
    /// 版本历史开关（坑12）：保存时留存快照；关掉后前端钩子短路，不再新增版本
    #[serde(default = "default_version_history_enabled")]
    pub version_history_enabled: bool,
    /// 每文档保留的版本上限：保存时淘汰最旧未锁定条目；
    /// 非法值（0/越界）由 settings_service::save 夹回 5~200
    #[serde(default = "default_version_history_max_per_doc")]
    pub version_history_max_per_doc: u32,
    /// 阅读位置记忆（功能组3-13，坑13）：开着时记录每份文档的滚动进度，
    /// 重开文档回到上次读到的地方；关掉后停止记录与恢复，已存数据保留不删
    #[serde(default = "default_remember_reading_pos")]
    pub remember_reading_pos: bool,
    /// 智能粘贴 HTML（功能组5-19，坑 6）：开着时网页/Word/Excel 的 text/html 粘贴
    /// 经 DOMPurify+turndown 转为 Markdown；关掉后一律按纯文本粘贴
    #[serde(default = "default_smart_paste_html")]
    pub smart_paste_html: bool,
    /// 图片压缩质量（功能组5-20）：jpg/webp Canvas 重编码的 1~100 质量档，出厂 85
    #[serde(default = "default_image_compress_quality")]
    pub image_compress_quality: u32,
    /// 兼容既有版本的图床配置，保留原始字段与凭据，避免保存设置时丢失。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_host: Option<serde_json::Value>,
    /// 文件夹独立外观（功能清单#25）：目录键（小写、去尾部路径分隔符，与前端
    /// normalizeFolderKey 同口径）→ 外观覆盖条目。字段级覆盖：条目里未设置
    /// 的项由前端 effectiveAppearance 回落全局值。值不做后端夹紧（与全局
    /// 外观字段同口径）；键为空串/纯空白的条目由 settings_service::save 过滤
    #[serde(default)]
    pub folder_appearances: std::collections::HashMap<String, FolderAppearance>,
}

/// 图床请求只允许固定服务商，敏感字段不得写入日志或错误消息。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageHostRequest {
    pub provider: String,
    pub owner: String,
    pub repo: String,
    pub branch: String,
    pub path: String,
    pub token: String,
    pub region: String,
    pub bucket: String,
    pub authorization: String,
    pub timestamp: String,
    pub content_type: String,
    pub data: Option<String>,
    pub test: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "light".into(),
            theme_mode: String::new(),
            theme_palette_light: default_theme_palette_light(),
            theme_palette_dark: default_theme_palette_dark(),
            font_size: 13.0,
            font_family: String::new(),
            editor_mode: "split".into(),
            auto_save: false,
            auto_save_delay_ms: 800,
            last_workspace: None,
            recent_workspaces: Vec::new(),
            recent_files: Vec::new(),
            favorite_files: Vec::new(),
            language: "zh-CN".into(),
            preview_theme: "default".into(),
            read_layout: default_read_layout(),
            line_height: default_line_height(),
            chars_per_line: default_chars_per_line(),
            mode_bar_position: default_mode_bar_position(),
            scroll_sync: true,
            word_wrap: true,
            code_line_wrap: false,
            show_toolbar: true,
            focus_mode: false,
            focus_scope: default_focus_scope(),
            typewriter_mode: false,
            show_line_numbers: false,
            sibling_nav: default_sibling_nav(),
            dialog_close_on_mask: false,
            outline_style: default_outline_style(),
            editor_engine: default_editor_engine(),
            welcome_layout: default_welcome_layout(),
            word_font_zh: default_word_font_zh(),
            word_font_en: default_word_font_en(),
            word_font_size: default_word_font_size(),
            word_export_engine: default_word_export_engine(),
            word_import_fidelity: default_word_import_fidelity(),
            export_padding: default_export_padding(),
            preview_bar_mode: default_preview_bar_mode(),
            preview_bar_x: default_preview_bar_x(),
            preview_bar_bottom: default_preview_bar_bottom(),
            back_top_enabled: default_back_top_enabled(),
            back_top_mode: default_back_top_mode(),
            file_tree_show_size: default_file_tree_show_size(),
            file_tree_show_mtime: default_file_tree_show_mtime(),
            file_tree_sort: default_file_tree_sort(),
            file_tree_remember_width: default_file_tree_remember_width(),
            file_tree_width: default_file_tree_width(),
            welcome_rail_width: default_welcome_rail_width(),
            pet_enabled: default_pet_enabled(),
            pet_tips_level: default_pet_tips_level(),
            pet_tips_seen: Vec::new(),
            version_history_enabled: default_version_history_enabled(),
            version_history_max_per_doc: default_version_history_max_per_doc(),
            remember_reading_pos: default_remember_reading_pos(),
            smart_paste_html: default_smart_paste_html(),
            image_compress_quality: default_image_compress_quality(),
            image_host: None,
            folder_appearances: std::collections::HashMap::new(),
        }
    }
}

/// 单份文档的阅读位置存档（功能组3-13，坑13）：reading-pos.json 的一条 map 项。
/// ratio 存 0~1 归一化比例而不是像素——窗口尺寸 / 字号 / 版式宽度变了，还原时
/// 按当前布局反算仍落在「读到全文大约几成」；line 是光标行（1 起）兜底，
/// 比例不可用（内容不足一屏被记 0）时按行定位；at_ms 为最后更新时间，
/// 兼作超量淘汰的 LRU 键。字段宽容缺省：单条残缺不废整表。
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReadingPosEntry {
    /// 滚动进度 0~1（不足一屏时为 0，即「没有值得记的位置」）
    pub ratio: f64,
    /// 光标所在行（1 起）：ratio 无效时的按行兜底定位
    pub line: u32,
    /// 最后更新时间（Unix 毫秒）：LRU 淘汰键
    pub at_ms: i64,
}

/// 阅读位置存档表：绝对路径 → 存档。独立小文件（不进 settings.json——那是用户
/// 显式偏好；也不进 session.json——那个整包随会话清写），位置是按文档路径
/// 累积、跨会话长存的第三类状态
pub type ReadingPosMap = std::collections::HashMap<String, ReadingPosEntry>;

/// EPUB 导出载荷（功能组4-16）：分界线在 IPC 边界——前端切好章节、收齐图片，
/// Rust 只生成目录文件并打包。字段与 src/api/types.ts 的 EpubPayload 镜像。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpubPayload {
    /// 书名（OPF dc:title）
    pub title: String,
    /// 作者（OPF dc:creator），允许空串=不写 creator
    pub author: String,
    /// 语言码（OPF dc:language），前端固定 "zh-CN"
    pub language: String,
    /// 已切好的章节，顺序即阅读顺序
    pub chapters: Vec<EpubChapter>,
    /// 已收齐的图片（base64），顺序无关，manifest 全量登记
    pub images: Vec<EpubImage>,
}

/// 单个章节：file 是 OEBPS 内的相对文件名（前端定的 chap{NN}.xhtml），
/// xhtml 是带 XML 声明与 XHTML 命名空间的成品文档
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpubChapter {
    pub file: String,
    pub xhtml: String,
}

/// 内嵌图片：name 是 images/ 下的文件名（img{NNNN}.{ext}），
/// media_type 由前端按资产类型判定，data_base64 是图片字节
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpubImage {
    pub name: String,
    pub media_type: String,
    pub data_base64: String,
}

/// CSS 模板元数据（功能组4-18 批量导出）：`$APPCONFIG/css-templates/{name}.css`
/// 的内存形态，name = 文件名去扩展名（同名即同一条模板，保存即覆盖）。
/// 字段与 src/api/types.ts 的 CssTemplateMeta 镜像。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CssTemplateMeta {
    /// 模板名（文件名 stem；已过 sanitize：穿越/非法字符在服务层拒绝）
    pub name: String,
    /// 模板 CSS 全文（导出时由前端追加在收集样式之后）
    pub css: String,
}

/// 便携模式运行时状态（功能清单#26）：设置-关于页展示的只读快照，
/// 由 services::paths_service 每次现算，不落盘。
/// 字段与 src/api/types.ts 的 PortableStatus 镜像（serde camelCase）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortableStatus {
    /// 便携态是否激活（EXE 同级 fastmd-data 存在且可写）
    pub is_portable: bool,
    /// 实际生效的数据目录（便携 = fastmd-data；安装 = $APPCONFIG）
    pub data_dir: String,
    /// 安装态下是否具备切换条件（EXE 同级可写；便携态恒 false）
    pub can_enable: bool,
}

/// 闪念条目（功能清单#22「闪念」）：全局快速记录的小卡片，
/// 整表存 `$DATA/fleeting-notes.json`（DATA 由 paths_service::app_data_dir 解析：
/// 安装态 $APPCONFIG / 便携态 EXE 同级 fastmd-data），与文档无关。
/// 字段与 src/api/types.ts 的 FleetingNote 镜像（serde camelCase）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FleetingNote {
    /// 条目 id：前端生成的 uuid（crypto.randomUUID，附时间戳兜底），跨会话稳定
    pub id: String,
    /// 卡片正文（纯文本，可多行；归档时原样进文档）
    pub text: String,
    /// 创建时刻（毫秒时间戳；列表按它倒序展示，新的在前）
    pub created_at_ms: i64,
    /// 归档去向（保留契约字段）：当前实现归档即从列表移除（「搬走」语义），
    /// 本字段由前端写入预期去向描述，仅作溯源记录，后端不消费不校验
    #[serde(default)]
    pub archived_to: Option<String>,
}
