use std::path::PathBuf;

use tauri::async_runtime::spawn_blocking;
use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, AppResult};
use crate::models::{ImageHostRequest, SavedImage};
use crate::services::image_service;
use crate::state::AppState;

#[tauri::command]
pub async fn image_host_request(request: ImageHostRequest) -> AppResult<String> {
    crate::services::image_host_service::request(request).await
}

/// 用户主动导入已安装版的图床设置，仅返回 imageHost，不改变源配置。
#[tauri::command]
pub async fn import_installed_image_host(app: AppHandle) -> AppResult<Option<serde_json::Value>> {
    let path = app.path().app_config_dir().map_err(|e| AppError::Internal(e.to_string()))?.join("settings.json");
    spawn_blocking(move || {
        if !path.exists() { return Ok(None); }
        let raw = std::fs::read_to_string(path)?;
        let value: serde_json::Value = serde_json::from_str(&raw)
            .map_err(|_| AppError::InvalidArg("已安装版本设置文件格式无效".into()))?;
        Ok(value.get("imageHost").filter(|v| v.is_object()).cloned())
    }).await.map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn save_pasted_image(
    doc_path: String,
    data: String,
    ext: String,
    state: State<'_, AppState>,
) -> AppResult<SavedImage> {
    if doc_path.is_empty() {
        return Err(AppError::InvalidArg("请先保存文档后再粘贴图片".into()));
    }
    let p = PathBuf::from(&doc_path);
    state.ensure_allowed(&p)?;
    // Base64 解码 + 落盘都在 blocking 池里做，不占 async runtime
    spawn_blocking(move || image_service::save_pasted_image(&p, &data, &ext))
        .await
        .map_err(|e| AppError::Internal(format!("图片落盘线程异常: {e}")))?
}

/// 覆盖写回压缩后的图片字节（功能组5-20 图片增强）：
/// 目标必须是白名单内已存在的本地图片，前端 Canvas 完成重编码，Rust 只负责落盘
#[tauri::command]
pub async fn write_image_bytes(
    target_path: String,
    data: String,
    state: State<'_, AppState>,
) -> AppResult<()> {
    if target_path.is_empty() {
        return Err(AppError::InvalidArg("图片路径为空".into()));
    }
    if data.is_empty() {
        return Err(AppError::InvalidArg("图片数据为空".into()));
    }
    let p = PathBuf::from(&target_path);
    state.ensure_allowed(&p)?;
    spawn_blocking(move || image_service::write_image_bytes(&p, &data))
        .await
        .map_err(|e| AppError::Internal(format!("图片写回线程异常: {e}")))?
}

/// 读取本地图片为 data URI（功能组5-20 图片增强）：供「本地 → Base64 内嵌」互转读取字节
#[tauri::command]
pub async fn image_to_base64(
    abs_path: String,
    state: State<'_, AppState>,
) -> AppResult<String> {
    if abs_path.is_empty() {
        return Err(AppError::InvalidArg("图片路径为空".into()));
    }
    let p = PathBuf::from(&abs_path);
    state.ensure_allowed(&p)?;
    spawn_blocking(move || image_service::image_to_base64(&p))
        .await
        .map_err(|e| AppError::Internal(format!("图片读取线程异常: {e}")))?
}

/// 打开工作区时，运行时把该目录加入 asset 协议授权范围（ADR-05/06），
/// 使预览中的本地图片可通过 asset:// 加载而非被拦截的 file://。
///
/// 同时它是 ADR-01 的**核心授权点**：用户显式打开的目录即进入路径白名单，
/// 其下所有条目才允许被读写命令访问。
#[tauri::command]
pub async fn allow_asset_dir(
    app: AppHandle,
    dir: String,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let p = PathBuf::from(&dir);
    if !p.is_dir() {
        return Err(AppError::NotFound(format!("目录不存在: {dir}")));
    }
    state.grant_root(&p);
    app.asset_protocol_scope()
        .allow_directory(&p, true)
        .map_err(|e| AppError::Internal(format!("asset scope 授权失败: {e}")))?;
    Ok(())
}
