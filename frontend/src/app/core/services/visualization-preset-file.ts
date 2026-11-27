/** Extensión propia de Tobby; evita confundirla con el formato incompatible de Metrica. */
export const PresetFileExtension = 'tbbpreset';
/** Marca de los archivos escritos por Tobby: su forma no es la de Metrica. */
export const PresetFileApp = 'tobby';
/** Versión 2 añade imágenes portátiles; la versión 1 continúa siendo válida. */
export const PresetFileVersion = 2;
const AssetPrefix = 'tbbasset:';

interface PresetLike {
  id: string;
  name: string;
  groupId: string | null;
}

interface GroupLike {
  id: string;
  name: string;
}

export interface PresetFile<P extends PresetLike = PresetLike> {
  app: typeof PresetFileApp;
  version: number;
  groups: GroupLike[];
  presets: P[];
  /** Imágenes externas incrustadas; la clave aparece como `tbbasset:<clave>` en las opciones. */
  assets?: Record<string, { name: string; data: string }>;
}

function imageHolders(presets: readonly any[]): { holder: { path: string }; path: string }[] {
  const found: { holder: { path: string }; path: string }[] = [];
  for (const preset of presets) for (const item of preset?.items ?? []) {
    for (const key of ['image', 'sprite']) {
      const holder = item?.options?.[key];
      if (holder && typeof holder.path === 'string' && holder.path) found.push({ holder, path: holder.path });
    }
  }
  return found;
}

const isExternalImage = (path: string) =>
  !path.startsWith(AssetPrefix) && !path.startsWith('app:') && !path.startsWith('data:') &&
  !path.startsWith('blob:') && !/^https?:/i.test(path) && !path.startsWith('*');

const fileName = (path: string) => path.replaceAll('\\', '/').split('/').pop() || 'imagen.bin';

/** Incrusta una sola copia de cada imagen externa y sustituye sus rutas por referencias internas. */
export async function packPresetAssets<P extends PresetLike>(file: PresetFile<P>, readBase64: (path: string) => Promise<string>): Promise<PresetFile<P>> {
  const packed = structuredClone(file);
  const assets: NonNullable<PresetFile<P>['assets']> = {};
  const tokens = new Map<string, string>();
  for (const reference of imageHolders(packed.presets)) {
    if (!isExternalImage(reference.path)) continue;
    let token = tokens.get(reference.path);
    if (!token) {
      token = `asset-${tokens.size + 1}`;
      let data: string;
      try { data = await readBase64(reference.path); }
      catch (error) { throw new Error(`No se pudo incluir la imagen «${fileName(reference.path)}»: ${String(error)}`); }
      if (!data) throw new Error(`La imagen «${fileName(reference.path)}» está vacía`);
      tokens.set(reference.path, token);
      assets[token] = { name: fileName(reference.path), data };
    }
    reference.holder.path = `${AssetPrefix}${token}`;
  }
  if (Object.keys(assets).length) packed.assets = assets;
  return packed;
}

/** Extrae las imágenes incrustadas y cambia las referencias por sus nuevas rutas locales. */
export async function unpackPresetAssets<P extends PresetLike>(presets: readonly P[], assets: PresetFile<P>['assets'], write: (name: string, data: string) => Promise<string>): Promise<P[]> {
  const restored = structuredClone(presets) as P[];
  const paths = new Map<string, string>();
  for (const reference of imageHolders(restored)) {
    if (!reference.path.startsWith(AssetPrefix)) continue;
    const token = reference.path.slice(AssetPrefix.length);
    const asset = assets?.[token];
    if (!asset || typeof asset.name !== 'string' || typeof asset.data !== 'string' || !asset.data)
      throw new Error('El archivo de presets tiene una imagen incrustada incompleta.');
    let path = paths.get(token);
    if (!path) {
      path = await write(asset.name, asset.data);
      if (!path) throw new Error(`No se pudo extraer la imagen «${asset.name}»`);
      paths.set(token, path);
    }
    reference.holder.path = path;
  }
  return restored;
}

/**
 * Contenido de un archivo de presets. Con `groupId` va solo ese grupo y sus presets (como
 * «exportar carpeta de presets» de la referencia); sin él, todos los grupos y todos los presets,
 * también los que no tienen grupo.
 */
export function buildPresetFile<P extends PresetLike>(groups: readonly GroupLike[], presets: readonly P[], groupId: string | null = null): PresetFile<P> {
  const chosenGroups = groupId ? groups.filter((group) => group.id === groupId) : [...groups];
  const chosenPresets = groupId ? presets.filter((preset) => preset.groupId === groupId) : [...presets];
  return {
    app: PresetFileApp,
    version: PresetFileVersion,
    groups: chosenGroups.map((group) => ({ id: group.id, name: group.name })),
    presets: structuredClone(chosenPresets) as P[],
  };
}

/**
 * Lee un archivo de presets y lo deja listo para añadir: grupos y presets reciben ids nuevos
 * (importar dos veces no pisa nada) y cada preset sigue en su grupo. Un preset cuyo grupo no
 * viene en el archivo entra sin grupo.
 */
export function readPresetFile<P extends PresetLike>(text: string, newId: () => string, now = Date.now()): { groups: GroupLike[]; presets: P[]; assets: PresetFile<P>['assets'] } {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('El archivo de presets no se puede leer.');
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.presets)) throw new Error('El archivo no contiene presets.');
  if (data.app !== PresetFileApp) {
    throw new Error('Este archivo de presets no es de Tobby (los de Metrica usan otra forma y todavía no se pueden importar).');
  }
  if (Number(data.version) > PresetFileVersion) throw new Error('El archivo de presets es de una versión más nueva de Tobby.');
  const groupIds = new Map<string, string>();
  const groups: GroupLike[] = [];
  for (const group of Array.isArray(data.groups) ? data.groups : []) {
    if (!group || typeof group.id !== 'string' || typeof group.name !== 'string' || !group.name.trim()) continue;
    const id = `group|${newId()}`;
    groupIds.set(group.id, id);
    groups.push({ id, name: group.name.trim() });
  }
  const presets: P[] = [];
  for (const preset of data.presets) {
    if (!preset || typeof preset.name !== 'string' || !Array.isArray(preset.items) || !preset.items.length) continue;
    presets.push({ ...structuredClone(preset), id: `preset|${newId()}`, groupId: groupIds.get(preset.groupId) ?? null, createdAt: now });
  }
  if (!presets.length && !groups.length) throw new Error('El archivo no contiene presets.');
  return { groups, presets, assets: data.assets && typeof data.assets === 'object' ? data.assets : undefined };
}
