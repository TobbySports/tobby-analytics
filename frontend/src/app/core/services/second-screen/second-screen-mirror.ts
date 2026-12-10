import { DatabaseIndexName } from '../../models/database/database-index.model';
import { DatabaseType } from '../../models/database/database-type.model';
import type { WorkspaceDatabases } from '../database/workspace-databases';
import type { WorkspaceTimeline } from '../organizer/organizer-bridges';
import type { SecondScreenState } from './second-screen.model';

/**
 * Deja la copia en memoria de la segunda pantalla igual a lo que mandó la
 * principal: la secuencia y sus dibujos (los que ya no están se quitan). No
 * escribe nada a disco. Devuelve la secuencia a mostrar.
 */
export function applySecondScreenState(db: WorkspaceDatabases | null, state: SecondScreenState): WorkspaceTimeline | null {
  if (!db || !state.timeline) return null;
  db.getDatabase(DatabaseType.Timeline).applyLocal(state.timeline._id, state.timeline);
  const annotations = db.getDatabase(DatabaseType.Annotation);
  const incoming = new Set(state.annotations.map((v) => v._id));
  for (const old of annotations.getByIndex(DatabaseIndexName.TimelineId, state.timeline._id)) {
    if (!incoming.has(old._id)) annotations.applyLocal(old._id, null);
  }
  for (const annotation of state.annotations) annotations.applyLocal(annotation._id, annotation);
  return { workspace: db.workspace, timeline: state.timeline };
}
