import type { DataStorageType } from '../../models/rendering/component-types.model';
import type { VideoComponentType } from '../../models/rendering/video-component-type.model';

// Sistema de coordenadas del lienzo 2D: el alto visible mide 1 unidad y el
// ancho `aspectRatio` unidades; el origen esta arriba a la izquierda y la Y
// crece hacia abajo (como la pantalla). El video ocupa (0,0)..(aspect,1).

/** Para que se dibuja: una anotacion, una animacion encima de todo o el panel de codificacion. */
export enum RenderingType {
  Annotation = 'annotation',
  Animation = 'animation',
  CodingPad = 'coding-pad',
}

/** Tipo de lienzo: decide la camara inicial y si se puede editar. */
export enum RenderingCanvasType {
  Annotation = 'annotation-canvas',
  Showcase = 'showcase-canvas',
  Coding = 'coding-canvas',
  CodingPad = 'coding-pad',
  Capture = 'capture-canvas',
}

/** Prioridad al elegir que objeto recibe un clic (mayor = primero). */
export enum InputOrder {
  Video = -10,
  DrawingLayer = -5,
  Default = 0,
  EditionPoint = 3,
}

/** Lo que cada objeto de three.js lleva en `userData` para ordenar y elegir. */
export interface RendererUserData {
  /** No cuenta para encuadrar la escena (ej. la columna de luz de un foco). */
  excludeFromFit?: boolean;
  rendererId?: string;
  rendererType?: VideoComponentType;
  parentId?: string | null;
  parentType?: VideoComponentType | null;
  renderingType?: RenderingType;
  storageType?: DataStorageType | null;
  is3d?: boolean;
  isSelectable?: boolean;
  /** Aro cerrado: también se elige tocando dentro de este radio, en el espacio de la malla. */
  pickRadius?: number;
  isGroupObject?: boolean;
  /** Ayudas de edicion (puntos de control...): siempre arriba de todo. */
  isEdition?: boolean;
  useChromaKey?: boolean;
  /** Orden del grupo de anotaciones del usuario. */
  groupOrder?: number;
  inputOrder?: InputOrder;
  date?: number;
  /** Orden de dibujo propio (antes de que el motor lo recalcule). */
  originalRenderOrder?: number;
}

/** Datos de una escena del motor (2D o 3D, edicion, externa). */
export interface SceneUserData {
  is3d: boolean;
  isEdition: boolean;
  isExternal: boolean;
  storageType: DataStorageType | null;
  /** Camara propia (ej. la vista en perspectiva del radar); si no, la del motor. */
  camera?: import('three').Camera;
}

export interface Point2 {
  x: number;
  y: number;
}
