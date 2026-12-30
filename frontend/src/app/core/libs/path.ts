// Rutas como las de Node, que en la ventana no existe. Siempre salen con «/»: así vale la misma en
// un proyecto que cambia de sistema.

const Separators = /[\\/]+/g;
/** Lo que no se puede subir con «..»: unidad («C:») o equipo y carpeta de red («//equipo/carpeta»). */
const Volume = /^(?:([a-z]:)|[\\/]{2}([^\\/]+)[\\/]+([^\\/]+))/i;
const RemoteUrl = /^(?:https?|rtsp|rtmp|rtp|srt|udp|tcp|hls|file):\/\//;

const withForwardSlashes = (path: string): string => path.replace(Separators, '/');

/** Quita «.», resuelve «..» y deja una sola barra entre carpetas. */
export function normalizePath(path: string): string {
  if (!path) return path;
  const found = Volume.exec(path);
  const isShare = !!found?.[2];
  const volume = isShare ? `//${found[2]}/${found[3]}` : (found?.[1] ?? '');
  const rest = withForwardSlashes(path.slice(found?.[0].length ?? 0));
  const absolute = isShare || rest.startsWith('/');
  const folders: string[] = [];
  for (const part of rest.split('/')) {
    if (part === '..' && folders.length && folders.at(-1) !== '..') folders.pop();
    else if (part === '..' ? !absolute : part && part !== '.') folders.push(part);
  }
  // Un equipo de red sin carpeta conserva sus dos barras.
  const root = !found && /^[\\/]{2}[^\\/]/.test(path) ? '//' : absolute ? '/' : '';
  const end = folders.length && rest.endsWith('/') ? '/' : '';
  return volume + root + folders.join('/') + end || '.';
}

export function joinPath(...parts: string[]): string {
  return normalizePath(parts.join('/'));
}

export function isAbsolutePath(path: string): boolean {
  return /^(?:[a-z]:)?[\\/]/i.test(path);
}

/** Un archivo de este equipo o de la red local; no una dirección de internet ni una transmisión. */
export function isLocalPath(path: string): boolean {
  return !RemoteUrl.test(path);
}

/** Carpeta que contiene esa ruta. */
export function dirnamePath(path: string): string {
  const whole = normalizePath(path);
  const bare = whole.length > 1 && whole.endsWith('/') ? whole.slice(0, -1) : whole;
  const cut = bare.lastIndexOf('/');
  if (cut < 0) return '.';
  const parent = bare.slice(0, cut);
  return parent === '' || /^[a-z]:$/i.test(parent) ? `${parent}/` : parent;
}

/** Nombre del archivo, con su extensión. */
export function basenamePath(path: string): string {
  return withForwardSlashes(path).replace(/\/$/, '').split('/').at(-1)!;
}

/** Extensión con su punto. Un nombre que empieza por punto no tiene. */
export function extnamePath(path: string): string {
  const name = basenamePath(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot) : '';
}
