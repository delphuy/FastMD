#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // 必须早于 Tauri / WebView2 初始化，也早于应用创建工作线程。
    #[cfg(target_os = "windows")]
    if let Err(message) = fastmd_lib::configure_portable_webview() {
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(window: isize, text: *const u16, caption: *const u16, kind: u32) -> i32;
        }
        let text: Vec<u16> = message.encode_utf16().chain(Some(0)).collect();
        let title: Vec<u16> = "FastMD".encode_utf16().chain(Some(0)).collect();
        unsafe {
            MessageBoxW(0, text.as_ptr(), title.as_ptr(), 0x10);
        }
        std::process::exit(1);
    }

    // 入口不再 expect：启动失败打日志并以非零码退出，而非 panic + abort
    if let Err(e) = fastmd_lib::run() {
        eprintln!("[fastmd] 应用启动失败: {e}");
        fastmd_lib::diag_log(&format!("main: run 返回错误 → 非零退出: {e}"));
        std::process::exit(1);
    }
}
