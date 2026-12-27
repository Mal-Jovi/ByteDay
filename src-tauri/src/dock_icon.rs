use objc2::{AllocAnyThread, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSImage};
use objc2_foundation::NSData;

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Palette {
    Classic,
    Evergreen,
    Lavender,
    Monochrome,
}

impl Palette {
    fn artwork(&self, dark: bool) -> String {
        let (paper, sun, ink) = match (self, dark) {
            (Self::Classic, false) => ("#fbfaf6", "#e4562d", "#252720"),
            (Self::Classic, true) => ("#20211f", "#ff9168", "#f5f0e7"),
            (Self::Evergreen, false) => ("#f8faff", "#198458", "#202020"),
            (Self::Evergreen, true) => ("#191919", "#49ba7e", "#f8faff"),
            (Self::Lavender, false) => ("#faf7fc", "#9365a9", "#302738"),
            (Self::Lavender, true) => ("#2c2532", "#bd91d2", "#f4edf8"),
            (Self::Monochrome, false) => ("#fafafa", "#626262", "#202020"),
            (Self::Monochrome, true) => ("#242424", "#ddd", "#f1f1f1"),
        };
        let crescent = if matches!(self, Self::Monochrome) {
            format!(r#"<circle cx="98" cy="111" r="73" fill="{paper}"/>"#)
        } else {
            String::new()
        };
        format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="-26 -26 308 308">
          <rect x="2" y="2" width="252" height="252" rx="56" fill="{paper}"/>
          <circle cx="128" cy="119" r="78" fill="{sun}"/>{crescent}
          <path d="M31 182L122 115L153 141L185 120L228 156V202H31Z" fill="{paper}"/>
          <path d="M38 185L122 122L198 180 M155 146L185 127L223 158" stroke="{ink}" stroke-width="6" fill="none"/>
        </svg>"#
        )
    }
}

// Synchronous Tauri commands run on the main thread in the macOS webview.
#[tauri::command]
pub fn set_dock_icon(palette: Option<Palette>, dark: bool) -> Result<(), String> {
    let main = MainThreadMarker::new().ok_or("Dock icon requires the main thread")?;
    let app = NSApplication::sharedApplication(main);
    let image = match palette {
        Some(palette) => {
            let data = NSData::with_bytes(palette.artwork(dark).as_bytes());
            Some(NSImage::initWithData(NSImage::alloc(), &data).ok_or("Cannot load Dock artwork")?)
        }
        None => None,
    };
    // The AppKit property is null_resettable: nil restores the bundled icon.
    unsafe { app.setApplicationIconImage(image.as_deref()) };
    Ok(())
}
