import { invoke } from '@tauri-apps/api/core';
import { joinPath } from '../libs/path';

/** Lo que Tobby analizó de un video: jugadores, cancha y los movimientos de cámara para corregirla. */
const AnalysisSuffixes = ['.jugadores.json', '.cancha.json', '.cancha.json.motion.json'] as const;

export interface AnalysisPlace {
  folderPath: string;
  mediaId: string;
}

export function analysisPath({ folderPath, mediaId }: AnalysisPlace, suffix: (typeof AnalysisSuffixes)[number]): string {
  return joinPath(joinPath(folderPath, 'tracking'), `${mediaId}${suffix}`);
}

/** La copia de una secuencia lleva su propio análisis: corregir una no cambia la otra. */
export async function copyAnalysis(from: AnalysisPlace, to: AnalysisPlace): Promise<void> {
  for (const suffix of AnalysisSuffixes) {
    await invoke<boolean>('copy_file', { from: analysisPath(from, suffix), to: analysisPath(to, suffix) });
  }
}

/**
 * Pasa el análisis a un video que empieza `shiftMs` más tarde que el de antes. Las horas del
 * análisis son las del archivo: con las de antes, cancha y jugadores quedarían corridos.
 */
export async function trimAnalysis(from: AnalysisPlace, to: AnalysisPlace, video: { path: string; shiftMs: number; lengthMs: number }): Promise<void> {
  const players = analysisPath(from, '.jugadores.json');
  if (await invoke<boolean>('path_exists', { path: players })) {
    const file = JSON.parse(await invoke<string>('read_text_file', { path: players })) as { videoPath: string; requestedStartMs: number; requestedEndMs: number; segmentStartMs: number };
    const next = {
      ...file,
      videoPath: video.path,
      requestedStartMs: Math.max(0, file.requestedStartMs - video.shiftMs),
      requestedEndMs: Math.min(video.lengthMs, file.requestedEndMs - video.shiftMs),
      segmentStartMs: file.segmentStartMs - video.shiftMs,
    };
    await invoke('write_text_file', { path: analysisPath(to, '.jugadores.json'), content: JSON.stringify(next) });
  }
  await invoke('field_calibration_trim', {
    from: analysisPath(from, '.cancha.json'), to: analysisPath(to, '.cancha.json'), videoPath: video.path, shiftMs: video.shiftMs, lengthMs: video.lengthMs,
  });
}
