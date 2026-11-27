import { describe, expect, it } from 'vitest';
import { openProjectInTabs, projectTabAfterClose, type ProjectTab } from './project-tabs.utils';

describe('pestañas de proyectos', () => {
  it('conserva la activa si se cierra otra', () => {
    expect(projectTabAfterClose(['a', 'b', 'c'], 'a', 'c')).toBe('a');
  });

  it('elige la pestaña derecha y luego la izquierda', () => {
    expect(projectTabAfterClose(['a', 'b', 'c'], 'b', 'b')).toBe('c');
    expect(projectTabAfterClose(['a', 'b'], 'b', 'b')).toBe('a');
    expect(projectTabAfterClose(['a'], 'a', 'a')).toBeNull();
  });

  it('como la referencia: abrir reemplaza la pestaña activa, «en nueva pestaña» agrega y uno ya abierto va a su pestaña', () => {
    const a = { id: 'A' }, b = { id: 'B' }, c = { id: 'C' };
    let tabs: ProjectTab<{ id: string }>[] = [{ key: '1', project: a }];
    const replaced = openProjectInTabs(tabs, '1', b, false, '2');
    expect(replaced).toEqual({ tabs: [{ key: '1', project: b }], activeKey: '1', replaced: a });
    tabs = replaced.tabs;
    const added = openProjectInTabs(tabs, '1', c, true, '2');
    expect(added.tabs.map((t) => t.project?.id)).toEqual(['B', 'C']);
    expect([added.activeKey, added.replaced]).toEqual(['2', null]);
    expect(openProjectInTabs(added.tabs, '2', b, true, '3')).toMatchObject({ activeKey: '1', replaced: null });
    // Una pestaña sin proyecto (se cerró el proyecto) recibe el que se abre.
    expect(openProjectInTabs([{ key: '1', project: null }], '1', a, false, '2')).toEqual({ tabs: [{ key: '1', project: a }], activeKey: '1', replaced: null });
    expect(openProjectInTabs([], null, a, false, '9')).toMatchObject({ activeKey: '9', tabs: [{ key: '9', project: a }] });
  });
});
