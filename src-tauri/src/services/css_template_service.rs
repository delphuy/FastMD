//! CSS 模板仓库（功能组4-18，批量导出）：`$APPCONFIG/css-templates/*.css`。
//! 模板名 = 文件名去 `.css` 扩展；元数据即文件本身，不进 AppSettings。
//! 存储全在应用内部数据目录，与 history/session 同口径——无需授权白名单与 State。
//! 纯逻辑函数收 `base`（单测用 tempdir），AppHandle 壳给 app_config_dir。

use std::fs;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::models::CssTemplateMeta;
use crate::services::fs_service;

const CSS_TEMPLATES_DIR: &str = "css-templates";
/// 单模板体积上限（字节）：CSS 模板是几百行量级的样式表，超 1MB 多半是误存了别的东西；
/// 列表按「跳过 + 告警」处理，不让一个坏文件拖垮整个模板下拉框
const MAX_TEMPLATE_BYTES: u64 = 1024 * 1024;
/// 模板名长度上限（字符数）：文件名留给用户，超长拒绝
const MAX_NAME_CHARS: usize = 120;

fn log_warn(msg: String) {
    eprintln!("[fastmd][warn] {msg}");
}

/// Windows 保留设备名（带扩展也仍然保留，Win32 命名空间规则），保存前拒绝
fn is_windows_reserved_stem(stem: &str) -> bool {
    const RESERVED: &[&str] = &[
        "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7",
        "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
    ];
    let lower = stem.to_lowercase();
    RESERVED.contains(&lower.as_str())
}

/// 模板名 → 安全文件名 stem：去首尾空白；拒绝空名、纯点号、路径分隔符（两种形态）、
/// Windows 非法字符、控制字符、保留设备名与超长名。None = 不可用，调用方报 INVALID_ARG。
/// 这一层同时就是路径穿越防线：合法 stem 不可能拼出 `..` 段或绝对路径。
fn sanitize_name(name: &str) -> Option<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." || trimmed.ends_with('.') {
        // 结尾带点的目录名在 Windows 上创建/删除都受限（Win32 规则），一并拒绝
        return None;
    }
    if trimmed.chars().count() > MAX_NAME_CHARS {
        return None;
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
    {
        return None;
    }
    if is_windows_reserved_stem(trimmed) {
        return None;
    }
    Some(trimmed.to_string())
}

fn template_file(base: &Path, stem: &str) -> PathBuf {
    base.join(format!("{stem}.css"))
}

// ---------- 纯逻辑核心（目录由调用方给：单测用 tempdir，命令层给 app_config_dir） ----------

/// 列出全部模板（按名排序，忽略大小写稳定排序）。目录不存在按空表处理；
/// 单文件坏损（非 UTF-8 / 超上限 / 读失败）跳过并告警，不拖垮整表。
fn list_at(base: &Path) -> AppResult<Vec<CssTemplateMeta>> {
    let entries = match fs::read_dir(base) {
        Ok(it) => it,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(AppError::Io(format!("模板目录读取失败: {e}"))),
    };
    let mut list: Vec<CssTemplateMeta> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("css") {
            continue;
        }
        let Some(name) = path.file_stem().and_then(|s| s.to_str()) else {
            continue; // 文件名非 UTF-8：无法成为模板名，跳过
        };
        match fs::metadata(&path).map(|m| m.len()) {
            Ok(len) if len > MAX_TEMPLATE_BYTES => {
                log_warn(format!("CSS 模板 {name} 超过 1MB 上限，列表跳过"));
                continue;
            }
            Err(_) => continue,
            _ => {}
        }
        match fs::read_to_string(&path) {
            Ok(css) => list.push(CssTemplateMeta {
                name: name.to_string(),
                css,
            }),
            Err(e) => {
                log_warn(format!("CSS 模板 {name} 读取失败，列表跳过: {e}"));
            }
        }
    }
    list.sort_by_key(|a| a.name.to_lowercase());
    Ok(list)
}

/// 保存模板（同名覆盖）。名字先过 sanitize；写入走原子写，半写不会留残缺模板。
fn save_at(base: &Path, name: &str, css: &str) -> AppResult<CssTemplateMeta> {
    let stem = sanitize_name(name)
        .ok_or_else(|| AppError::InvalidArg(format!("模板名不可用: {name}")))?;
    fs::create_dir_all(base)?;
    fs_service::write_atomic(&template_file(base, &stem), css.as_bytes())?;
    Ok(CssTemplateMeta {
        name: stem,
        css: css.to_string(),
    })
}

/// 删除模板：名字先过 sanitize（非法名不落到文件系统层面去撞 404/越界），
/// 不存在报 NOT_FOUND。
fn delete_at(base: &Path, name: &str) -> AppResult<()> {
    let stem = sanitize_name(name)
        .ok_or_else(|| AppError::InvalidArg(format!("模板名不可用: {name}")))?;
    let path = template_file(base, &stem);
    if !path.is_file() {
        return Err(AppError::NotFound(format!("模板不存在: {stem}")));
    }
    fs::remove_file(&path)?;
    Ok(())
}

// ---------- AppHandle 壳（命令层调用；存储同 history：应用内部数据目录，无需授权白名单） ----------

fn css_templates_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::Internal(format!("无法定位配置目录: {e}")))?
        .join(CSS_TEMPLATES_DIR);
    Ok(dir)
}

pub fn list(app: &AppHandle) -> AppResult<Vec<CssTemplateMeta>> {
    list_at(&css_templates_dir(app)?)
}

pub fn save(app: &AppHandle, name: &str, css: &str) -> AppResult<CssTemplateMeta> {
    save_at(&css_templates_dir(app)?, name, css)
}

pub fn delete(app: &AppHandle, name: &str) -> AppResult<()> {
    delete_at(&css_templates_dir(app)?, name)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 覆盖口径：名字白名单（穿越/非法/保留名拒绝，CJK 与空格放行）；保存即覆盖；
    /// 列表排序 + 坏文件跳过；删除闭环；目录不存在按空表。
    #[test]
    fn sanitize_name_accepts_good_and_rejects_bad() {
        assert_eq!(sanitize_name(" 暗夜主题 "), Some("暗夜主题".into()));
        assert_eq!(sanitize_name("My Template v2"), Some("My Template v2".into()));
        assert_eq!(sanitize_name("中文 名.md 风格"), Some("中文 名.md 风格".into()));
        // 穿越与路径形态
        assert_eq!(sanitize_name("../evil"), None);
        assert_eq!(sanitize_name(".."), None);
        assert_eq!(sanitize_name("."), None);
        assert_eq!(sanitize_name(""), None);
        assert_eq!(sanitize_name("   "), None);
        assert_eq!(sanitize_name("a/b"), None);
        assert_eq!(sanitize_name("a\\b"), None);
        // Windows 非法/保留
        assert_eq!(sanitize_name("a:b"), None);
        assert_eq!(sanitize_name("a?b"), None);
        assert_eq!(sanitize_name("a*b"), None);
        assert_eq!(sanitize_name("a<b>c"), None);
        assert_eq!(sanitize_name("con"), None);
        assert_eq!(sanitize_name("NUL"), None);
        assert_eq!(sanitize_name("COM3"), None);
        // 结尾点号与超长
        assert_eq!(sanitize_name("trailing."), None);
        assert_eq!(sanitize_name(&"x".repeat(121)), None);
        assert_eq!(sanitize_name(&"x".repeat(120)), Some("x".repeat(120)));
    }

    #[test]
    fn save_list_roundtrip_sorted() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        save_at(base, "zeta", "b{}").unwrap();
        save_at(base, "Alpha", "a{}").unwrap();
        save_at(base, "中文模板", "/* c */").unwrap();

        let list = list_at(base).unwrap();
        assert_eq!(list.len(), 3);
        // 忽略大小写稳定排序：Alpha < zeta < 中文模板（按 UTF-8 字节序，中文靠后）
        assert_eq!(list[0].name, "Alpha");
        assert_eq!(list[1].name, "zeta");
        assert_eq!(list[2].name, "中文模板");
        assert_eq!(list[0].css, "a{}");
        assert!(base.join("Alpha.css").is_file());
        assert!(base.join("中文模板.css").is_file());
    }

    #[test]
    fn save_same_name_overwrites() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        save_at(base, "same", "first").unwrap();
        let meta = save_at(base, " same ", "second").unwrap();
        // 首尾空白归一后落同名文件：一次覆盖，不产生第二条
        assert_eq!(meta.name, "same");
        assert_eq!(meta.css, "second");
        let list = list_at(base).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].css, "second");
    }

    #[test]
    fn save_rejects_bad_names_without_touching_fs() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        for bad in ["../evil", "a/b", "", "con"] {
            let err = save_at(base, bad, "x").unwrap_err();
            assert_eq!(err.code(), "INVALID_ARG", "名字 {bad:?} 必须拒绝");
        }
        // 被拒的保存不落任何文件（穿越名尤其不能写出 base 之外）
        assert_eq!(list_at(base).unwrap().len(), 0);
        assert!(!base.parent().unwrap().join("evil.css").exists());
    }

    #[test]
    fn list_skips_non_css_and_oversize() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        fs::create_dir_all(base).unwrap();
        save_at(base, "ok", "a{}").unwrap();
        fs::write(base.join("notes.txt"), "not css").unwrap();
        fs::write(base.join("big.css"), "x".repeat(1024 * 1024 + 1)).unwrap();
        fs::create_dir_all(base.join("sub.css")).unwrap(); // 同名目录不是文件，跳过

        let list = list_at(base).unwrap();
        assert_eq!(list.len(), 1, "只有合法小体积 .css 进列表");
        assert_eq!(list[0].name, "ok");
    }

    #[test]
    fn list_missing_dir_is_empty() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(list_at(&tmp.path().join("css-templates")).unwrap().len(), 0);
    }

    #[test]
    fn delete_closure_and_errors() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        save_at(base, "gone", "a{}").unwrap();
        delete_at(base, " gone ").unwrap(); // 名字归一同保存
        assert!(!base.join("gone.css").exists());

        let err = delete_at(base, "gone").unwrap_err();
        assert_eq!(err.code(), "NOT_FOUND");
        let err2 = delete_at(base, "../bad").unwrap_err();
        assert_eq!(err2.code(), "INVALID_ARG");
    }
}
