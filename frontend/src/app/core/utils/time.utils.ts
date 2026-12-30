import { TimeCode } from '../classes/time-code.class';

/** Microsegundos por segundo (AV_TIME_BASE de FFmpeg), unidad de los PTS. */
export const AV_TIME_BASE = 1_000_000;

// Un solo TimeCode reutilizado (se llama muy seguido).
const timeCode = new TimeCode({ timeCode: new Date(0), frameRate: 25.0 });

/** Frame -> milisegundos (truncados) a esos fps. */
export function framesToMilliseconds(frames: number, fps: number): number {
  timeCode.setFrameRate(fps);
  timeCode.setTimeCode(frames);
  return timeCode.timeCount;
}

/** Milisegundos -> frame mas cercano a esos fps. */
export function millisecondsToFrames(ms: number, fps: number): number {
  timeCode.setFrameRate(fps);
  timeCode.setTimeCode(new Date(ms));
  return timeCode.frameCount;
}

export function ptsToFrames(pts: number, fps: number): number {
  return millisecondsToFrames(pts / (AV_TIME_BASE * 0.001), fps);
}

export function framesToPts(frames: number, fps: number): number {
  return framesToMilliseconds(frames, fps) * AV_TIME_BASE * 0.001;
}

export function getRoundedFrame(frames: number, fps: number): number {
  timeCode.setFrameRate(fps);
  timeCode.setTimeCode(frames);
  return timeCode.frameCount;
}

/** Redondea un tiempo al inicio de su frame. */
export function getRoundedTime(ms: number, fps: number): number {
  timeCode.setFrameRate(fps);
  timeCode.setTimeCode(new Date(ms));
  return timeCode.timeCount;
}

/** 3725000 ms -> '01:02:05' (con el separador dado). */
export function formatHmsTime(milliseconds: number, separator: string): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((v) => String(v).padStart(2, '0')).join(separator);
}

/** Tiempo de una secuencia: minutos:segundos, con precisión opcional truncada. */
export function formatSequenceTime(milliseconds: number, decimals = 0): string {
  const precision = Math.max(0, Math.min(3, Math.trunc(decimals)));
  const units = 10 ** precision;
  const ticks = Math.floor(Math.max(0, milliseconds) * units / 1000);
  const seconds = Math.floor(ticks / units);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const prefix = hours ? `${hours}:${String(minutes % 60).padStart(2, '0')}` : String(minutes);
  const fraction = precision ? `,${String(ticks % units).padStart(precision, '0')}` : '';
  return `${prefix}:${String(seconds % 60).padStart(2, '0')}${fraction}`;
}

/** Duración para leer de un vistazo: «8,4 s» o, desde un minuto, «1:05». */
export function formatShortDuration(milliseconds: number): string {
  if (milliseconds >= 59_950) return formatSequenceTime(milliseconds);
  return `${(Math.max(0, milliseconds) / 1000).toFixed(1).replace('.', ',')} s`;
}
