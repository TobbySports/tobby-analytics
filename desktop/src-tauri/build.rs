fn main() {
    // tauri-build embebe su manifest de Windows (comctl32 v6) solo en el .exe
    // de la app, como recurso. El binario de `cargo test` tambien lo necesita:
    // sin el, falla al arrancar con STATUS_ENTRYPOINT_NOT_FOUND. Por eso se le
    // pide a tauri-build que NO lo embeba y se lo pasa el linker a todos los
    // binarios (app y tests) desde windows-app-manifest.xml (copia del de Tauri).
    let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("fallo tauri-build");

    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        let manifest =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed=windows-app-manifest.xml");
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
}
