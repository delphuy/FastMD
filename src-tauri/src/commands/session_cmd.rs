use tauri::AppHandle;

use crate::commands::file_cmd::spawn_io;
use crate::error::AppResult;
use crate::models::ReadingPosMap;
use crate::services::session_service;

/* ===================== session.json：会话快照 ===================== */

/// 读取会话快照（None = 无快照或快照无效，调用方按"无会话"处理）。
#[tauri::command]
pub async fn get_session(app: AppHandle) -> AppResult<Option<serde_json::Value>> {
    // session.json 含大量脏草稿时 read_to_string 可阻塞 async runtime，入 blocking 池（P1-5）
    spawn_io(move || session_service::load(&app)).await
}

/// 写入会话快照；传 None 清除（快照为空时前端主动清文件，避免残留陈旧状态）。
/// 结构由前端定义并透传（serde_json::Value），Rust 侧不做 schema 约束。
#[tauri::command]
pub async fn set_session(app: AppHandle, snapshot: Option<serde_json::Value>) -> AppResult<()> {
    spawn_io(move || match snapshot {
        Some(v) => session_service::save(&app, &v),
        None => session_service::clear(&app),
    })
    .await
}

/* ============ reading-pos.json：阅读位置记忆（功能组3-13，坑13） ============ */
//
// 命令名锁定于 AGENTS.md §1.3 契约表第 13 行：get_reading_positions /
// set_reading_positions（复数 = 整表 set）。upsert / 入参夹紧（ratio 0~1、
// line≥1、atMs=now）/ 200 条 LRU 淘汰都在前端内存表里做
// （src/composables/useReadingPosition.ts：按文件路径为 Key 防抖 1500ms 后整表写回），
// Rust 侧只做无状态存储：读整表 / 原子写整表。

/// 读取全部阅读位置存档。无文件 / 损坏时返回空表，前端启动时整表拉取进
/// 内存缓存（get 一次），之后恢复 / 记录都不再读盘。
#[tauri::command]
pub async fn get_reading_positions(app: AppHandle) -> AppResult<ReadingPosMap> {
    // 配置目录读盘可阻塞 async runtime，入 blocking 池（同 get_session 口径，P1-5）
    spawn_io(move || session_service::load_reading_positions(&app)).await
}

/// 整表写回阅读位置存档（前端防抖停顿 / 切标签落袋时调用）。
/// 语义已在前端内存表收口，此处不重复校验，原子落盘即完事；失败静默由前端处理。
#[tauri::command]
pub async fn set_reading_positions(app: AppHandle, map: ReadingPosMap) -> AppResult<()> {
    spawn_io(move || session_service::save_reading_positions(&app, &map)).await
}
