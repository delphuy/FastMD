use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use tauri::AppHandle;

use crate::error::{AppError, AppResult};
use crate::models::{AppSettings, FavoriteItem, FolderAppearance};

const FILE_NAME: &str = "settings.json";

/// 设置文件路径：数据目录下的 `settings.json`（安装态 $APPCONFIG，便携态
/// EXE 同级 fastmd-data，功能清单#26；统一经 paths_service::app_data_dir 解析）。
/// 注：MVP 未引入 tauri-plugin-store，由本服务直接读写（字段简单、无并发写场景），
/// 行为与 ADR-08 等价（落应用配置目录），后续如需迁移到 store 插件仅改本文件。
pub fn config_path(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = crate::services::paths_service::app_data_dir(app)?;
    fs::create_dir_all(&dir)?;
    Ok(dir.join(FILE_NAME))
}

pub fn load(app: &AppHandle) -> AppResult<AppSettings> {
    let path = config_path(app)?;
    if !path.exists() {
        return Ok(AppSettings::default());
    }
    let raw = fs::read_to_string(&path)?;
    match serde_json::from_str::<AppSettings>(&raw) {
        Ok(s) => Ok(s),
        Err(e) => {
            // 损坏的设置文件不致命：回默认值并保留原文件供排查
            log_warn(format!("settings.json 解析失败，使用默认值: {e}"));
            Ok(AppSettings::default())
        }
    }
}

/// 专注粒度白名单：只认 "paragraph" | "line"，其余（含手改 settings.json 写歪、空串）
/// 落回出厂 "paragraph"。单独抽成纯函数是因为 save 依赖 AppHandle（单测无法构造），
/// 回退口径要能脱离 App 直接验证
fn sanitize_focus_scope(scope: &str) -> String {
    if matches!(scope, "paragraph" | "line") {
        scope.into()
    } else {
        "paragraph".into()
    }
}

/// 收藏文件兜底：路径为空/全空白的条目直接丢弃（手改 settings.json 写坏、异常写入不留脏数据），
/// 其余字段（含 alias）原样保留。收成纯函数的原因同上——save 依赖 AppHandle 单测无法构造，
/// 兜底口径要能脱离 App 直接验证
fn sanitize_favorite_files(items: Vec<FavoriteItem>) -> Vec<FavoriteItem> {
    items.into_iter().filter(|f| !f.path.trim().is_empty()).collect()
}

/// 文件夹独立外观兜底（功能清单#25）：键为空串/全空白的条目丢弃（手改
/// settings.json 写坏、异常写入不留脏数据）。条目值原样保留、不夹紧——与
/// 全局外观字段同口径，合法区间由前端控件保证。收成纯函数的原因同上——
/// save 依赖 AppHandle 单测无法构造，兜底口径要能脱离 App 直接验证
fn sanitize_folder_appearances(
    entries: HashMap<String, FolderAppearance>,
) -> HashMap<String, FolderAppearance> {
    entries.into_iter().filter(|(k, _)| !k.trim().is_empty()).collect()
}

/// 行距夹进滑块同区间（1.0~3.0，功能清单#23）：手改 settings.json 写 0 或 9
/// 会把正文挤成一条线或散成一页。收成纯函数的原因同上——save 依赖 AppHandle
/// 单测无法构造，夹紧口径要能脱离 App 直接验证
fn clamp_line_height(v: f64) -> f64 {
    v.clamp(1.0, 3.0)
}

/// 每行字数夹进输入框同区间（0~120，功能清单#23）：0 = 跟随版式档位（合法值），
/// 越界值会把正文列压成几个字宽或拉到比窗口还宽
fn clamp_chars_per_line(v: u32) -> u32 {
    v.clamp(0, 120)
}

pub fn save(app: &AppHandle, settings: &AppSettings) -> AppResult<()> {
    let path = config_path(app)?;
    // 非法值兜底（与 TS DEFAULT_SETTINGS 语义一致）：editor_engine 只认 markdown/wangeditor；
    // word 引擎/管线只认各自枚举值（2026-10-13 新增）
    let mut settings = settings.clone();
    if settings.editor_engine != "markdown" && settings.editor_engine != "wangeditor" {
        settings.editor_engine = "markdown".into();
    }
    if settings.word_export_engine != "builtin" && settings.word_export_engine != "community" {
        settings.word_export_engine = "builtin".into();
    }
    if settings.word_import_fidelity != "semantic" && settings.word_import_fidelity != "fidelity" {
        settings.word_import_fidelity = "semantic".into();
    }
    // 专注粒度只认两档：手改 settings.json 写歪落回「段落」（.mh 与阅读态不吃该字段）。
    // 校验收在纯函数 sanitize_focus_scope 里，单测可直接覆盖（save 依赖 AppHandle 无法单测）
    settings.focus_scope = sanitize_focus_scope(&settings.focus_scope);
    // 欢迎页版式只认三档：手改配置写成别的值会落回「自适应」
    if !matches!(settings.welcome_layout.as_str(), "auto" | "desk" | "classic") {
        settings.welcome_layout = "auto".into();
    }
    // 导出留白夹进滑块同区间（0~40px）：手改 settings.json 塞个几千会把导出的图撑成一圈空白
    settings.export_padding = settings.export_padding.min(40);
    // 预览浮块工具条：档位只认三档，其余退回默认「auto」（和上面几组枚举同一个口径）。
    // 落位只粗夹——真正的贴边夹取由前端按面板实时尺寸做（面板宽会被分栏拖变，
    // 这里存死的 px 反而会把浮块顶到看不见的位置）
    if !matches!(settings.preview_bar_mode.as_str(), "auto" | "shown" | "hidden") {
        settings.preview_bar_mode = "auto".into();
    }
    settings.preview_bar_x = settings.preview_bar_x.clamp(0.0, 1.0);
    settings.preview_bar_bottom = settings.preview_bar_bottom.clamp(4.0, 2000.0);
    // 收藏文件：空路径条目丢弃（留着点开只会报错，还占收藏位）
    settings.favorite_files = sanitize_favorite_files(settings.favorite_files);
    // 文件夹独立外观（功能清单#25）：空键条目丢弃；值不夹紧（同全局外观口径）
    settings.folder_appearances = sanitize_folder_appearances(settings.folder_appearances);
    // 版本历史上限夹进滑块同区间（5~200）：手改 settings.json 写 0 会让每次保存都清光历史
    settings.version_history_max_per_doc = settings.version_history_max_per_doc.clamp(5, 200);
    // 图片压缩质量夹进 1~100（功能组5-20）：手改配置写 0 会让 Canvas toBlob 产出 0 质量废图
    settings.image_compress_quality = settings.image_compress_quality.clamp(1, 100);
    // 排版自定义（功能清单#23）：行距夹进滑块同区间（1.0~3.0）、每行字数夹进 0~120
    // （0 = 跟随版式档位）。夹紧口径收在纯函数里，单测直接覆盖（save 依赖 AppHandle）
    settings.line_height = clamp_line_height(settings.line_height);
    settings.chars_per_line = clamp_chars_per_line(settings.chars_per_line);
    let json = serde_json::to_vec_pretty(&settings)
        .map_err(|e| AppError::Internal(format!("设置序列化失败: {e}")))?;
    crate::services::fs_service::write_atomic(&path, &json)?;
    Ok(())
}

fn log_warn(msg: String) {
    eprintln!("[fastmd][warn] {msg}");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{FavoriteItem, RecentFile};

    #[test]
    fn legacy_image_host_survives_settings_roundtrip() {
        let original = serde_json::json!({ "imageHost": {
            "kind": "gitee", "username": "example", "token": "test-only", "extraField": "保留"
        }});
        let settings: AppSettings = serde_json::from_value(original.clone()).unwrap();
        let saved = serde_json::to_value(settings).unwrap();
        assert_eq!(saved["imageHost"], original["imageHost"], "旧图床配置不得丢失");
    }

    #[test]
    fn default_settings_shape() {
        let s = AppSettings::default();
        assert_eq!(s.theme, "light");
        assert_eq!(s.editor_mode, "split");
        assert_eq!(s.auto_save_delay_ms, 800);
        assert_eq!(s.editor_engine, "markdown");
        assert_eq!(s.outline_style, "fresh");
        assert!(s.recent_files.is_empty());
        assert!(s.version_history_enabled, "版本历史出厂默认开启");
        assert_eq!(s.version_history_max_per_doc, 30, "每文档版本上限出厂默认 30");
        assert_eq!(s.image_compress_quality, 85, "图片压缩质量出厂默认 85");
    }

    /// 图片压缩质量（功能组5-20）：老配置没有该键落出厂 85；
    /// 新配置 camelCase 存取；夹紧口径 1~100 由 save() 统一执行（依赖 AppHandle，与既有约定一致不在单测覆盖）
    #[test]
    fn image_compress_quality_roundtrip_camel_case() {
        let s: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert_eq!(s.image_compress_quality, 85, "老配置无该键必须落默认 85");

        let s: AppSettings =
            serde_json::from_str(r#"{"imageCompressQuality":60}"#).unwrap();
        assert_eq!(s.image_compress_quality, 60);
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"imageCompressQuality\":60"));
    }

    /// 老配置文件（升级前写的）没有 version_history_* 键：必须落到出厂默认，
    /// 而不是反序列化失败把整份设置丢回默认值；新配置 camelCase 存回读出
    #[test]
    fn version_history_keys_roundtrip_camel_case() {
        let s: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert!(s.version_history_enabled);
        assert_eq!(s.version_history_max_per_doc, 30);

        let s: AppSettings = serde_json::from_str(
            r#"{"versionHistoryEnabled":false,"versionHistoryMaxPerDoc":120}"#,
        )
        .unwrap();
        assert!(!s.version_history_enabled);
        assert_eq!(s.version_history_max_per_doc, 120);
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"versionHistoryEnabled\":false"));
        assert!(json.contains("\"versionHistoryMaxPerDoc\":120"));
    }

    /// 老配置文件（升级前写的）没有 outline_style 这个键：必须落到出厂默认，
    /// 而不是反序列化失败把整份设置丢回默认值
    #[test]
    fn missing_key_falls_back_to_default() {
        let s: AppSettings = serde_json::from_str(r#"{"theme":"dark","fontSize":14}"#).unwrap();
        assert_eq!(s.theme, "dark");
        assert_eq!(s.font_size, 14.0);
        assert_eq!(s.outline_style, "fresh");
        assert!(s.sibling_nav, "旧 settings.json 没有该字段时左右键切换默认开启");
        assert!(!s.dialog_close_on_mask, "旧 settings.json 没有该字段时点弹窗外不关闭");
    }

    #[test]
    fn theme_mode_and_palettes_roundtrip() {
        // 旧配置（本版之前只有 theme）：themeMode 读出空串 → 前端据此按 theme 迁移成手动模式，
        // 两套配色落到出厂值（素白 / 石墨），升级后外观与升级前完全一致
        let old: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert_eq!(old.theme_mode, "", "旧配置没有 themeMode 时必须是空串哨兵，不能默认成 system");
        assert_eq!(old.theme_palette_light, "paper");
        assert_eq!(old.theme_palette_dark, "graphite");

        // 新配置：三字段 camelCase 存回读出
        let s: AppSettings = serde_json::from_str(
            r#"{"themeMode":"system","themePaletteLight":"sepia","themePaletteDark":"midnight"}"#,
        )
        .unwrap();
        assert_eq!(s.theme_mode, "system");
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"themeMode\":\"system\""));
        assert!(json.contains("\"themePaletteLight\":\"sepia\""));
        assert!(json.contains("\"themePaletteDark\":\"midnight\""));
    }

    #[test]
    fn outline_style_roundtrips_camel_case() {
        let s: AppSettings = serde_json::from_str(r#"{"outlineStyle":"classic"}"#).unwrap();
        assert_eq!(s.outline_style, "classic");
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"outlineStyle\":\"classic\""));
    }

    #[test]
    fn settings_json_roundtrip() {
        let s = AppSettings {
            theme: "dark".into(),
            font_size: 15.5, // 半档字号：必须能原样存回读出（u32 时代这里会直接反序列化失败）
            last_workspace: Some("D:\\资料".into()),
            recent_files: vec![RecentFile {
                path: "D:\\资料\\a.md".into(),
                opened_at_ms: 1727078400000,
            }],
            ..AppSettings::default()
        };
        let json = serde_json::to_string(&s).unwrap();
        let back: AppSettings = serde_json::from_str(&json).unwrap();
        assert_eq!(back.theme, "dark");
        assert_eq!(back.font_size, 15.5);
        assert_eq!(back.recent_files.len(), 1);
        // camelCase 字段名
        assert!(json.contains("\"fontSize\""));
        assert!(json.contains("\"lastWorkspace\""));
    }

    /// 专注粒度非法值（手改 settings.json 写歪、空串）必须回退「paragraph」：
    /// 白名单在 save 里做，save 依赖 AppHandle 无法单测，口径收在纯函数里验
    #[test]
    fn invalid_focus_scope_falls_back_to_paragraph() {
        assert_eq!(sanitize_focus_scope("paragraph"), "paragraph");
        assert_eq!(sanitize_focus_scope("line"), "line");
        assert_eq!(sanitize_focus_scope("sentence"), "paragraph");
        assert_eq!(sanitize_focus_scope(""), "paragraph");
        // 旧 settings.json 没有该键：serde 缺省也必须是「paragraph」（升级零行为变化）
        let legacy: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert_eq!(legacy.focus_scope, "paragraph");
    }

    /// focusScope camelCase 往返：前端写 "line" 存读不变形（键名随 rename_all）
    #[test]
    fn focus_scope_roundtrips_camel_case() {
        let s: AppSettings = serde_json::from_str(r#"{"focusScope":"line"}"#).unwrap();
        assert_eq!(s.focus_scope, "line");
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"focusScope\":\"line\""));
    }

    /// 打字机模式：旧 settings.json 没有该键时必须回退「关」（升级零行为变化），
    /// bool 走容器级 serde default，无需逐字段标注
    #[test]
    fn missing_typewriter_mode_falls_back_to_false() {
        let legacy: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert!(!legacy.typewriter_mode, "旧配置缺键时打字机模式默认关闭");
        assert!(!AppSettings::default().typewriter_mode, "出厂默认关闭");
    }

    /// typewriterMode camelCase 往返：前端写 true 存读不变形（键名随 rename_all）
    #[test]
    fn typewriter_mode_roundtrips_camel_case() {
        let s: AppSettings = serde_json::from_str(r#"{"typewriterMode":true}"#).unwrap();
        assert!(s.typewriter_mode);
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"typewriterMode\":true"));
    }

    /// 智能粘贴 HTML：旧 settings.json 没有该键时必须回退「开」（升级零行为变化，坑 6）
    #[test]
    fn missing_smart_paste_html_falls_back_to_true() {
        let legacy: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert!(legacy.smart_paste_html, "旧配置缺键时智能粘贴默认开启");
        assert!(AppSettings::default().smart_paste_html, "出厂默认开启");
    }

    /// smartPasteHtml camelCase 往返：前端写 false 存读不变形（键名随 rename_all）
    #[test]
    fn smart_paste_html_roundtrips_camel_case() {
        let s: AppSettings = serde_json::from_str(r#"{"smartPasteHtml":false}"#).unwrap();
        assert!(!s.smart_paste_html);
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"smartPasteHtml\":false"));
    }

    /// 收藏文件：旧 settings.json 没有该键时必须落回空列表（升级零行为变化），
    /// Vec 走容器级 serde default，无需逐字段标注
    #[test]
    fn missing_favorite_files_falls_back_to_empty() {
        let legacy: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert!(legacy.favorite_files.is_empty(), "旧配置缺键时收藏列表为空");
        assert!(AppSettings::default().favorite_files.is_empty(), "出厂默认空列表");
    }

    /// 空路径/全空白路径的收藏条目落盘兜底时丢弃，正常条目（含 alias）原样保留
    #[test]
    fn sanitize_favorite_files_drops_empty_paths() {
        let items = vec![
            FavoriteItem { path: "D:\\资料\\a.md".into(), added_at_ms: 1, alias: Some("别名".into()) },
            FavoriteItem { path: String::new(), added_at_ms: 2, alias: None },
            FavoriteItem { path: "   ".into(), added_at_ms: 3, alias: None },
        ];
        let kept = sanitize_favorite_files(items);
        assert_eq!(kept.len(), 1, "只有一条有效条目能留下");
        assert_eq!(kept[0].path, "D:\\资料\\a.md");
        assert_eq!(kept[0].alias.as_deref(), Some("别名"), "有效条目的 alias 原样保留");
    }

    /// favoriteFiles camelCase 往返：前端写入存读不变形（键名随 rename_all，alias 缺键落 None）
    #[test]
    fn favorite_files_roundtrips_camel_case() {
        let s: AppSettings = serde_json::from_str(
            r#"{"favoriteFiles":[{"path":"D:\\资料\\a.md","addedAtMs":1727078400000}]}"#,
        )
        .unwrap();
        assert_eq!(s.favorite_files.len(), 1);
        assert_eq!(s.favorite_files[0].path, "D:\\资料\\a.md");
        assert_eq!(s.favorite_files[0].added_at_ms, 1727078400000);
        assert_eq!(s.favorite_files[0].alias, None, "缺 alias 键时必须是 None");
        // alias 有值时键名与内容都随 rename_all 存回
        let s2 = AppSettings {
            favorite_files: vec![FavoriteItem {
                path: "b.md".into(),
                added_at_ms: 5,
                alias: Some("速记".into()),
            }],
            ..AppSettings::default()
        };
        let json = serde_json::to_string(&s2).unwrap();
        assert!(json.contains("\"favoriteFiles\""));
        assert!(json.contains("\"addedAtMs\":5"));
        assert!(json.contains("\"alias\":\"速记\""));
    }

    /// 排版自定义（功能清单#23）：旧 settings.json 没有这两个键时必须落出厂默认
    /// （行距 1.75 / 每行字数 0 = 跟随版式档位），升级零行为变化
    #[test]
    fn missing_typography_keys_fall_back_to_default() {
        let legacy: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert_eq!(legacy.line_height, 1.75, "旧配置缺键时行距必须是出厂 1.75");
        assert_eq!(legacy.chars_per_line, 0, "旧配置缺键时每行字数必须是 0（跟随版式）");
        assert_eq!(AppSettings::default().line_height, 1.75);
        assert_eq!(AppSettings::default().chars_per_line, 0);
    }

    /// lineHeight / charsPerLine camelCase 往返：前端写 1.9 / 40 存读不变形（键名随 rename_all）
    #[test]
    fn typography_roundtrips_camel_case() {
        let s: AppSettings =
            serde_json::from_str(r#"{"lineHeight":1.9,"charsPerLine":40}"#).unwrap();
        assert_eq!(s.line_height, 1.9);
        assert_eq!(s.chars_per_line, 40);
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"lineHeight\":1.9"));
        assert!(json.contains("\"charsPerLine\":40"));
    }

    /// 行距/每行字数越界夹紧（功能清单#23）：手改 settings.json 写歪由 save() 落回
    /// 滑块/输入框区间。夹紧在纯函数里验（save 依赖 AppHandle 无法单测，同 sanitize 口径）
    #[test]
    fn typography_values_clamped_to_range() {
        assert_eq!(clamp_line_height(0.5), 1.0, "低于下限夹回 1.0");
        assert_eq!(clamp_line_height(3.5), 3.0, "高于上限夹回 3.0");
        assert_eq!(clamp_line_height(1.9), 1.9, "区间内原样保留");
        assert_eq!(clamp_chars_per_line(200), 120, "超过 120 夹回 120");
        assert_eq!(clamp_chars_per_line(40), 40, "区间内原样保留");
        assert_eq!(clamp_chars_per_line(0), 0, "0 合法（跟随版式档位）");
    }

    /// 文件夹独立外观（功能清单#25）：旧 settings.json 没有该键时必须落回空 map
    /// （升级零行为变化），容器走 serde default，无需逐条目标注
    #[test]
    fn missing_folder_appearances_falls_back_to_empty() {
        let legacy: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert!(legacy.folder_appearances.is_empty(), "旧配置缺键时文件夹外观表为空");
        assert!(AppSettings::default().folder_appearances.is_empty(), "出厂默认空 map");
    }

    /// folderAppearances camelCase 往返：前端写入的目录键（含反斜杠与尾部
    /// 分隔符）与条目字段存读不变形（键名随 rename_all）
    #[test]
    fn folder_appearances_roundtrips_camel_case() {
        let s: AppSettings = serde_json::from_str(
            r#"{"folderAppearances":{"d:\\资料\\":{"fontSize":15.5,"readLayout":"wide"}}}"#,
        )
        .unwrap();
        assert_eq!(s.folder_appearances.len(), 1);
        let entry = s.folder_appearances.get("d:\\资料\\").unwrap();
        assert_eq!(entry.font_size, Some(15.5));
        assert_eq!(entry.read_layout.as_deref(), Some("wide"));
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"folderAppearances\""));
        assert!(json.contains("\"fontSize\":15.5"));
    }

    /// 条目字段级部分覆盖（功能清单#25）：只写 fontSize 时其余字段必须是 None
    /// （未覆盖项由前端 effectiveAppearance 回落全局）；显式 null 与缺键同效
    /// 落 None；空条目 {} 合法（开关刚打开、还没改任何控件的中间态）
    #[test]
    fn folder_appearance_option_fields_partial_roundtrip() {
        let s: AppSettings = serde_json::from_str(
            r#"{"folderAppearances":{"d:\\work\\":{"fontSize":15.5}}}"#,
        )
        .unwrap();
        let entry = s.folder_appearances.get("d:\\work\\").unwrap();
        assert_eq!(entry.font_size, Some(15.5));
        assert_eq!(entry.font_family, None, "缺键字段必须是 None（未覆盖项回落全局）");
        assert_eq!(entry.line_height, None);
        assert_eq!(entry.chars_per_line, None);
        assert_eq!(entry.read_layout.as_deref(), None);
        assert_eq!(entry.preview_theme.as_deref(), None);

        // 显式 null 与缺键同效（Option 反序列化语义）
        let s2: AppSettings = serde_json::from_str(
            r#"{"folderAppearances":{"d:\\work\\":{"fontFamily":null,"fontSize":14.0}}}"#,
        )
        .unwrap();
        let entry2 = s2.folder_appearances.get("d:\\work\\").unwrap();
        assert_eq!(entry2.font_family, None, "显式 null 必须落 None");
        assert_eq!(entry2.font_size, Some(14.0));
        let json = serde_json::to_string(&s2).unwrap();
        assert!(json.contains("\"fontSize\":14.0"));
        assert!(json.contains("\"fontFamily\":null"));

        // 空条目 {} 合法：开关刚打开、还没改任何控件
        let s3: AppSettings =
            serde_json::from_str(r#"{"folderAppearances":{"d:\\work\\":{}}}"#).unwrap();
        let entry3 = s3.folder_appearances.get("d:\\work\\").unwrap();
        assert!(entry3.font_size.is_none());
        assert!(entry3.font_family.is_none());

        // 整体序列化再反序列化不丢条目
        let json3 = serde_json::to_string(&s3).unwrap();
        let back: AppSettings = serde_json::from_str(&json3).unwrap();
        assert_eq!(back.folder_appearances.len(), 1);
    }

    /// 空串/全空白键的文件夹外观条目落盘兜底时丢弃，正常键原样保留
    #[test]
    fn sanitize_folder_appearances_drops_empty_keys() {
        let mut entries = HashMap::new();
        entries.insert(
            String::new(),
            FolderAppearance { font_size: Some(13.0), ..Default::default() },
        );
        entries.insert(
            "   ".into(),
            FolderAppearance { font_size: Some(12.0), ..Default::default() },
        );
        entries.insert(
            "D:\\资料\\".into(),
            FolderAppearance { font_size: Some(16.0), ..Default::default() },
        );
        let kept = sanitize_folder_appearances(entries);
        // 3 个键：空串与全空白丢弃，仅 "D:\资料\" 保留
        assert_eq!(kept.len(), 1, "空串与全空白键丢弃，正常键保留");
        let entry = kept.get("D:\\资料\\").unwrap();
        assert_eq!(entry.font_size, Some(16.0));
    }
}
