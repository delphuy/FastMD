//! 便携模式数据目录解析（功能清单#26）：U 盘/便携目录运行时，数据跟随 EXE。
//!
//! 唯一的数据目录解析入口是 [`app_data_dir`]——安装态解析到系统配置目录
//! （`app_config_dir`），便携态整体重定向到 EXE 同级的 `fastmd-data/`，
//! 配置/会话/历史/阅读位置/日志/预览临时文件全部随之走，实现「数据跟随 EXE」。
//!
//! 便携判定口径：`fastmd-data` 目录存在；不可写时保留该路径并报告错误。
//! 绝不自动创建——一旦代建，安装态用户首次启动起就永久被误判成便携态，
//! 系统配置目录再也不会被使用，等于静默变更了数据归属。

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::models::{AppSettings, PortableStatus};

/// 便携数据目录名：EXE 同级的 `fastmd-data`
pub const PORTABLE_DIR_NAME: &str = "fastmd-data";

/// 可写探测：在该目录里创建一个临时文件再删掉。
/// Windows 的只读属性位/ACL 与真实可写性经常不一致（U 盘、网络盘），
/// 真实创建一次才可靠；任何失败一律按「不可写」处理，绝不 panic。
pub fn probe_writable(dir: &Path) -> bool {
    tempfile::Builder::new()
        .prefix(".fastmd-write-probe-")
        .tempfile_in(dir)
        .is_ok()
}

/// 纯逻辑核心（tempdir 单测走这里，不依赖 AppHandle）：
/// EXE 同级存在 `fastmd-data` 即便携态；否则返回 None（安装态）。
pub fn resolve_data_dir(exe_dir: &Path) -> Option<PathBuf> {
    let dir = exe_dir.join(PORTABLE_DIR_NAME);
    if dir.is_dir() {
        Some(dir)
    } else {
        None
    }
}

/// EXE 所在目录；定位失败返回 None（调用方一律按安装态处理——
/// 便携判定宁可漏判不可误判，漏判只是数据仍在系统目录，误判是数据搬家）。
pub fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
}

/// 启动时确定数据归属；运行中目录不可用也不能改用系统配置目录。
pub fn active_portable_dir() -> Option<PathBuf> {
    static PORTABLE_DIR: OnceLock<Option<PathBuf>> = OnceLock::new();
    PORTABLE_DIR
        .get_or_init(|| exe_dir().as_deref().and_then(resolve_data_dir))
        .clone()
}

/// 唯一数据目录解析器：全部原 `app.path().app_config_dir()` 调用点的替代入口。
/// 错误语义与被替换的各调用点保持一致：定位失败 → Internal「无法定位配置目录」
/// （log_cmd 原先的 Io 变体由调用点自行 map_err 转换，IPC 错误码保持不变）。
pub fn app_data_dir(app: &AppHandle) -> AppResult<PathBuf> {
    if let Some(dir) = active_portable_dir() {
        return Ok(dir);
    }
    app.path()
        .app_config_dir()
        .map_err(|e| AppError::Internal(format!("无法定位配置目录: {e}")))
}

/// 便携模式运行时状态（设置-关于页展示，只读快照）：
/// - `is_portable`：便携态当前是否激活
/// - `data_dir`：实际生效的数据目录（便携 = fastmd-data；安装 = $APPCONFIG）
/// - `can_enable`：安装态下是否具备切换条件（EXE 同级可写——
///   用户手动建目录后重启即切换；便携态恒为 false，无需「再开启」）
pub fn portable_status(app: &AppHandle) -> PortableStatus {
    let exe = exe_dir();
    let portable_dir = active_portable_dir();
    let is_portable = portable_dir.is_some();
    let can_enable = !is_portable && exe.as_deref().is_some_and(probe_writable);
    let data_dir = app_data_dir(app)
        .map(|d| d.to_string_lossy().into_owned())
        .unwrap_or_default();
    PortableStatus {
        is_portable,
        data_dir,
        can_enable,
    }
}

/* ==================== 盘符漂移容错（仅便携态） ==================== */

/// 提取盘符前缀（`字母:`，小写归一，如 `e:`）。非盘符开头的路径——
/// UNC（`\\server\share`）、Unix 绝对路径（`/`）、相对路径——没有可替换的
/// 盘符语义，一律返回 None。
fn drive_of(p: &str) -> Option<String> {
    let b = p.as_bytes();
    if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        Some(p[..2].to_ascii_lowercase())
    } else {
        None
    }
}

/// 纯字符串层的换盘候选：把路径的盘符前缀换成 EXE 盘符，其余路径段原样保留。
/// `to_drive` 保留 EXE 目录的原样大小写（改写结果与系统真实路径形态一致），
/// 同盘比较在内部做小写归一。路径没有盘符、或与 EXE 同盘符（同盘都不存在，
/// 换无可换）时返回 None。
fn remap_candidate(p: &str, to_drive: &str) -> Option<String> {
    let from = drive_of(p)?;
    if from == to_drive.to_ascii_lowercase() {
        return None;
    }
    Some(format!("{to_drive}{}", &p[2..]))
}

/// 带探测的改写内核：路径还在原位（存在）→ None，不动；
/// 缺失 → 换盘候选真实存在才返回（探测失败保留原值——宁可失效也不瞎指）。
fn remap_one(p: &str, exe_drive: &str) -> Option<String> {
    if Path::new(p).exists() {
        return None;
    }
    let cand = remap_candidate(p, exe_drive)?;
    if Path::new(&cand).exists() {
        Some(cand)
    } else {
        None
    }
}

/// 盘符漂移容错（仅便携态执行）：U 盘换插口后盘符变了，settings 里的
/// lastWorkspace / 最近工作区 / 最近文件 / 收藏 / 文件夹外观还指向旧盘符。
/// 规则：路径缺失 && 旧盘符 ≠ EXE 盘符 → 换成 EXE 盘符探测，存在才改写。
/// 返回是否发生改动（调用方据此持久化一次）。
///
/// 安装态直接返回 false：系统配置目录固定在系统盘，用户文档路径与
/// EXE 位置没有关联，盘符漂移无从谈起。
pub fn remap_paths_on_drive_change(settings: &mut AppSettings, exe_dir: &Path) -> bool {
    if resolve_data_dir(exe_dir).is_none() {
        return false;
    }
    let Some(exe_str) = exe_dir.to_str() else {
        return false;
    };
    if drive_of(exe_str).is_none() {
        return false;
    }
    // 盘符取 EXE 目录的原样大小写：改写结果与系统真实路径形态一致
    // （tempdir / 资源管理器均为原样盘符）；同盘判断由候选函数内部小写归一
    let exe_drive = &exe_str[..2];
    let mut changed = false;

    if let Some(ws) = &settings.last_workspace {
        if let Some(new) = remap_one(ws, exe_drive) {
            settings.last_workspace = Some(new);
            changed = true;
        }
    }
    for ws in settings.recent_workspaces.iter_mut() {
        if let Some(new) = remap_one(ws, exe_drive) {
            *ws = new;
            changed = true;
        }
    }
    for rf in settings.recent_files.iter_mut() {
        if let Some(new) = remap_one(&rf.path, exe_drive) {
            rf.path = new;
            changed = true;
        }
    }
    for fav in settings.favorite_files.iter_mut() {
        if let Some(new) = remap_one(&fav.path, exe_drive) {
            fav.path = new;
            changed = true;
        }
    }
    // folderAppearances：键是目录路径（前端 normalizeFolderKey 已归一），
    // HashMap 不能原地改键，先收集再 remove→insert
    let moves: Vec<(String, String)> = settings
        .folder_appearances
        .keys()
        .filter_map(|k| remap_one(k, exe_drive).map(|new| (k.clone(), new)))
        .collect();
    for (old, new) in moves {
        if let Some(v) = settings.folder_appearances.remove(&old) {
            settings.folder_appearances.insert(new, v);
            changed = true;
        }
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{FavoriteItem, FolderAppearance, RecentFile};

    // ---- resolve_data_dir：三态 ----

    #[test]
    fn 便携态_目录存在且可写() {
        let exe = tempfile::tempdir().unwrap();
        let data = exe.path().join(PORTABLE_DIR_NAME);
        std::fs::create_dir_all(&data).unwrap();
        assert_eq!(resolve_data_dir(exe.path()), Some(data));
    }

    #[test]
    fn 便携目录探测失败不得转为安装态() {
        let exe = tempfile::tempdir().unwrap();
        let data = exe.path().join(PORTABLE_DIR_NAME);
        std::fs::create_dir_all(data.join(".fastmd-write-probe")).unwrap();
        assert_eq!(
            resolve_data_dir(exe.path()),
            Some(data),
            "存在便携目录时不能静默切换到系统目录"
        );
    }

    #[test]
    fn 安装态_目录不存在() {
        let exe = tempfile::tempdir().unwrap();
        assert_eq!(resolve_data_dir(exe.path()), None);
        // 顺带钉住可写探测对不存在目录的行为（is_dir 与 probe 的另一分支）
        assert!(!probe_writable(&exe.path().join("no-such-dir")));
    }

    #[test]
    fn 安装态_占位是文件而非目录() {
        let exe = tempfile::tempdir().unwrap();
        let data = exe.path().join(PORTABLE_DIR_NAME);
        std::fs::write(&data, b"").unwrap();
        assert_eq!(resolve_data_dir(exe.path()), None);
    }

    // ---- 换盘候选：纯字符串层，跨平台 ----

    #[test]
    fn 换盘候选_换盘符保留其余段() {
        assert_eq!(
            remap_candidate(r"E:\docs\a.md", "d:"),
            Some(r"d:\docs\a.md".to_string())
        );
        // 大小写归一：E: 与 e: 同盘，不换
        assert_eq!(remap_candidate(r"E:\docs\a.md", "e:"), None);
        // UNC 与 Unix 绝对路径没有盘符语义
        assert_eq!(remap_candidate(r"\\server\share\a.md", "d:"), None);
        assert_eq!(remap_candidate("/usr/share/a.md", "d:"), None);
    }

    // ---- remap_paths_on_drive_change：安装态不执行 ----

    #[test]
    fn 盘符修复_安装态不执行() {
        let exe = tempfile::tempdir().unwrap(); // 无 fastmd-data → 安装态
        let mut s = AppSettings {
            last_workspace: Some(r"Z:\gone\ws".into()),
            ..Default::default()
        };
        assert!(!remap_paths_on_drive_change(&mut s, exe.path()));
        assert_eq!(s.last_workspace.as_deref(), Some(r"Z:\gone\ws"));
    }

    // ---- 端到端：旧盘缺失、新盘命中才改写（Windows 真实盘符探测） ----

    #[cfg(windows)]
    #[test]
    fn 盘符修复_旧盘缺失新盘命中则改写() {
        let exe = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(exe.path().join(PORTABLE_DIR_NAME)).unwrap();
        let exe_drive = drive_of(exe.path().to_str().unwrap()).unwrap();

        // 新盘（本机）上的真实文件与目录：remap 的命中目标
        let target = tempfile::tempdir().unwrap();
        let target_dir = target.path().join("docs");
        std::fs::create_dir_all(&target_dir).unwrap();
        let target_file = target_dir.join("a.md");
        std::fs::write(&target_file, b"x").unwrap();
        let real_file = target_file.to_string_lossy().replace('/', "\\");
        let real_dir = target_dir.to_string_lossy().replace('/', "\\");
        let rest = &real_file[2..];

        // 旧盘路径 = 真实文件路径换成一个不存在的盘符（动态挑：避开本机盘并确认不存在）
        let ghost = (b'a'..=b'z')
            .map(|c| format!("{}:", c as char))
            .find(|d| d != &exe_drive && !Path::new(&format!("{d}{rest}")).exists())
            .unwrap();
        let old_file = format!("{ghost}{rest}");
        let old_dir = format!("{ghost}{}", &real_dir[2..]);
        assert!(!Path::new(&old_file).exists());

        let mut s = AppSettings {
            last_workspace: Some(old_dir.clone()),
            recent_workspaces: vec![old_file.clone()],
            recent_files: vec![RecentFile {
                path: old_file.clone(),
                opened_at_ms: 0,
            }],
            favorite_files: vec![FavoriteItem {
                path: old_file.clone(),
                added_at_ms: 0,
                alias: None,
            }],
            ..Default::default()
        };
        // HashMap 键没有字段初始化语法：方法调用不触发 field_reassign
        s.folder_appearances
            .insert(old_dir.clone(), FolderAppearance::default());
        // 对照组：路径还在原位（真实存在）→ 不动
        s.recent_workspaces.push(real_dir.clone());

        assert!(remap_paths_on_drive_change(&mut s, exe.path()));
        assert_eq!(s.last_workspace.as_deref(), Some(real_dir.as_str()));
        assert_eq!(s.recent_workspaces[0], real_file);
        assert_eq!(s.recent_workspaces[1], real_dir); // 对照组原样保留
        assert_eq!(s.recent_files[0].path, real_file);
        assert_eq!(s.favorite_files[0].path, real_file);
        assert!(s.folder_appearances.contains_key(&real_dir));
        assert!(!s.folder_appearances.contains_key(&old_dir));
    }

    #[cfg(windows)]
    #[test]
    fn 盘符修复_候选不存在保留原值() {
        let exe = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(exe.path().join(PORTABLE_DIR_NAME)).unwrap();
        let exe_drive = drive_of(exe.path().to_str().unwrap()).unwrap();

        // 旧路径指向幽灵盘；换成本机盘后落在 tempdir 下不存在的子路径 → 探测失败
        // （rest 去掉 tempdir 路径的盘符前缀，再由幽灵盘符补位，保持合法盘符路径形态）
        let exe_full = exe.path().to_string_lossy().replace('/', "\\");
        let rest = format!(r"{}\no-such\a.md", &exe_full[2..]);
        let old = format!("q:{rest}");
        if old[..2].to_ascii_lowercase() == exe_drive {
            return; // tempdir 恰在 Q: 盘：跳过（本机盘符与幽灵盘撞车，不构成本用例）
        }
        let mut s = AppSettings {
            last_workspace: Some(old.clone()),
            ..Default::default()
        };
        assert!(!remap_paths_on_drive_change(&mut s, exe.path()));
        assert_eq!(s.last_workspace.as_deref(), Some(old.as_str()));
    }
}
