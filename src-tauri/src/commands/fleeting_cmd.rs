//! 闪念（功能清单#22）：三命令薄壳，逻辑全在 fleeting_service。
//!
//! get/save_fleeting_notes 只读写应用内部数据目录的 fleeting-notes.json
//! （安装态 $APPCONFIG / 便携态 fastmd-data），不触碰用户盘上的文档，
//! 与 session/settings/history 同口径，无需授权白名单与 State。
//!
//! append_fleeting_to_doc 写用户文档路径：必须先过 ADR-01 授权白名单
//! （ensure_allowed 在 spawn_io 之外先行，State 不进 'static 闭包，
//! 同 file_cmd::write_file_atomic 口径），再做编码安全的尾部追加。

use std::path::PathBuf;

use tauri::{AppHandle, State};

use crate::commands::file_cmd::spawn_io;
use crate::error::AppResult;
use crate::models::FleetingNote;
use crate::services::fleeting_service;
use crate::state::AppState;

/// 读整表（前端抽屉打开时懒加载一次；空 = 还没有闪念）
#[tauri::command]
pub async fn get_fleeting_notes(app: AppHandle) -> AppResult<Vec<FleetingNote>> {
    spawn_io(move || fleeting_service::list(&app)).await
}

/// 写整表（全量覆盖语义：前端是唯一真相源，增删归档后立即整表落盘）
#[tauri::command]
pub async fn save_fleeting_notes(app: AppHandle, notes: Vec<FleetingNote>) -> AppResult<()> {
    spawn_io(move || fleeting_service::save(&app, notes)).await
}

/// 把一条闪念文本追加进任意授权路径的文档（「归档到其他文档」通路）：
/// 编码安全——UTF-8 原样追加、GBK/UTF-16 按原编码转码追加，
/// 已有字节全程不重写；目标编码无法表示的字符报 ENCODING_ERROR 拒绝。
#[tauri::command]
pub async fn append_fleeting_to_doc(
    path: String,
    text: String,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let p = PathBuf::from(&path);
    state.ensure_allowed(&p)?;
    spawn_io(move || fleeting_service::append_to_doc(&p, &text)).await
}
