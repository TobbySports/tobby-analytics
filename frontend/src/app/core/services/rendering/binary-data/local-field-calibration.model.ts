/** Contrato persistido por el motor de calibración de Rust. */

export type CalibrationSource = 'empty' | 'propagated' | 'automatic' | 'improved' | 'manual';
export type CalibrationFrameState = 'empty' | 'candidate' | 'confirmed' | 'propagated' | 'rejected';
export type FieldCalibrationJobStatus = 'running' | 'finished' | 'canceled' | 'error';

/** Contrato `tobby-football-landmarks-v2-40`. Los primeros 32 nombres siguen
 * siendo exactamente los canales de los pesos legacy. */
export type FootballLandmark =
  | 'top-left-corner' | 'left-penalty-area-goal-line-top'
  | 'left-goal-area-goal-line-top' | 'left-goal-area-goal-line-bottom'
  | 'left-penalty-area-goal-line-bottom' | 'bottom-left-corner'
  | 'left-goal-area-front-top' | 'left-goal-area-front-bottom'
  | 'left-penalty-spot' | 'left-penalty-area-front-top'
  | 'left-penalty-arc-top' | 'left-penalty-arc-bottom'
  | 'left-penalty-area-front-bottom' | 'center-circle-left'
  | 'halfway-top' | 'center-circle-top' | 'center-circle-bottom'
  | 'halfway-bottom' | 'center-circle-right'
  | 'right-penalty-area-front-top' | 'right-penalty-arc-top'
  | 'right-penalty-arc-bottom' | 'right-penalty-area-front-bottom'
  | 'right-penalty-spot' | 'right-goal-area-front-top'
  | 'right-goal-area-front-bottom' | 'top-right-corner'
  | 'right-penalty-area-goal-line-top' | 'right-goal-area-goal-line-top'
  | 'right-goal-area-goal-line-bottom' | 'right-penalty-area-goal-line-bottom'
  | 'bottom-right-corner'
  | 'left-penalty-area-top-extension' | 'center-circle-left-top-extension'
  | 'center-circle-right-top-extension' | 'right-penalty-area-top-extension'
  | 'left-penalty-area-bottom-extension' | 'center-circle-left-bottom-extension'
  | 'center-circle-right-bottom-extension' | 'right-penalty-area-bottom-extension';

export const FootballLandmarks: readonly { id: FootballLandmark; label: string }[] = [
  ['top-left-corner', 'Esquina superior izquierda'],
  ['left-penalty-area-goal-line-top', 'Área izquierda, fondo superior'],
  ['left-goal-area-goal-line-top', 'Área chica izquierda, fondo superior'],
  ['left-goal-area-goal-line-bottom', 'Área chica izquierda, fondo inferior'],
  ['left-penalty-area-goal-line-bottom', 'Área izquierda, fondo inferior'],
  ['bottom-left-corner', 'Esquina inferior izquierda'],
  ['left-goal-area-front-top', 'Área chica izquierda, frente superior'],
  ['left-goal-area-front-bottom', 'Área chica izquierda, frente inferior'],
  ['left-penalty-spot', 'Punto penal izquierdo'],
  ['left-penalty-area-front-top', 'Área izquierda, frente superior'],
  ['left-penalty-arc-top', 'Arco penal izquierdo superior'],
  ['left-penalty-arc-bottom', 'Arco penal izquierdo inferior'],
  ['left-penalty-area-front-bottom', 'Área izquierda, frente inferior'],
  ['center-circle-left', 'Círculo central izquierdo'],
  ['halfway-top', 'Mitad de cancha superior'],
  ['center-circle-top', 'Círculo central superior'],
  ['center-circle-bottom', 'Círculo central inferior'],
  ['halfway-bottom', 'Mitad de cancha inferior'],
  ['center-circle-right', 'Círculo central derecho'],
  ['right-penalty-area-front-top', 'Área derecha, frente superior'],
  ['right-penalty-arc-top', 'Arco penal derecho superior'],
  ['right-penalty-arc-bottom', 'Arco penal derecho inferior'],
  ['right-penalty-area-front-bottom', 'Área derecha, frente inferior'],
  ['right-penalty-spot', 'Punto penal derecho'],
  ['right-goal-area-front-top', 'Área chica derecha, frente superior'],
  ['right-goal-area-front-bottom', 'Área chica derecha, frente inferior'],
  ['top-right-corner', 'Esquina superior derecha'],
  ['right-penalty-area-goal-line-top', 'Área derecha, fondo superior'],
  ['right-goal-area-goal-line-top', 'Área chica derecha, fondo superior'],
  ['right-goal-area-goal-line-bottom', 'Área chica derecha, fondo inferior'],
  ['right-penalty-area-goal-line-bottom', 'Área derecha, fondo inferior'],
  ['bottom-right-corner', 'Esquina inferior derecha'],
  ['left-penalty-area-top-extension', 'Prolongación área izquierda, banda superior'],
  ['center-circle-left-top-extension', 'Prolongación círculo izquierdo, banda superior'],
  ['center-circle-right-top-extension', 'Prolongación círculo derecho, banda superior'],
  ['right-penalty-area-top-extension', 'Prolongación área derecha, banda superior'],
  ['left-penalty-area-bottom-extension', 'Prolongación área izquierda, banda inferior'],
  ['center-circle-left-bottom-extension', 'Prolongación círculo izquierdo, banda inferior'],
  ['center-circle-right-bottom-extension', 'Prolongación círculo derecho, banda inferior'],
  ['right-penalty-area-bottom-extension', 'Prolongación área derecha, banda inferior'],
].map(([id, label]) => ({ id: id as FootballLandmark, label }));

export interface FootballLandmarkPlanPoint { id: FootballLandmark; x: number; y: number }

export function footballLandmarkPlan(length = 105, width = 68): readonly FootballLandmarkPlanPoint[] {
  const center = width / 2;
  const penaltyTop = center - 40.32 / 2;
  const penaltyBottom = center + 40.32 / 2;
  const goalTop = center - 18.32 / 2;
  const goalBottom = center + 18.32 / 2;
  const arc = Math.sqrt(9.15 ** 2 - (16.5 - 11) ** 2);
  const coordinates: readonly [number, number][] = [
    [0, 0], [0, penaltyTop], [0, goalTop], [0, goalBottom], [0, penaltyBottom], [0, width],
    [5.5, goalTop], [5.5, goalBottom], [11, center], [16.5, penaltyTop], [16.5, center - arc],
    [16.5, center + arc], [16.5, penaltyBottom], [length / 2 - 9.15, center], [length / 2, 0],
    [length / 2, center - 9.15], [length / 2, center + 9.15], [length / 2, width],
    [length / 2 + 9.15, center], [length - 16.5, penaltyTop], [length - 16.5, center - arc],
    [length - 16.5, center + arc], [length - 16.5, penaltyBottom], [length - 11, center],
    [length - 5.5, goalTop], [length - 5.5, goalBottom], [length, 0], [length, penaltyTop],
    [length, goalTop], [length, goalBottom], [length, penaltyBottom], [length, width],
    [16.5, 0], [length / 2 - 9.15, 0], [length / 2 + 9.15, 0], [length - 16.5, 0],
    [16.5, width], [length / 2 - 9.15, width], [length / 2 + 9.15, width],
    [length - 16.5, width],
  ];
  return FootballLandmarks.map((landmark, index) => ({ id: landmark.id, x: coordinates[index][0], y: coordinates[index][1] }));
}

/** Identidad que ocupa el punto opuesto tras girar la cancha 180°. No usa el
 * índice: el contrato v2 mantiene 1..32 estables y agrega 33..40 al final. */
export function oppositeFootballLandmark(id: FootballLandmark, length = 105, width = 68): FootballLandmark {
  const plan = footballLandmarkPlan(length, width);
  const point = plan.find((candidate) => candidate.id === id);
  if (!point) return id;
  let opposite = point;
  let best = Number.POSITIVE_INFINITY;
  for (const candidate of plan) {
    const distance = (candidate.x - (length - point.x)) ** 2 + (candidate.y - (width - point.y)) ** 2;
    if (distance < best) { best = distance; opposite = candidate; }
  }
  return opposite.id;
}
export interface LandmarkObservation {
  landmark: FootballLandmark;
  position_px: [number, number];
  confidence: number;
  source: CalibrationSource;
}

export interface CalibrationFrameQuality {
  candidate_count: number;
  inlier_count: number;
  inlier_ratio: number;
  median_reprojection_px: number;
  p95_reprojection_px: number;
  spatial_coverage: number;
  condition_number: number;
  orientation_valid: boolean;
  physically_valid: boolean;
}

export interface CameraCalibration {
  translation: [number, number, number];
  rotation_rodrigues: [number, number, number];
  focal: [number, number];
  principal_point: [number, number];
  distortion: [number, number, number, number, number];
  projection_matrix?: [number, number, number, number, number, number, number, number, number, number, number, number] | null;
  confidence: number;
}

export interface FieldCalibrationFrame {
  frame_index: number;
  timestamp_ms: number;
  scene_id: number;
  state: CalibrationFrameState;
  source: CalibrationSource;
  observations: LandmarkObservation[];
  field_to_video_homography: [number, number, number, number, number, number, number, number, number] | null;
  camera: CameraCalibration | null;
  quality: CalibrationFrameQuality | null;
}

/** Separación entre la cancha calibrada y las líneas blancas que se ven en el video. */
export interface CalibrationAlignmentCheck {
  timestampMs: number;
  /** Media de las líneas a la vista (m). */
  meanM: number;
  /** La línea que peor encaja (m). */
  worstLineM: number;
}

/** Versión de las calibraciones que se hacen hoy. Las anteriores se siguen usando, pero no llevan la cámara ni la lente del plano y se apartan de la pintura. */
export const FieldCalibrationVersion = 4;

export interface LocalFieldCalibration {
  version: number;
  videoPath: string;
  startMs: number;
  endMs: number;
  fps: number;
  videoWidth: number;
  videoHeight: number;
  videoBytes?: number;
  videoModifiedMs?: number;
  fieldLengthM: number;
  fieldWidthM: number;
  /** Largo y ancho que se pidieron, si el clip mostró que la cancha mide otra cosa. */
  requestedSize?: [number, number];
  proposalModel: string;
  refinementModel: string;
  device?: string;
  resumedFrames?: number;
  seconds: number;
  confirmedAnchors: number;
  candidateFrames: number;
  propagatedFrames: number;
  gaps: number;
  /** Falta en las calibraciones anteriores al 2026-12-22. */
  alignment?: CalibrationAlignmentCheck[];
  /** Curvatura de la lente (ver `Lens`); si no es 0, las matrices llevan a la imagen de una cámara perfecta. */
  lensCurvature?: number;
  /** Planos seguidos por la pintura de la cancha, en orden y sin superponerse. Faltan antes de la versión 4. */
  shots?: CalibrationShot[];
  /** Cuadros por segundo del video, como fracción: cada medición es de un cuadro exacto. Si falta, solo se sabe su hora. */
  sourceRate?: [number, number];
  /** Qué trae cada cuadro del video desde el primero medido (ver `VideoImages`). Falta si todos son imágenes nuevas. */
  images?: string;
  frames: FieldCalibrationFrame[];
}

/** Cámara de un plano: no se mueve de sitio, solo gira y hace zoom. Sus cuadros se leen con su lente y su césped. */
export interface CalibrationShot {
  firstFrame: number;
  lastFrame: number;
  /** Posición de la cámara (m): a lo largo, a lo ancho y hacia abajo. */
  center: [number, number, number];
  /** Términos de la lente en r² y r⁴ (ver `Lens`). */
  curvature: [number, number];
  /** Centro óptico respecto al del video, en medios anchos. Ya va dentro de las matrices. */
  principal: [number, number];
  /** Cuánto bajan las líneas de meta y las bandas respecto al centro de la cancha (m). */
  crown: [number, number];
}

export interface FieldCalibrationRequest {
  id: string;
  videoPath: string;
  startMs: number;
  endMs: number;
  fps?: number;
  detectionIntervalMs?: number;
  fieldLengthM: number;
  fieldWidthM: number;
  outputPath: string;
  force?: boolean;
  /** Archivo con las medidas de la cancha de este video. Si falta, antes de calibrar se recorre el partido para medirla. */
  pitchSizePath?: string;
  /** Medirla otra vez aunque ya se sepan. */
  remeasure?: boolean;
}

export interface FieldCalibrationEvent {
  id: string;
  status: FieldCalibrationJobStatus;
  progress: number;
  message: string | null;
  outputPath: string;
}

export interface FieldCalibrationJob {
  status: FieldCalibrationJobStatus;
  progress: number;
  message: string | null;
}

export interface ManualLandmarkInput {
  landmark: FootballLandmark;
  x: number;
  y: number;
}

export interface ManualCalibrationRequest {
  outputPath: string;
  frameIndex: number;
  timestampMs: number;
  sceneId: number;
  points: ManualLandmarkInput[];
}

export interface ImproveCalibrationRequest {
  outputPath: string;
  videoPath: string;
  frameIndex: number;
  timestampMs: number;
  sceneId: number;
}

export function isUsableCalibrationFrame(frame: FieldCalibrationFrame): boolean {
  return !!frame.field_to_video_homography
    && (frame.state === 'confirmed' || frame.state === 'propagated');
}
