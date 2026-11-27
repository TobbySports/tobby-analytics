/** Elige la pestaña vecina al cerrar una: primero la de la derecha, luego la izquierda. */
export function projectTabAfterClose(ids: readonly string[], activeId: string | null, closingId: string): string | null {
  if (activeId !== closingId) return activeId;
  const index = ids.indexOf(closingId);
  if (index < 0) return activeId;
  return ids[index + 1] ?? ids[index - 1] ?? null;
}

/** Una pestaña de proyecto (como cada organizador de la referencia): puede quedar sin proyecto. */
export interface ProjectTab<T> {
  key: string;
  project: T | null;
}

/**
 * Dónde queda un proyecto que se abre o se crea (como `openWorkspaceInOrganizer` de la referencia):
 *   - si ya está en una pestaña, se va a esa;
 *   - «en nueva pestaña» (o sin pestañas) agrega una;
 *   - si no, reemplaza el proyecto de la pestaña activa (`replaced` es el que hay que cerrar).
 */
export function openProjectInTabs<T extends { id: string }>(
  tabs: readonly ProjectTab<T>[],
  activeKey: string | null,
  project: T,
  newTab: boolean,
  newKey: string,
): { tabs: ProjectTab<T>[]; activeKey: string; replaced: T | null } {
  const existing = tabs.find((tab) => tab.project?.id === project.id);
  if (existing) return { tabs: [...tabs], activeKey: existing.key, replaced: null };
  const active = tabs.find((tab) => tab.key === activeKey);
  if (newTab || !active) return { tabs: [...tabs, { key: newKey, project }], activeKey: newKey, replaced: null };
  return {
    tabs: tabs.map((tab) => (tab.key === active.key ? { key: tab.key, project } : tab)),
    activeKey: active.key,
    replaced: active.project,
  };
}
