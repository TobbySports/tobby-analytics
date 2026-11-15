//! Extensiones y rutas fijas del espacio de trabajo. No modificar sin
//! actualizar tambien el lado Angular (frontend/src/app/core/constants/app.constants.ts),
//! ya que ambos deben coincidir para leer/escribir los mismos archivos.

// Extensiones propias de la app (un unico valor, no una lista de opciones).
pub const WORKSPACE_EXTENSION: &str = "tobbyworkspace";
pub const CONTAINER_EXTENSION: &str = "tobbycontainer";
pub const VIDEO_EXTENSION: &str = "mp4";
pub const PRESET_EXTENSION: &str = "tobbypreset";
pub const CODING_EXTENSION: &str = "tobbycoding";
pub const PLAYLIST_EXTENSION: &str = "tobbyplaylist";
pub const CODE_PAD_EXTENSION: &str = "json";

// Nombres de archivo fijos dentro de un espacio de trabajo.
pub const CONTAINER_FILE_NAME: &str = "container.json";
pub const PLAYLIST_FILE_NAME: &str = "playlist_to.json";

// Subcarpetas de un espacio de trabajo.
pub const DATA_PATH: &str = "files";
pub const VIDEO_PATH: &str = "videos";
pub const IMAGE_PATH: &str = "images";
pub const CAPTURES_PATH: &str = "recordings";
pub const XML_PATH: &str = "xmls";

pub const WORKSPACE_PATHS: [&str; 5] =
    [DATA_PATH, VIDEO_PATH, IMAGE_PATH, CAPTURES_PATH, XML_PATH];

// Listas de extensiones validas para cada tipo de archivo importable.
// Fuente de verdad: si Angular necesita las mismas listas para filtrar el
// selector de archivos, se duplican alla (son chicas y estables).
pub const VIDEO_EXTENSIONS: &[&str] = &[
    // Streaming adaptativo (manifiestos de red).
    "m3u8", "mpd", // Web y estandares modernos.
    "mp4", "webm", "ogg", // Contenedores de alta definicion / ecosistema Apple.
    "mkv", "mov", "m4v", // Edicion y grabacion profesional (camaras / TV).
    "mxf", "mts", // Formatos tradicionales y legados.
    "avi", "wmv", "flv", "mpeg", "mpg",
];

pub const IMAGE_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "bmp"];
pub const IMAGE_ANIMATION_EXTENSIONS: &[&str] = &["gif", "apng", "webp"];
pub const CAPTURE_EXTENSIONS: &[&str] = &["mkv"];
pub const XML_EXTENSIONS: &[&str] = &["xml"];
pub const JSON_EXTENSIONS: &[&str] = &["json"];
pub const CSV_EXTENSIONS: &[&str] = &["csv"];
