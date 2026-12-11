//! FastMD 本地 Markdown 编辑与阅读器（Tauri 2 后端入口）。

mod commands;
mod error;
mod models;
mod services;
mod state;

use std::path::Path;

use tauri::utils::config::Color;
use tauri::{Emitter, Manager};

use crate::models::AppSettings;

/// 从命令行参数里筛出"真实存在的文件"路径（跳过 argv[0] 与开关项）。
/// Windows「打开方式」/ 双击关联文件时，路径作为普通参数传入。
/// 仅要求存在且是文件——扩展名分流（md/docx/图片/其它）交给前端 openFilePath。
fn collect_file_args(argv: &[String]) -> Vec<String> {
    argv.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .filter(|a| Path::new(a).is_file())
        .cloned()
        .collect()
}

/// 把「用…打开」递交的 URL 转成本地文件路径。
/// macOS 经 Apple Event（RunEvent::Opened）给的是 file:// URL；
/// 非本地文件 URL 一律忽略，不存在的路径也丢弃（与命令行参数口径一致）。
#[cfg(any(target_os = "macos", test))]
fn file_urls_to_paths(urls: &[tauri::Url]) -> Vec<String> {
    urls.iter()
        .filter_map(|url| url.to_file_path().ok())
        .filter(|path| path.is_file())
        .map(|path| path.to_string_lossy().into_owned())
        .collect()
}

/// 把文件所在目录加入授权白名单（点击关联文件 = 用户显式意图，ADR-01 授权点之一）
fn grant_for_files(app: &tauri::AppHandle, files: &[String]) {
    let st = app.state::<state::AppState>();
    for f in files {
        if let Some(dir) = Path::new(f).parent() {
            st.grant_root(dir);
        }
    }
}

/// 「打开方式」文件的统一派发：Windows 的命令行 / 单实例转发、macOS 的 Apple Event
/// 共用这一条。前端监听器还没注册时先入队（挂载后经 take_pending_open_args 取走），
/// 否则启动瞬间到达的文件会被事件循环静默丢弃。
fn dispatch_open_files(app: &tauri::AppHandle, files: Vec<String>) {
    if files.is_empty() {
        return;
    }
    grant_for_files(app, &files);
    if app.state::<state::AppState>().stage_open_files(files.clone()) {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.emit("open-file-args", files);
        }
    }
}

fn focus_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

/// 恢复上次会话的目录授权：上次工作区 + 最近文件与收藏文件所在目录。
/// 没有这一步，重启后点"最近文件/收藏"会被白名单拒绝（PERMISSION_DENIED），
/// 等于用安全缺口换功能性回退。
///
/// ★ 整包跑在后台线程（启动提速 P2）：`grant_root` 内的 `canonicalize()` 对失效网络盘、
/// 拔掉的移动硬盘会走到 Windows 路径解析超时，单条就能卡住数秒，而它原先在 `setup` 里
/// ——窗口显示之前。用户看到的不是"慢"，是"双击图标后毫无反应"。
/// 授权是尽力而为、且晚到几百毫秒不影响功能：前端打开任何文件都另有
/// `allow_asset_dir` / 对话框授权通路。
fn grant_session_roots(app: &tauri::AppHandle, settings: Option<&AppSettings>) {
    let Some(settings) = settings else {
        return;
    };
    let st = app.state::<state::AppState>();
    if let Some(ws) = &settings.last_workspace {
        st.grant_root(Path::new(ws));
    }
    for rf in &settings.recent_files {
        if let Some(dir) = Path::new(&rf.path).parent() {
            st.grant_root(dir);
        }
    }
    // 收藏文件同理：数据在设置里与工作区无关，换工作区后点收藏项
    // 也必须放行，否则跨工作区直达形同虚设（运行期新增收藏来自已打开标签，无需运行时授权）
    for fav in &settings.favorite_files {
        if let Some(dir) = Path::new(&fav.path).parent() {
            st.grant_root(dir);
        }
    }
}

/// 主题对应的窗口底色（与 `global.css` 的 `--mk-bg` 同源：亮 #fff / 暗 rgb(19,20,22)）。
///
/// 窗口配置改成 `visible: false`（启动提速 P2）：WebView 出首帧之前那一层由窗口底色占位，
/// 不预设就是系统白底——暗色用户每次启动先挨一下白闪，而主题要等前端 `settings.load()`
/// 的 IPC 往返回来才写进 `documentElement`。`setup` 里本就读过 settings，
/// 顺手按主题把底色钉好再 `show`，不额外等任何一环。
fn theme_background(theme: &str) -> Color {
    match theme {
        "dark" => Color(19, 20, 22, 255),
        _ => Color(255, 255, 255, 255),
    }
}

/// ★ 诊断日志：双击启动时 GUI 程序的 stderr 会被系统直接丢弃，
/// 早期启动失败必须落文件才能看见。exe 同目录优先（便携/解压目录
/// 通常可写），失败回落 %TEMP%\fastmd-boot.log。
pub fn diag_log(line: &str) {
    use std::io::Write as _;
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let entry = format!("[{ts}] {line}\n");
    let try_write = |p: &std::path::Path| -> bool {
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(p)
            .and_then(|mut f| f.write_all(entry.as_bytes()))
            .is_ok()
    };
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if try_write(&dir.join("fastmd-boot.log")) {
                return;
            }
        }
    }
    let _ = try_write(&std::env::temp_dir().join("fastmd-boot.log"));
}

/// 便携版的 WebView2 数据必须在窗口创建前指向便携目录。
/// 低完整性目录中的程序无法写入默认的系统 WebView2 数据目录，
/// 否则浏览器进程会退出而主窗口不出现。仅修改本进程的环境。
#[cfg(target_os = "windows")]
pub fn configure_portable_webview() -> Result<(), String> {
    if let Some(dir) = services::paths_service::active_portable_dir() {
        if !services::paths_service::probe_writable(&dir) {
            return Err(format!("便携数据目录不可写，请检查权限后重试：\n{}\n\nPortable data directory is not writable. Check its permissions and try again.", dir.display()));
        }
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", dir.join("webview2"));
    }
    Ok(())
}

pub fn run() -> tauri::Result<()> {
    // 诊断：panic 也落文件（unwind 下 hook 必然执行；即便未来回到 abort，hook 也先于终止）
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        diag_log(&format!("PANIC: {info}"));
        default_hook(info);
    }));
    diag_log("run: 进入");
    let built = tauri::Builder::default()
        .manage(state::AppState::default())
        // 单实例：应用已运行时再次点击关联文件，不再拉起第二个空窗口，
        // 而是把文件路径转发给主窗口并聚焦。
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            focus_main_window(app);
            dispatch_open_files(app, collect_file_args(&argv));
        }))
        // 拖放 = 用户在操作系统层面的显式意图（ADR-01 授权点之一）：
        // 把拖入文件所在目录 / 拖入目录本身加入运行时白名单。
        // 前端 onDragDropEvent 照常收到事件，两者互不影响。
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                let st = window.app_handle().state::<state::AppState>();
                for p in paths {
                    if p.is_dir() {
                        st.grant_root(p);
                    } else if let Some(dir) = p.parent() {
                        st.grant_root(dir);
                    }
                }
            }
        })
        .setup(|app| {
            // mut：便携态下盘符漂移修复需要就地改写（见下方 remap_paths_on_drive_change）
            let mut settings = match services::settings_service::load(app.handle()) {
                Ok(s) => {
                    diag_log("setup: settings 加载成功");
                    Some(s)
                }
                Err(e) => {
                    diag_log(&format!("setup: settings 加载失败（回落默认）: {e}"));
                    None
                }
            };

            // 底色按主题预设好之后再显示窗口（配置里 visible:false，见 theme_background 注释）
            match app.get_webview_window("main") {
                Some(win) => {
                    let theme = settings
                        .as_ref()
                        .map(|s| s.theme.as_str())
                        .unwrap_or("light");
                    if let Err(e) = win.set_background_color(Some(theme_background(theme))) {
                        eprintln!("[fastmd][warn] 设置窗口底色失败: {e}");
                    }
                    match win.show() {
                        Ok(_) => diag_log("setup: 主窗口已显示"),
                        Err(e) => {
                            eprintln!("[fastmd][warn] 显示主窗口失败: {e}");
                            diag_log(&format!("setup: 显示主窗口失败: {e}"));
                        }
                    }
                }
                // 理论上到不了这里：配置窗口在 setup 之前就已创建
                None => eprintln!("[fastmd][warn] 未找到 main 窗口，跳过显示"),
            }

            // 便携模式（功能清单#26）：EXE 同级 fastmd-data 存在且可写即激活。
            // 该目录不在 tauri.conf.json 的静态 asset scope（$APPCONFIG/**）内，
            // 须运行时补放行（预览临时文档等 asset:// 加载依赖它）；用户文档
            // （收藏/最近）也可能就放在便携目录里，白名单一并预授。
            // 盘符漂移修复也只在此态执行，改动了就立即持久化——必须在下方
            // grant_session_roots 克隆 settings 之前完成，恢复的授权才会用新路径。
            if let Some(exe_dir) = services::paths_service::exe_dir() {
                diag_log(&format!("setup: exe_dir = {}", exe_dir.display()));
                if let Some(portable_dir) = services::paths_service::active_portable_dir() {
                    diag_log(&format!("setup: 便携模式激活 → {}", portable_dir.display()));
                    if let Err(e) = app.asset_protocol_scope().allow_directory(&portable_dir, true) {
                        eprintln!("[fastmd][warn] 便携目录 asset 放行失败: {e}");
                    }
                    app.state::<state::AppState>().grant_root(&portable_dir);
                    if let Some(s) = settings.as_mut() {
                        if services::paths_service::remap_paths_on_drive_change(s, &exe_dir) {
                            if let Err(e) = services::settings_service::save(app.handle(), s) {
                                // 迁移失败不致命：下次启动还有机会重试
                                eprintln!("[fastmd][warn] 盘符漂移迁移持久化失败: {e}");
                                diag_log(&format!("setup: 盘符漂移迁移持久化失败: {e}"));
                            }
                        }
                    }
                } else {
                    diag_log("setup: 便携模式未激活（无 fastmd-data 或不可写）");
                }
            } else {
                diag_log("setup: exe_dir 解析失败");
            }

            // 会话目录授权挪到后台线程（见 grant_session_roots 注释）
            let handle = app.handle().clone();
            let restored = settings.clone();
            match std::thread::Builder::new()
                .name("grant-restore".into())
                .spawn(move || grant_session_roots(&handle, restored.as_ref()))
            {
                Ok(_) => {}
                // 起线程失败（系统资源耗尽）：宁可同步跑完，也不能让最近文件全部失去授权
                Err(e) => {
                    eprintln!("[fastmd][warn] 授权线程启动失败，改同步执行: {e}");
                    grant_session_roots(app.handle(), settings.as_ref());
                }
            }

            // 「打开方式」/ 双击关联文件：解析启动参数里的文件路径。
            // 这一批保持同步：授权必须赶在前端 take_pending_open_args 取件之前落定，
            // 且参数里的文件由资源管理器递交、必然存在，不会踩路径解析超时。
            // 前端挂载后经 take_pending_open_args 取走，不在 setup 里直接 emit——
            // webview 页面此时多半还没注册监听。
            let files = collect_file_args(&std::env::args().collect::<Vec<String>>());
            grant_for_files(app.handle(), &files);
            app.state::<state::AppState>().set_pending_open(files);

            // 预览临时文档（HTML 预览落盘的明文副本）不跨会话留存；目录不存在时只是一次 stat
            commands::preview_cmd::prune_at_startup(app.handle());
            diag_log("setup: 完成");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // 文件
            commands::file_cmd::read_file,
            commands::file_cmd::write_file_atomic,
            commands::file_cmd::save_text_at,
            commands::file_cmd::browse_dirs,
            commands::file_cmd::default_workspace_parent,
            commands::file_cmd::get_file_meta,
            commands::file_cmd::probe_text_file,
            commands::file_cmd::probe_preview_kind,
            commands::file_cmd::list_sibling_files,
            commands::file_cmd::open_in_system,
            commands::file_cmd::open_url,
            commands::file_cmd::open_web_window,
            commands::file_cmd::reveal_in_explorer,
            commands::file_cmd::take_pending_open_args,
            // 工作区
            commands::workspace_cmd::list_workspace_tree,
            commands::workspace_cmd::create_workspace,
            commands::workspace_cmd::create_entry,
            commands::workspace_cmd::rename_entry,
            commands::workspace_cmd::move_entry,
            commands::workspace_cmd::delete_entry,
            // 渲染层错误日志（白屏/半白界面的现场）
            commands::log_cmd::log_renderer_error,
            // 搜索
            commands::search_cmd::search_in_files,
            commands::search_cmd::warm_search_cache,
            // 图片 / asset 授权
            commands::image_cmd::save_pasted_image,
            commands::image_cmd::image_host_request,
            commands::image_cmd::import_installed_image_host,
            commands::image_cmd::allow_asset_dir,
            commands::image_cmd::write_image_bytes,
            commands::image_cmd::image_to_base64,
            // HTML 预览临时文档
            commands::preview_cmd::write_preview_doc,
            commands::preview_cmd::delete_preview_doc,
            // 导出
            commands::export_cmd::export_html,
            commands::export_cmd::export_docx,
            commands::export_cmd::export_pdf,
            commands::export_cmd::export_png,
            commands::export_cmd::export_long_image,
            commands::export_cmd::export_epub,
            // CSS 模板管理 + Edge 探测（功能组4-18 CSS 模板批量导出）
            commands::export_cmd::probe_edge,
            commands::export_cmd::list_css_templates,
            commands::export_cmd::save_css_template,
            commands::export_cmd::delete_css_template,
            // 更新检测
            commands::update_cmd::check_update,
            commands::update_cmd::download_update,
            commands::update_cmd::apply_update,
            // 设置
            commands::settings_cmd::get_settings,
            commands::settings_cmd::set_settings,
            // 便携模式（功能清单#26）：关于页展示 + 数据目录定位
            commands::settings_cmd::get_portable_status,
            commands::settings_cmd::reveal_data_dir,
            // 系统字体（设置-外观「字体」下拉）
            commands::system_fonts::list_system_fonts,
            // 会话快照（标签页 + 未保存草稿，更新重启/崩溃恢复）
            commands::session_cmd::get_session,
            commands::session_cmd::set_session,
            // 版本历史（功能组3-11，坑12）：快照存应用内部目录，路径仅作哈希键
            commands::history_cmd::list_doc_versions,
            commands::history_cmd::get_doc_version,
            commands::history_cmd::save_doc_version,
            commands::history_cmd::delete_doc_version,
            commands::history_cmd::prune_doc_versions,
            // 阅读位置记忆（功能组3-13，坑13）：按文档路径存滚动比例，重开文档时还原。
            // 命令名锁定 AGENTS.md §1.3（get/set_reading_positions，整表读写），
            // upsert/夹紧/200 条 LRU 在前端 useReadingPosition 做，此处随会话档挂 session_cmd
            commands::session_cmd::get_reading_positions,
            commands::session_cmd::set_reading_positions,
            // 闪念（功能清单#22）：整表存应用数据目录，归档进文档走授权白名单
            commands::fleeting_cmd::get_fleeting_notes,
            commands::fleeting_cmd::save_fleeting_notes,
            commands::fleeting_cmd::append_fleeting_to_doc,
        ])
        .build(tauri::generate_context!());
    let app = match built {
        Ok(a) => {
            diag_log("build: 窗口与 WebView2 环境创建成功");
            a
        }
        Err(e) => {
            diag_log(&format!("build: 窗口创建失败: {e}"));
            return Err(e);
        }
    };
    diag_log("run: 进入事件循环");

    app.run(|app, event| {
        // macOS「用…打开」/ 双击关联文件走 Apple Event，文件以 file:// URL 递交。
        // 默认的 Builder::run 用空回调把它丢掉——窗口照开、文件不开，正是这个 bug。
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            focus_main_window(app);
            dispatch_open_files(app, file_urls_to_paths(&urls));
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
    diag_log("run: 事件循环退出");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_urls_become_local_paths() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("demo.py");
        std::fs::write(&file, "print(1)").unwrap();

        let url = tauri::Url::from_file_path(&file).unwrap();
        assert_eq!(
            file_urls_to_paths(&[url]),
            vec![file.to_string_lossy().into_owned()]
        );
    }

    #[test]
    fn non_file_urls_and_missing_paths_are_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let urls = [
            tauri::Url::parse("https://example.com/a.py").unwrap(),
            tauri::Url::from_file_path(dir.path().join("gone.py")).unwrap(),
        ];
        assert!(file_urls_to_paths(&urls).is_empty());
    }
}
