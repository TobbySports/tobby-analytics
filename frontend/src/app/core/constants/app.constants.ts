// Extensiones aceptadas al importar archivos (filtro del selector de archivos).
// Fuente de verdad: crates/shared-types/src/constants/workspace.rs. Si cambia alla, cambia aca.
export const VIDEO_EXTENSIONS = [
  // Streaming adaptativo (manifiestos de red)
  'm3u8',
  'mpd',
  // Web y estándares modernos
  'mp4',
  'webm',
  'ogg',
  // Contenedores de alta definición y ecosistema Apple
  'mkv',
  'mov',
  'm4v',
  // Edición y grabación profesional (cámaras / TV)
  'mxf',
  'mts',
  // Formatos tradicionales y legados
  'avi',
  'wmv',
  'flv',
  'mpeg',
  'mpg',
] as const;

export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'bmp'] as const;
export const IMAGE_ANIMATION_EXTENSIONS = ['gif', 'apng', 'webp'] as const;
export const CAPTURE_EXTENSIONS = ['mkv'] as const;
export const XML_EXTENSIONS = ['xml'] as const;
export const JSON_EXTENSIONS = ['json'] as const;
export const CSV_EXTENSIONS = ['csv'] as const;

// -- Workspace, carpetas y fuentes (inspirado en Metrica) ---------------------
// Misma extension que crates/core-db/src/workspace.rs.
export const WorkspaceExtension = 'tobbyworkspace';
// Contenedor de Tobby: secuencias con sus vídeos para llevarlas a otro proyecto o equipo.
export const ContainerExtension = 'tobbycontainer';
// Workspace paths.
export const DatasPath = 'files';
export const VideosPath = 'videos';
export const ImagesPath = 'images';
export const CapturesPath = 'recordings';
export const XmlsPath = 'xmls';
export const WorkspacePaths = [DatasPath, VideosPath, ImagesPath, CapturesPath, XmlsPath];
export const VideoExtensions = VIDEO_EXTENSIONS;
export const ImageStaticExtensions = IMAGE_EXTENSIONS;
export const ImageAnimatedExtensions = IMAGE_ANIMATION_EXTENSIONS;
export const CaptureExtension = 'mkv';
export const JsonExtension = 'json';
export const XmlExtension = 'xml';
export const CsvExtension = 'csv';
export const DefaultFontId = 'default';
export const DefaultFontFamilyName = 'Inter';
export const DefaultFontTypeFaceId = 'regular';
export const DefaultFontTypeFaceName = 'Regular';
export const DefaultFontPath = './assets/fonts/Inter.ttf';
export const FontExtensions = ['.ttf', '.otf', '.woff'];
