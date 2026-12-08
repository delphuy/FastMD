use tauri::AppHandle;

use crate::commands::file_cmd::{reveal_in_fm, spawn_io};
use crate::error::{AppError, AppResult};
use crate::models::{AppSettings, PortableStatus};
use crate::services::{paths_service, settings_service};

#[tauri::command]
pub async fn get_settings(app: AppHandle) -> AppResult<AppSettings> {
    // settings.json 读写是同步 IO：放 blocking 池，避免占用 async runtime（P1-5）
    spawn_io(move || settings_service::load(&app)).await
}

#[tauri::command]
pub async fn set_settings(app: AppHandle, settings: AppSettings) -> AppResult<()> {
    spawn_io(move || settings_service::save(&app, &settings)).await
}

/// 便携模式运行时状态（功能清单#26）：设置-关于页展示当前模式与数据目录。
/// 含一次目录可写探测（建删临时文件），与 get_settings 同走 blocking 池。
#[tauri::command]
pub async fn get_portable_status(app: AppHandle) -> AppResult<PortableStatus> {
    spawn_io(move || Ok(paths_service::portable_status(&app))).await
}

/// 在系统文件管理器中打开数据目录（关于页「打开数据目录」按钮）。
/// 复用 file_cmd 的 reveal_in_fm（explorer /select 同款定位）。
/// 不走 ensure_allowed：应用自身数据目录，与 settings / css-templates /
/// history 的存储口径一致（应用内部数据目录，无需授权白名单）。
#[tauri::command]
pub async fn reveal_data_dir(app: AppHandle) -> AppResult<()> {
    let dir = paths_service::app_data_dir(&app)?;
    if !dir.exists() {
        // 不自动创建：便携态目录必然存在（判定前提），安装态首次运行尚未写过
        // 设置时可能出现——如实报错，不替用户造目录
        return Err(AppError::NotFound(format!(
            "数据目录不存在: {}",
            dir.display()
        )));
    }
    spawn_io(move || reveal_in_fm(&dir)).await
}
