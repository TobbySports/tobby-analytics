import { describe, expect, it } from 'vitest';
import type { FieldCalibrationFrame, LocalFieldCalibration } from '../../core/services/rendering/binary-data/local-field-calibration.model';
import { fieldCalibrationStripVisuals, fieldCancelLabel } from './field-calibration-strip.utils';

function frame(timestamp_ms: number, state: FieldCalibrationFrame['state'], source: FieldCalibrationFrame['source'], scene_id = 0): FieldCalibrationFrame {
  return {
    frame_index: timestamp_ms / 100,
    timestamp_ms,
    scene_id,
    state,
    source,
    observations: [],
    field_to_video_homography: state === 'confirmed' || state === 'propagated' ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : null,
    camera: null,
    quality: null,
  };
}

function calibration(frames: FieldCalibrationFrame[]): LocalFieldCalibration {
  return {
    version: 2,
    videoPath: 'match.mp4',
    startMs: 0,
    endMs: 700,
    fps: 10,
    videoWidth: 1920,
    videoHeight: 1080,
    fieldLengthM: 105,
    fieldWidthM: 68,
    proposalModel: 'small-v2',
    refinementModel: 'w18',
    seconds: 1,
    confirmedAnchors: 2,
    candidateFrames: 1,
    propagatedFrames: 2,
    gaps: 2,
    frames,
  };
}

describe('franja de calibración del campo', () => {
  it('separa anclas, propagación, propuestas y huecos sin pintar el clip como continuo', () => {
    const result = fieldCalibrationStripVisuals(calibration([
      frame(0, 'confirmed', 'automatic'),
      frame(100, 'propagated', 'propagated'),
      frame(200, 'propagated', 'propagated'),
      frame(300, 'candidate', 'automatic'),
      frame(400, 'rejected', 'empty'),
      frame(500, 'confirmed', 'manual'),
      frame(600, 'empty', 'empty'),
    ]));

    expect(result.segments.map(({ start, end, kind }) => ({ start, end, kind }))).toEqual([
      { start: 0, end: 100, kind: 'confirmed' },
      { start: 100, end: 300, kind: 'propagated' },
      { start: 300, end: 400, kind: 'candidate' },
      { start: 400, end: 500, kind: 'gap' },
      { start: 500, end: 600, kind: 'confirmed' },
      { start: 600, end: 700, kind: 'gap' },
    ]);
    expect(result.markers).toMatchObject([
      { time: 0, kind: 'anchor', label: 'Ancla automática' },
      { time: 500, kind: 'manual', label: 'Ancla manual' },
    ]);
  });

  it('marca cortes de escena y no oculta intervalos ausentes entre cuadros', () => {
    const result = fieldCalibrationStripVisuals(calibration([
      frame(0, 'confirmed', 'improved', 0),
      frame(100, 'propagated', 'propagated', 0),
      frame(500, 'confirmed', 'automatic', 1),
      frame(600, 'propagated', 'propagated', 1),
    ]));

    expect(result.segments).toContainEqual({ start: 200, end: 500, kind: 'gap', label: 'Sin calibración fiable' });
    expect(result.markers).toContainEqual({ time: 500, kind: 'cut', label: 'Corte de escena 0 → 1' });
    expect(result.markers).toContainEqual({ time: 0, kind: 'improved', label: 'Ancla mejorada con W18' });
  });

  it('marca los tramos donde la cancha no coincide con las líneas del video', () => {
    const file = calibration([0, 100, 200, 300, 400, 500, 600].map(time => frame(time, 'propagated', 'propagated')));
    const check = (timestampMs: number, worstLineM: number) => ({ timestampMs, meanM: 0.2, worstLineM });

    const drift = fieldCalibrationStripVisuals({ ...file, alignment: [check(0, 0.3), check(200, 1.1), check(400, 1.3), check(600, 0.4)] });
    expect(drift.segments.map(({ start, end, kind }) => [start, end, kind])).toEqual([
      [0, 200, 'propagated'],
      [200, 600, 'misaligned'],
      [600, 700, 'propagated'],
    ]);

    // Una comprobación mala suelta no alcanza para dudar del tramo.
    const isolated = fieldCalibrationStripVisuals({ ...file, alignment: [check(0, 0.3), check(200, 1.1), check(400, 0.3)] });
    expect(isolated.segments.map(({ kind }) => kind)).toEqual(['propagated']);
  });
});

describe('Calibración en marcha en el menú', () => {
  it('muestra el avance de la medida de la cancha y, después, el porcentaje', () => {
    expect(fieldCancelLabel(null)).toBe('Cancelar calibración (0 %)');
    expect(fieldCancelLabel({ progress: 0, message: 'midiendo la cancha: 32 de 90' })).toBe('Cancelar · midiendo la cancha: 32 de 90');
    expect(fieldCancelLabel({ progress: 0.354, message: 'DirectML GPU 0 · cancha en 125 de 125 cuadros' })).toBe('Cancelar calibración (35 %)');
  });
});
