//! Opening the launcher from its Windows icon, before there is a main window to show.
use tauri::utils::config::WindowConfig;
use tauri::{AppHandle, WebviewWindowBuilder};
use tauri_runtime_wry::wry;
use windows::Win32::Foundation::ERROR_INVALID_WINDOW_HANDLE;

pub(super) fn for_icon_launch(windows: &mut [WindowConfig], plain_launch: bool) -> Option<WindowConfig> {
    if !plain_launch {
        return None;
    }
    let main = windows.iter_mut().find(|w| w.label == "main" && w.create && !w.visible)?;
    // Tauri normally creates this window before setup, where we can't handle a creation error.
    main.create = false;
    Some(main.clone())
}

fn invalid_window_handle(error: &tauri::Error) -> bool {
    let tauri::Error::Runtime(tauri_runtime::Error::CreateWebview(cause)) = error else { return false };
    matches!(cause.downcast_ref::<wry::Error>(),
        Some(wry::Error::WebView2Error(webview2_com::Error::WindowsError(e)))
            if e.code() == ERROR_INVALID_WINDOW_HANDLE.to_hresult())
}

pub(super) fn open(app: &AppHandle, config: &WindowConfig) -> Result<(), Box<dyn std::error::Error>> {
    match WebviewWindowBuilder::from_config(app, config)?.build() {
        Ok(_) => Ok(()),
        Err(first) if invalid_window_handle(&first) => {
            // Some Windows PCs reject the first WebView on a hidden window. Once it is attached,
            // the normal splash and placement code can keep the window hidden until the UI is ready.
            crate::trail::note(format!("Window: hidden main window failed ({first}); creating it visible"));
            let window = WebviewWindowBuilder::from_config(app, config)?.visible(true).build()
                .map_err(|second| format!("Hidden main window: {first}. Visible main window: {second}"))?;
            window.hide()?;
            Ok(())
        }
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_core::HRESULT;

    fn webview_error(code: HRESULT) -> tauri::Error {
        let cause = wry::Error::WebView2Error(webview2_com::Error::WindowsError(windows_core::Error::from_hresult(code)));
        tauri_runtime::Error::CreateWebview(Box::new(cause)).into()
    }

    #[test]
    fn only_the_invalid_handle_webview_error_uses_a_visible_window() {
        assert!(invalid_window_handle(&webview_error(ERROR_INVALID_WINDOW_HANDLE.to_hresult())));
        assert!(!invalid_window_handle(&webview_error(windows::Win32::Foundation::E_ACCESSDENIED)));
        assert!(!invalid_window_handle(&tauri_runtime::Error::CreateWindow.into()));
    }

    #[test]
    fn only_a_plain_launch_takes_over_creation_of_the_hidden_main_window() {
        let mut windows = [WindowConfig { label: "main".into(), visible: false, ..Default::default() }];
        assert!(for_icon_launch(&mut windows, false).is_none());
        assert!(windows[0].create);
        assert!(for_icon_launch(&mut windows, true).is_some());
        assert!(!windows[0].create);
        assert!(!windows[0].visible);
    }
}
