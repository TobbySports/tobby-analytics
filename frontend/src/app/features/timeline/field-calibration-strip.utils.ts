import type { TimelineStripMarker, TimelineStripSegment } from '../../core/components/timeline/timeline.component';
import type {
  CalibrationAlignmentCheck,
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
  misaligned: 'Cancha desalineada: no coincide con las líneas del video',
  candidate: 'Propuesta sin confirmar',
  gap: 'Sin calibración fiable',
};

/** Desde aquí la cancha se ve corrida y las medidas dejan de ser fiables (m). */
const MisalignedMeanM = 0.5;
const MisalignedLineM = 0.9;

/** La calibración en marcha, para el menú (el detalle va en la ayuda de su banda). Mientras mide la cancha aún no hay porcentaje. */
export function fieldCancelLabel(job: { progress: number; message?: string | null } | null): string {
  const percent = ((job?.progress ?? 0) * 100).toFixed(0);
  if (percent === '0' && job?.message) return `Cancelar · ${job.message}`;
  return `Cancelar calibración (${percent} %)`;
}

/** Convierte el resultado cuadro a cuadro en una franja honesta de la línea de tiempo. */
export function fieldCalibrationStripVisuals(file: LocalFieldCalibration): FieldCalibrationStripVisuals {
  const frames = [...file.frames]
    .filter(frame => Number.isFinite(frame.timestamp_ms))
    .sort((a, b) => a.timestamp_ms - b.timestamp_ms || a.frame_index - b.frame_index);
  if (!frames.length || file.endMs <= file.startMs) {
    return { segments: [], markers: [] };
  }

  const misaligned = misalignedRanges(file.alignment ?? []);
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
    const measured = segmentKind(frame.state);
    const usable = measured === 'confirmed' || measured === 'propagated';
    const kind = usable && misaligned.some(range => start >= range.start && start < range.end) ? 'misaligned' : measured;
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

/**
 * Tramos donde la cancha no coincide con las líneas del video. Cada comprobación vale hasta
 * la siguiente; una sola mala entre buenas puede ser un jugador o un letrero, y no se marca.
 */
export function misalignedRanges(checks: readonly CalibrationAlignmentCheck[]): { start: number; end: number }[] {
  const sorted = [...checks].sort((a, b) => a.timestampMs - b.timestampMs);
  const ranges: { start: number; end: number }[] = [];
  let first = 0;
  while (first < sorted.length) {
    if (!isMisaligned(sorted[first])) {
      first += 1;
      continue;
    }
    let last = first;
    while (last + 1 < sorted.length && isMisaligned(sorted[last + 1]) && sorted[last + 1].timestampMs - sorted[last].timestampMs <= MaximumCheckGapMs) last += 1;
    if (last > first) {
      const end = sorted[last].timestampMs;
      ranges.push({ start: sorted[first].timestampMs, end: Math.min(sorted[last + 1]?.timestampMs ?? Infinity, end + MaximumCheckGapMs) });
    }
    first = last + 1;
  }
  return ranges;
}

const MaximumCheckGapMs = 1000;

function isMisaligned(check: CalibrationAlignmentCheck): boolean {
  return check.meanM > MisalignedMeanM || check.worstLineM > MisalignedLineM;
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
