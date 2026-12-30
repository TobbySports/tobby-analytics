import type { AnnotationDocument } from '../database/annotation-database';
import { dependentsOf, namesOf } from '../rendering/element-settings/track-list';

/** Así terminan los errores que se arreglan en el proyecto: repetir con otro motor daría lo mismo. */
export const FixAndExportAgain = 'y exporta otra vez';

/**
 * Carga los jugadores o la cancha de un clip. Si su archivo está dañado y hay dibujos que lo
 * necesitan, falla y los nombra: antes el video salía sin ellos y sin avisar. Un clip que nunca se
 * analizó no es un error (sus dibujos tampoco se ven en el reproductor).
 */
export async function requireAnalysis(load: () => Promise<unknown>, items: readonly AnnotationDocument[], on: 'field' | 'players', sequence: string): Promise<void> {
  try {
    await load();
  } catch (error) {
    const lost = dependentsOf(items, on).filter((item) => item.options?.['isVisible']?.checked !== false);
    if (!lost.length) return;
    console.warn('No se pudo leer el análisis', error);
    throw new Error(on === 'field'
      ? `No se pudo leer la calibración de la cancha de «${sequence}» y no se verían: ${namesOf(lost)}. Vuelve a calibrarla o quita esos dibujos, ${FixAndExportAgain}.`
      : `No se pudieron leer los jugadores de «${sequence}» y no se verían: ${namesOf(lost)}. Vuelve a detectarlos o quita esos dibujos, ${FixAndExportAgain}.`);
  }
}
