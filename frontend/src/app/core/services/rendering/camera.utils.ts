import type { Point2 } from './rendering.model';

/** Estado de la camara 2D (en unidades del lienzo). */
export interface Camera2dState {
  /** Centro que mira la camara. */
  center: Point2;
  /** Zoom del usuario (1 = todo el video a la vista). */
  zoom: number;
  /**
   * Zoom por tamano del lienzo: con "escala fija" al agrandar la ventana se
   * ve mas area en vez de agrandar el dibujo.
   */
  canvasZoom: number;
  /** Tamano del lienzo cuando se fijo la escala. */
  startCanvasSize: { width: number; height: number };
  startAspectRatio: number;
  /** Desplazamiento guardado al fijar la escala (para no mover lo dibujado). */
  startCanvasCenter: Point2 | null;
}

/** Rectángulo en unidades del lienzo (esquina de arriba a la izquierda y tamaño). */
export interface CameraBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Cuánto correr el centro de la cámara para que lo visible no salga de
 * `bounds` (ej. el video con zoom). Si lo visible es más grande que los
 * límites en un eje, se centra en ellos.
 */
export function clampToBounds(frustum: Camera2dFrustum, bounds: CameraBounds): Point2 {
  const zoom = frustum.zoom || 1;
  const axis = (a: number, b: number, start: number, size: number) => {
    const center = (a + b) / 2;
    const half = Math.abs(b - a) / 2 / zoom;
    if (half * 2 >= size - 1e-9) return start + size / 2 - center;
    return Math.min(Math.max(center, start + half), start + size - half) - center;
  };
  return { x: axis(frustum.left, frustum.right, bounds.x, bounds.width), y: axis(frustum.top, frustum.bottom, bounds.y, bounds.height) };
}

export interface Camera2dFrustum {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Zoom que se aplica a la camara (usuario x lienzo). */
  zoom: number;
}

export const MinCameraZoom = 0.025;
/** Metrica llega hasta 1000 %; conservar el mismo techo evita perder detalle al inspeccionar vídeo. */
export const MaxCameraZoom = 10.0;
export const CameraZoomStep = 0.125;

/** De pixeles de pantalla a unidades del lienzo. */
export function screenToWorld(screen: Point2, cameraPosition: Point2, cameraSize: Point2, zoom: number): Point2 {
  return {
    x: (screen.x - cameraSize.x * 0.5) / zoom + cameraPosition.x,
    y: (screen.y - cameraSize.y * 0.5) / zoom + cameraPosition.y,
  };
}

/** Zoom por tamano del lienzo (con escala fija es 1). */
export function computeCanvasZoom(lockScale: boolean, startCanvasHeight: number, height: number): number {
  if (lockScale || height <= 0) {
    return 1.0;
  }
  return startCanvasHeight / height;
}

/**
 * Bordes de la camara ortografica 2D (Y hacia abajo: `top < bottom`).
 *   - Sin escala fija el dibujo se estira con el lienzo: siempre se ve 1 de alto.
 *   - Con escala fija, agrandar el lienzo muestra mas area alrededor.
 * Devuelve tambien el `startCanvasCenter` calculado la primera vez.
 */
export function computeCamera2dFrustum(state: Camera2dState, lockScale: boolean, width: number, height: number): { frustum: Camera2dFrustum; startCanvasCenter: Point2 | null } {
  const zoom = state.zoom * state.canvasZoom;
  const aspectRatio = height > 0 ? width / height : 1;
  if (!lockScale) {
    return {
      frustum: {
        left: -0.5 * aspectRatio + state.center.x,
        right: 0.5 * aspectRatio + state.center.x,
        top: -0.5 + state.center.y,
        bottom: 0.5 + state.center.y,
        zoom,
      },
      startCanvasCenter: state.startCanvasCenter,
    };
  }
  const start = state.startCanvasSize;
  const startWidth = start.width || width || 1;
  const startHeight = start.height || height || 1;
  const hOffset = (width - startWidth) / startWidth / zoom;
  const vOffset = (height - startHeight) / startHeight / zoom;
  const startCanvasCenter = state.startCanvasCenter ?? { x: hOffset * 0.5, y: vOffset * 0.5 };
  const hSizeDiff = width / startWidth;
  const vSizeDiff = height / startHeight;
  const left = (-hSizeDiff + hOffset) * state.startAspectRatio;
  const right = (hSizeDiff + hOffset) * aspectRatio;
  const top = vSizeDiff - vOffset;
  const bottom = -vSizeDiff - vOffset;
  const frustumLeft = 0.5 * left + startCanvasCenter.x + state.center.x;
  return {
    frustum: {
      left: frustumLeft,
      right: right + frustumLeft,
      top: -0.5 * top - startCanvasCenter.y + state.center.y,
      bottom: -0.5 * bottom - startCanvasCenter.y + state.center.y,
      zoom,
    },
    startCanvasCenter,
  };
}

/**
 * Cambia el zoom manteniendo fijo el punto de pantalla `screen` (como el zoom
 * con la rueda en un mapa). Devuelve el nuevo centro.
 */
export function zoomAroundPoint(center: Point2, cameraSize: Point2, previousZoom: number, nextZoom: number, screen: Point2 | null): Point2 {
  if (!screen) {
    return { ...center };
  }
  const before = screenToWorld(screen, center, cameraSize, previousZoom);
  const after = screenToWorld(screen, center, cameraSize, nextZoom);
  return { x: center.x + before.x - after.x, y: center.y + before.y - after.y };
}

export function nextZoomIn(zoom: number): number {
  return Math.min(zoom * (1.0 + CameraZoomStep), MaxCameraZoom);
}

export function nextZoomOut(zoom: number): number {
  return Math.max(zoom * (1.0 - CameraZoomStep), MinCameraZoom);
}

/**
 * Zoom y centro para que una caja (unidades del lienzo) entre con un 5% de
 * margen. Con `limitToGround` se centra abajo: las visualizaciones suelen
 * salir del suelo. `null` si la caja esta vacia.
 */
export function fitBoxZoom(box: { minX: number; minY: number; maxX: number; maxY: number }, aspectRatio: number, limitToGround = false): { center: Point2; zoom: number } | null {
  if (![box.minX, box.minY, box.maxX, box.maxY].every(Number.isFinite)) {
    return null;
  }
  const center = { x: (box.minX + box.maxX) * 0.5, y: (box.minY + box.maxY) * 0.5 };
  const xDiff = (box.maxX - box.minX) / aspectRatio;
  const yDiff = box.maxY - box.minY;
  let denominator = Math.max(xDiff, yDiff);
  if (limitToGround && yDiff > 1.0) {
    if (yDiff > xDiff) {
      denominator = 0.25;
    }
    center.y = box.maxY - 0.5 * Math.min(1.0, denominator);
  }
  if (denominator <= 0) {
    return null;
  }
  const margin = 0.05;
  return { center, zoom: (1.0 - margin) / denominator };
}

/**
 * Donde va un video en el lienzo (0..aspect x 0..1): entra entero, con su
 * proporcion y centrado (bandas negras parejas a los costados o arriba y
 * abajo). Centro y escala del plano unitario.
 */
export function fitMediaInCanvas(canvasAspectRatio: number, mediaAspectRatio: number): { x: number; y: number; scaleX: number; scaleY: number } {
  const center = { x: 0.5 * canvasAspectRatio, y: 0.5 };
  if (canvasAspectRatio >= mediaAspectRatio) {
    return { ...center, scaleX: mediaAspectRatio, scaleY: 1.0 };
  }
  return { ...center, scaleX: canvasAspectRatio, scaleY: canvasAspectRatio / mediaAspectRatio };
}
