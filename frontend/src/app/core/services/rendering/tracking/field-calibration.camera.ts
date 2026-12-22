import * as THREE from 'three';

export interface VideoWorldRect { x: number; y: number; width: number; height: number }

/**
 * Cámara projectiva para objetos expresados en unidades de largo de cancha:
 * x=1 equivale al largo completo; y=ancho/largo llega a la banda opuesta.
 * Compone metros→píxeles, píxeles→rectángulo del video y el zoom 2D actual.
 */
export function fieldCalibrationCamera(
  projection: readonly number[],
  video: { width: number; height: number },
  fieldLengthM: number,
  videoRect: VideoWorldRect,
  canvasCamera: THREE.OrthographicCamera,
): THREE.Camera | null {
  if (projection.length !== 12 || projection.some((value) => !Number.isFinite(value))) return null;
  if (!(video.width > 0) || !(video.height > 0) || !(fieldLengthM > 0)) return null;
  const p = [...projection];
  // El modelo de cancha de Three usa largo=1 y ancho=ancho/largo.
  for (const row of [0, 1, 2]) {
    p[row * 4] *= fieldLengthM;
    p[row * 4 + 1] *= fieldLengthM;
    p[row * 4 + 2] *= fieldLengthM;
  }
  // La altura positiva va siempre hacia el lado de la cámara (sobre el césped).
  // La descomposición de la homografía la deja al revés, porque la Y de la cancha
  // crece hacia abajo: focos, etiquetas y grosores salían por debajo del suelo.
  // Se corrige aquí para que valga también en los videos ya calibrados.
  if (cameraHeight(p) < 0) for (const row of [0, 1, 2]) p[row * 4 + 2] *= -1;
  const depth = p.slice(8, 12);
  const pixelToWorldX = videoRect.width / video.width;
  const pixelToWorldY = videoRect.height / video.height;
  const worldProjective = new THREE.Matrix4().set(
    pixelToWorldX * p[0] + videoRect.x * depth[0], pixelToWorldX * p[1] + videoRect.x * depth[1], pixelToWorldX * p[2] + videoRect.x * depth[2], pixelToWorldX * p[3] + videoRect.x * depth[3],
    pixelToWorldY * p[4] + videoRect.y * depth[0], pixelToWorldY * p[5] + videoRect.y * depth[1], pixelToWorldY * p[6] + videoRect.y * depth[2], pixelToWorldY * p[7] + videoRect.y * depth[3],
    0, 0, 0, 0,
    depth[0], depth[1], depth[2], depth[3],
  );
  const canvasProjection = canvasCamera.projectionMatrix.clone().multiply(canvasCamera.matrixWorldInverse);
  const combined = canvasProjection.multiply(worldProjective);
  const rows = matrixRows(combined);

  // Profundidad perspectiva positiva. Solo afecta oclusión; X/Y conservan
  // exactamente la matriz 3×4 validada.
  const samples = [
    [0, 0, 0, 1], [1, 0, 0, 1], [0, 1, 0, 1], [1, 1, 0, 1],
    [0, 0, 0.1, 1], [1, 1, 0.1, 1],
  ];
  const depths = samples.map((point) => dot4(depth, point)).filter((value) => Number.isFinite(value) && value > 1e-6);
  const minimum = depths.length ? Math.min(...depths) : 0.1;
  const maximum = depths.length ? Math.max(...depths) : 10;
  const near = Math.max(1e-5, minimum * 0.25);
  const far = Math.max(near * 2, maximum * 4);
  const a = (far + near) / (far - near);
  const b = (-2 * far * near) / (far - near);
  const depthRow = depth.map((value, index) => a * value + (index === 3 ? b : 0));

  const camera = new THREE.Camera();
  camera.name = 'camera-3d-field-calibration';
  camera.matrixAutoUpdate = false;
  camera.matrixWorldAutoUpdate = false;
  camera.matrix.identity();
  camera.matrixWorld.identity();
  camera.matrixWorldInverse.identity();
  camera.projectionMatrix.set(
    rows[0][0], rows[0][1], rows[0][2], rows[0][3],
    rows[1][0], rows[1][1], rows[1][2], rows[1][3],
    depthRow[0], depthRow[1], depthRow[2], depthRow[3],
    depth[0], depth[1], depth[2], depth[3],
  );
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  return camera;
}

/** Altura (Z) del centro óptico de una proyección 3×4: el punto que cumple P·C = 0. */
function cameraHeight(p: readonly number[]): number {
  const determinant = (last: number): number => new THREE.Matrix3().set(p[0], p[1], p[last], p[4], p[5], p[4 + last], p[8], p[9], p[8 + last]).determinant();
  return -determinant(3) / determinant(2);
}

function matrixRows(matrix: THREE.Matrix4): [number[], number[], number[], number[]] {
  const e = matrix.elements;
  return [
    [e[0], e[4], e[8], e[12]],
    [e[1], e[5], e[9], e[13]],
    [e[2], e[6], e[10], e[14]],
    [e[3], e[7], e[11], e[15]],
  ];
}

function dot4(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
}
