import type { TimelineStripMarker, TimelineStripSegment } from '../../core/components/timeline/timeline.component';
import type {
  CalibrationFrameState,
  CalibrationSource,
  FieldCalibrationFrame,
  LocalFieldCalibration,
} from '../../core/services/rendering/binary-data/local-field-calibration.model';

export interface FieldCalibrationStripVisuals {
  segments: readonly TimelineStripSegment[];
  markers: readonly TimelineStripMarker[];
}

type SegmentKind = TimelineStripSegment['kind'];

const SegmentLabels: Record<SegmentKind, string> = {
  confirmed: 'Calibración confirmada',
  propagated: 'Calibración propagada',
  candidate: 'Propuesta sin confirmar',
  gap: 'Sin calibración fiable',
};

/** Convierte el resultado cuadro a cuadro en una franja honesta de la línea de tiempo. */
export function fieldCalibrationStripVisuals(file: LocalFieldCalibration): FieldCalibrationStripVisuals {
  const frames = [...file.frames]
    .filter(frame => Number.isFinite(frame.timestamp_ms))
    .sort((a, b) => a.timestamp_ms - b.timestamp_ms || a.frame_index - b.frame_index);
  if (!frames.length || file.endMs <= file.startMs) {
    return { segments: [], markers: [] };
  }

  const expectedFrameMs = file.fps > 0 ? 1000 / file.fps : 40;
  const raw: TimelineStripSegment[] = [];
  const markers: TimelineStripMarker[] = [];
  let cursor = file.startMs;
  let previousScene = frames[0].scene_id;

  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    const start = clamp(frame.timestamp_ms, file.startMs, file.endMs);
    if (start > cursor + expectedFrameMs * 1.75) {
      raw.push(segment(cursor, start, 'gap'));
    }

    const nextTime = frames[index + 1]?.timestamp_ms ?? start + expectedFrameMs;
    const contiguousEnd = Math.min(start + expectedFrameMs, nextTime, file.endMs);
    const end = Math.max(start, contiguousEnd);
    const kind = segmentKind(frame.state);
    if (end > start) raw.push(segment(start, end, kind));

    if (index > 0 && frame.scene_id !== previousScene) {
      markers.push({ time: start, kind: 'cut', label: `Corte de escena ${previousScene} → ${frame.scene_id}` });
      previousScene = frame.scene_id;
    }
    if (frame.state === 'confirmed') markers.push(anchorMarker(frame));
    cursor = Math.max(cursor, end);
  }
  if (cursor < file.endMs) raw.push(segment(cursor, file.endMs, 'gap'));

  return { segments: mergeAdjacent(raw), markers };
}

function segmentKind(state: CalibrationFrameState): SegmentKind {
  if (state === 'confirmed') return 'confirmed';
  if (state === 'propagated') return 'propagated';
  if (state === 'candidate') return 'candidate';
  return 'gap';
}

function segment(start: number, end: number, kind: SegmentKind): TimelineStripSegment {
  return { start, end, kind, label: SegmentLabels[kind] };
}

function anchorMarker(frame: FieldCalibrationFrame): TimelineStripMarker {
  const source = sourceLabel(frame.source);
  return {
    time: frame.timestamp_ms,
    kind: frame.source === 'manual' ? 'manual' : frame.source === 'improved' ? 'improved' : 'anchor',
    label: `Ancla ${source}`,
  };
}

function sourceLabel(source: CalibrationSource): string {
  if (source === 'manual') return 'manual';
  if (source === 'improved') return 'mejorada con W18';
  if (source === 'automatic') return 'automática';
  return source;
}

function mergeAdjacent(segments: readonly TimelineStripSegment[]): TimelineStripSegment[] {
  const merged: TimelineStripSegment[] = [];
  for (const current of segments) {
    const previous = merged.at(-1);
    if (previous && previous.kind === current.kind && Math.abs(previous.end - current.start) < 0.5) {
      previous.end = current.end;
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
