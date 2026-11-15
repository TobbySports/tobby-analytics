// De donde sale el dato que dibuja un componente de video: guardado en la
// base, en vivo (capturando), o una pista/hint.
export type DataStorageType = 'db' | 'live' | 'hint';

export type GroupComponentType = 'group';
export type PauseComponentType = 'pause';

export type RenderingType = 'annotation' | 'animation' | 'coding-pad';

// Todos los tipos de elemento que se pueden dibujar sobre el video.
export type VideoComponentType =
  | 'group'
  | 'video'
  | 'slide'
  | 'tactical-board'
  | 'canvas'
  | 'shape-planar'
  | 'shape-3d'
  | 'ring'
  | 'halo'
  | 'radar'
  | 'line'
  | 'freehand'
  | 'future-trail'
  | 'trace'
  | 'magnifier'
  | 'text'
  | 'circle'
  | 'polygon'
  | 'dragger'
  | 'team-size'
  | 'offside'
  | 'chroma-key'
  | 'field-radar'
  | 'surface'
  | 'color-picker'
  | 'track-box'
  | 'track-position'
  | 'track-add'
  | 'clip-description'
  | 'sprite'
  | 'field-3d'
  | 'field-homography'
  | 'coding-pad-element'
  | 'coding-pad-link';
