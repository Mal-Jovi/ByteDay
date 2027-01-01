use std::{env, fs, path::Path};

fn main() {
    if env::var_os("CARGO_FEATURE_WEB_COMPANION").is_some() {
        companion_assets();
    }
    tauri_build::build()
}

// Only embed explicit Vite dependencies. Never enumerate or embed
// adjacent files (in particular the desktop dist, source maps or a dev server).
fn companion_assets() {
    println!("cargo:rustc-check-cfg=cfg(companion_bundle)");
    println!("cargo:rerun-if-changed=../companion/dist");
    let root = Path::new("../companion/dist");
    if !root.join("index.html").is_file() {
        return; // Clean cargo tests use the source fixture instead.
    }
    let html = fs::read_to_string(root.join("index.html")).unwrap();
    for (attr, ext, key) in [("href", ".css", "CSS"), ("src", ".js", "JS")] {
        let asset = html
            .split_once(&format!("{attr}=\"/assets/"))
            .and_then(|(_, rest)| rest.split_once('"'))
            .map(|(file, _)| file)
            .filter(|file| {
                file.starts_with("index-")
                    && file.ends_with(ext)
                    && file
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
            })
            .expect("Rebuild the companion with npm run build:companion");
        println!("cargo:rustc-env=COMPANION_{key}={asset}");
    }
    let worker = fs::read_dir(root.join("assets"))
        .unwrap()
        .flatten()
        .filter_map(|f| f.file_name().into_string().ok())
        .find(|s| {
            s.starts_with("heic-")
                && s.ends_with(".js")
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
        })
        .expect("Rebuild companion HEIC worker");
    println!("cargo:rustc-env=COMPANION_HEIC={worker}");
    println!("cargo:rustc-cfg=companion_bundle");
}
