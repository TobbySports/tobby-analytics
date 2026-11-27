import { describe, expect, it } from 'vitest';
import { buildPresetFile, packPresetAssets, PresetFileExtension, readPresetFile, unpackPresetAssets } from './visualization-preset-file';

const groups = [{ id: 'group|ataque', name: 'Ataque' }, { id: 'group|defensa', name: 'Defensa' }];
const preset = (id: string, groupId: string | null) => ({ id, name: id, groupId, createdAt: 1, items: [{ key: 'item-0', options: { color: '#fff' } }] });
const presets = [preset('preset|a', 'group|ataque'), preset('preset|b', 'group|defensa'), preset('preset|suelto', null)];

function ids(): () => string {
  let n = 0;
  return () => `n${++n}`;
}

describe('archivo de presets', () => {
  it('usa una extensión propia de Tobby', () => {
    expect(PresetFileExtension).toBe('tbbpreset');
  });
  it('exportar todo lleva todos los grupos y presets, también los que no tienen grupo', () => {
    const file = buildPresetFile(groups, presets);
    expect(file.app).toBe('tobby');
    expect(file.groups.map((g) => g.name)).toEqual(['Ataque', 'Defensa']);
    expect(file.presets.map((p) => p.id)).toEqual(['preset|a', 'preset|b', 'preset|suelto']);
  });

  it('exportar un grupo lleva solo ese grupo y sus presets', () => {
    const file = buildPresetFile(groups, presets, 'group|ataque');
    expect(file.groups).toEqual([{ id: 'group|ataque', name: 'Ataque' }]);
    expect(file.presets.map((p) => p.id)).toEqual(['preset|a']);
  });

  it('lo exportado se puede importar: ids nuevos y cada preset en su grupo', () => {
    const imported = readPresetFile<any>(JSON.stringify(buildPresetFile(groups, presets)), ids(), 500);
    expect(imported.groups.map((g) => g.name)).toEqual(['Ataque', 'Defensa']);
    const [a, b, loose] = imported.presets;
    expect(a.groupId).toBe(imported.groups[0].id);
    expect(b.groupId).toBe(imported.groups[1].id);
    expect(loose.groupId).toBeNull();
    // Importar no puede pisar lo que ya existe.
    const all = [...imported.groups.map((g) => g.id), ...imported.presets.map((p) => p.id)];
    expect(all.some((id) => ['group|ataque', 'group|defensa', 'preset|a', 'preset|b', 'preset|suelto'].includes(id))).toBe(false);
    expect(new Set(all).size).toBe(all.length);
    expect(a.items).toEqual(presets[0].items);
    expect(a.createdAt).toBe(500);
  });

  it('un preset de un grupo que no viene en el archivo entra sin grupo', () => {
    const text = JSON.stringify({ app: 'tobby', version: 1, groups: [], presets: [preset('preset|a', 'group|no-viene')] });
    expect(readPresetFile<any>(text, ids()).presets[0].groupId).toBeNull();
  });

  it('rechaza con motivo lo que no es un archivo de presets de Tobby', () => {
    expect(() => readPresetFile('esto no es json', ids())).toThrow('no se puede leer');
    expect(() => readPresetFile('{"otra":"cosa"}', ids())).toThrow('no contiene presets');
    // Forma de la referencia: grupos y presets con sus dibujos completos, sin marca de Tobby.
    expect(() => readPresetFile(JSON.stringify({ version: '1.9.0', groups: [], presets: [{ id: 'x', preset: [] }], imagesBase64: {} }), ids())).toThrow('no es de Tobby');
    expect(() => readPresetFile(JSON.stringify({ app: 'tobby', version: 99, groups: [], presets: [preset('p', null)] }), ids())).toThrow('más nueva');
    expect(() => readPresetFile(JSON.stringify({ app: 'tobby', version: 1, groups: [], presets: [] }), ids())).toThrow('no contiene presets');
  });

  it('descarta presets vacíos o sin nombre', () => {
    const text = JSON.stringify({ app: 'tobby', version: 1, groups: [], presets: [preset('preset|ok', null), { id: 'x', name: 'vacío', groupId: null, items: [] }, { id: 'y', groupId: null, items: [{}] }] });
    expect(readPresetFile<any>(text, ids()).presets.map((p) => p.name)).toEqual(['preset|ok']);
  });

  it('incrusta imágenes externas una sola vez y conserva recursos internos', async () => {
    const withImages = [
      { ...preset('preset|img', null), items: [
        { key: 'a', options: { image: { path: 'C:\\fotos\\escudo.png' } } },
        { key: 'b', options: { sprite: { path: 'C:\\fotos\\escudo.png' } } },
        { key: 'c', options: { image: { path: 'app:visualizations/logo.svg' } } },
      ] },
    ];
    const read = async (path: string) => `base64:${path}`;
    const packed = await packPresetAssets(buildPresetFile([], withImages as any), read);
    expect(Object.keys(packed.assets ?? {})).toEqual(['asset-1']);
    expect(packed.assets?.['asset-1']).toEqual({ name: 'escudo.png', data: 'base64:C:\\fotos\\escudo.png' });
    expect((packed.presets[0] as any).items[0].options.image.path).toBe('tbbasset:asset-1');
    expect((packed.presets[0] as any).items[1].options.sprite.path).toBe('tbbasset:asset-1');
    expect((packed.presets[0] as any).items[2].options.image.path).toBe('app:visualizations/logo.svg');
  });

  it('extrae imágenes a rutas administradas y mantiene compatibilidad con archivos antiguos', async () => {
    const packed = await packPresetAssets(buildPresetFile([], [{ ...preset('preset|img', null), items: [
      { key: 'a', options: { image: { path: 'D:/escudo.png' } } },
      { key: 'b', options: { image: { path: 'D:/escudo.png' } } },
    ] }] as any), async () => 'AAEC');
    const parsed = readPresetFile<any>(JSON.stringify(packed), ids());
    const writes: string[] = [];
    const restored = await unpackPresetAssets(parsed.presets, parsed.assets, async (name, data) => {
      writes.push(`${name}:${data}`);
      return 'C:/Tobby/preset-assets/imagen.png';
    });
    expect(writes).toEqual(['escudo.png:AAEC']);
    expect(restored.map((p) => p.items.map((item: any) => item.options.image.path))).toEqual([
      ['C:/Tobby/preset-assets/imagen.png', 'C:/Tobby/preset-assets/imagen.png'],
    ]);
    const old = readPresetFile<any>(JSON.stringify(buildPresetFile([], [preset('old', null)])), ids());
    await expect(unpackPresetAssets(old.presets, old.assets, async () => '')).resolves.toHaveLength(1);
  });

  it('no importa referencias de imagen incompletas', async () => {
    const broken: any[] = [{ ...preset('broken', null), items: [{ key: 'a', options: { image: { path: 'tbbasset:missing' } } }] }];
    await expect(unpackPresetAssets(broken, {}, async () => 'x')).rejects.toThrow('imagen incrustada incompleta');
    await expect(packPresetAssets(buildPresetFile([], [{ ...preset('x', null), items: [{ key: 'a', options: { image: { path: 'C:/no.png' } } }] }] as any), async () => { throw new Error('no existe'); })).rejects.toThrow('no.png');
  });
});
