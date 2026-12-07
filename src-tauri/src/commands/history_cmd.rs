//! 版本历史（功能组3-11，坑12）：五命令薄壳，逻辑全在 history_service。
//! 只读写应用内部数据目录（app_config_dir/history），不触碰用户盘上的文档本身，
//! 文档路径仅作哈希键 —— 与 session/settings 同口径，无需授权白名单与 State。

use tauri::AppHandle;

use crate::commands::file_cmd::spawn_io;
use crate::error::AppResult;
use crate::models::{DocVersionContent, DocVersionMeta};
use crate::services::history_service;

/// 列出某文档全部版本元数据（新版在前；空 = 从未留存）
#[tauri::command]
pub async fn list_doc_versions(app: AppHandle, path: String) -> AppResult<Vec<DocVersionMeta>> {
    spawn_io(move || history_service::list(&app, &path)).await
}

/// 读取单版完整内容（meta 平铺 + 正文）
#[tauri::command]
pub async fn get_doc_version(app: AppHandle, path: String, id: String) -> AppResult<DocVersionContent> {
    spawn_io(move || history_service::get(&app, &path, &id)).await
}

/// 留存一版（保存钩子 / 恢复前快照调用）：写快照 → 更新索引 → 按上限淘汰最旧未锁定
#[tauri::command]
pub async fn save_doc_version(app: AppHandle, path: String, content: String) -> AppResult<DocVersionMeta> {
    spawn_io(move || history_service::save(&app, &path, &content)).await
}

/// 删除单版（版本列表里的显式删除入口）
#[tauri::command]
pub async fn delete_doc_version(app: AppHandle, path: String, id: String) -> AppResult<()> {
    spawn_io(move || history_service::delete(&app, &path, &id)).await
}

/// 按当前设置的上限立即整档修剪（设置里调小上限后对已有版本生效）
#[tauri::command]
pub async fn prune_doc_versions(app: AppHandle, path: String) -> AppResult<()> {
    spawn_io(move || history_service::prune(&app, &path)).await
}
