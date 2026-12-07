//! 会话状态存档服务：`$APPCONFIG` 下两个独立小文件，职责与分区见各区块头。
//! 共性口径：都是「尽力而为」的体验项——文件损坏一律静默降级（忽略/空表），
//! 不值得为它们弹错打断用户；写入走 `fs_service::write_atomic`（tmp + rename），
//! 崩溃 / 断电前的最后一次写入不落半截文件。

use std::fs;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::models::ReadingPosMap;

/* ============================ session.json：会话快照 ============================ */

const FILE_NAME: &str = "session.json";

/// 会话快照文件路径：`$APPCONFIG/session.json`（与 settings.json 同目录）。
/// 快照属易变运行状态，独立于 settings.json，避免污染用户显式偏好。
/// NSIS 覆盖安装 / macOS 替换 .app 均不触碰该目录，更新重启后可完整恢复。
fn session_path(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::Internal(format!("无法定位配置目录: {e}")))?;
    fs::create_dir_all(&dir)?;
    Ok(dir.join(FILE_NAME))
}

/// 读取会话快照；不存在或解析失败一律返回 None（恢复是尽力而为，不致命）。
/// 结构由前端定义（serde_json::Value 透传），Rust 侧不做 schema 约束，
/// 快照格式演进只动前端，避免 Rust model 连带升级。
pub fn load(app: &AppHandle) -> AppResult<Option<serde_json::Value>> {
    let path = session_path(app)?;
    load_snapshot_at(&path)
}

/// 原子写入快照。
pub fn save(app: &AppHandle, snapshot: &serde_json::Value) -> AppResult<()> {
    let path = session_path(app)?;
    save_snapshot_at(&path, snapshot)
}

/// 清除快照（快照为空时由前端以 null 调用，保持文件不存在即"无会话"语义）。
pub fn clear(app: &AppHandle) -> AppResult<()> {
    let path = session_path(app)?;
    if path.exists() {
        fs::remove_file(&path)?;
    }
    Ok(())
}

/// load 的纯文件内核（tempdir 单测走这里，不依赖 AppHandle）
fn load_snapshot_at(path: &Path) -> AppResult<Option<serde_json::Value>> {
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(path)?;
    match serde_json::from_str::<serde_json::Value>(&raw) {
        Ok(v) => Ok(Some(v)),
        Err(e) => {
            log_warn(format!("session.json 解析失败，忽略本次会话恢复: {e}"));
            Ok(None)
        }
    }
}

/// save 的纯文件内核
fn save_snapshot_at(path: &Path, snapshot: &serde_json::Value) -> AppResult<()> {
    let json = serde_json::to_vec(snapshot)
        .map_err(|e| AppError::Internal(format!("会话快照序列化失败: {e}")))?;
    crate::services::fs_service::write_atomic(path, &json)?;
    Ok(())
}

/* =================== reading-pos.json：阅读位置记忆（功能组3-13，坑13） =================== */
//
// 设计取舍：
// - 独立小文件而不是塞进 settings.json / session.json——前者是用户显式偏好、
//   后者整包随会话清写，阅读位置是「按文档路径累积、跨会话长存」的第三类状态；
// - 表项存归一化比例（ratio）而不是像素：窗口尺寸、字号、版式宽度任一变化后，
//   前端按当前布局反算仍能落到「读到全文大约几成」；
// - 契约（AGENTS.md §1.3 命令表第 13 行）：整表 get / set。upsert、入参夹紧
//   （ratio 0~1、line≥1、atMs=now）与 200 条 LRU 淘汰全部在前端内存表里做
//   （src/composables/useReadingPosition.ts，防抖 1500ms 后整表写回），
//   Rust 侧是无状态存储层：不重复校验、不维护上限，读写即完事；
// - 文件损坏 / 单条字段缺省一律宽容处理（整文件解析失败 → 空表重来、
//   条目缺字段按默认补齐）：位置记忆是尽力而为的体验项。

const READING_POS_FILE_NAME: &str = "reading-pos.json";

/// 存档文件路径：`$APPCONFIG/reading-pos.json`（与 session.json 同目录）
fn reading_pos_path(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::Internal(format!("无法定位配置目录: {e}")))?;
    fs::create_dir_all(&dir)?;
    Ok(dir.join(READING_POS_FILE_NAME))
}

/// 读取整张阅读位置表；文件不存在 / 解析失败一律返回空表（静默重来）
pub fn load_reading_positions(app: &AppHandle) -> AppResult<ReadingPosMap> {
    let path = reading_pos_path(app)?;
    load_reading_positions_at(&path)
}

/// 原子写整表（前端防抖停顿 / 切标签时调用；语义已在前端收口，此处照单落盘）
pub fn save_reading_positions(app: &AppHandle, map: &ReadingPosMap) -> AppResult<()> {
    let path = reading_pos_path(app)?;
    save_reading_positions_at(&path, map)
}

/// load 的纯文件内核（tempdir 单测走这里，不依赖 AppHandle）
fn load_reading_positions_at(path: &Path) -> AppResult<ReadingPosMap> {
    if !path.exists() {
        return Ok(ReadingPosMap::new());
    }
    let raw = fs::read_to_string(path)?;
    match serde_json::from_str::<ReadingPosMap>(&raw) {
        Ok(v) => Ok(v),
        Err(e) => {
            log_warn(format!("reading-pos.json 解析失败，忽略全部阅读位置: {e}"));
            Ok(ReadingPosMap::new())
        }
    }
}

/// save 的纯文件内核
fn save_reading_positions_at(path: &Path, map: &ReadingPosMap) -> AppResult<()> {
    let json = serde_json::to_vec(map)
        .map_err(|e| AppError::Internal(format!("阅读位置序列化失败: {e}")))?;
    crate::services::fs_service::write_atomic(path, &json)?;
    Ok(())
}

fn log_warn(msg: String) {
    eprintln!("[fastmd][warn] {msg}");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::ReadingPosEntry;

    // ---- reading-pos.json：tempdir 闭环（真写文件再读回，不 mock fs） ----

    #[test]
    fn reading_pos_roundtrip_camel_case() {
        let mut map = ReadingPosMap::new();
        map.insert(
            "D:/docs/a.md".to_string(),
            ReadingPosEntry {
                ratio: 0.75,
                line: 42,
                at_ms: 1_735_000_000_000,
            },
        );
        // 字段小写驼峰：与前端 types.ts 的 ReadingPosEntry 逐字段镜像（models.rs ↔ types.ts）
        let json = serde_json::to_string(&map).unwrap();
        assert!(json.contains(r#""ratio":0.75"#), "ratio 应驼峰直出: {json}");
        assert!(json.contains(r#""line":42"#), "line 应驼峰直出: {json}");
        assert!(
            json.contains(r#""atMs":1735000000000"#),
            "at_ms 应序列化为 atMs: {json}"
        );
        // 文件闭环：原子写入 → 原样读回
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(READING_POS_FILE_NAME);
        save_reading_positions_at(&file, &map).unwrap();
        let back = load_reading_positions_at(&file).unwrap();
        let entry = back.get("D:/docs/a.md").copied().unwrap();
        assert_eq!(
            (entry.ratio, entry.line, entry.at_ms),
            (0.75, 42, 1_735_000_000_000)
        );
    }

    #[test]
    fn reading_pos_corrupt_file_falls_back_to_empty() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(READING_POS_FILE_NAME);
        // 文件不存在 → 空表（首启无档案）
        assert!(load_reading_positions_at(&file).unwrap().is_empty());
        // 整文件损坏（顶层不是对象）→ 空表重来
        std::fs::write(&file, "[]").unwrap();
        assert!(load_reading_positions_at(&file).unwrap().is_empty());
        // 单条缺字段按默认补齐：条目残缺不废整表
        std::fs::write(&file, r#"{"a.md":{}}"#).unwrap();
        let m = load_reading_positions_at(&file).unwrap();
        let e = m.get("a.md").copied().unwrap();
        assert_eq!((e.ratio, e.line, e.at_ms), (0.0, 0, 0));
    }
}
