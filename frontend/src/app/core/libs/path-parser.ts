import { isWindows } from './platform';

/** Las partes de una ruta, tal como está escrita (no la normaliza). */
export interface ParsedPath {
  /** Unidad o carpeta de red, con su barra. */
  root: string;
  dir: string;
  /** Nombre con extensión. */
  base: string;
  name: string;
  /** Con su punto. */
  ext: string;
}

export function parsePath(path: string, windows: boolean = isWindows): ParsedPath {
  const separators = windows ? '\\/' : '/';
  const root = (windows ? /^(?:[a-z]:|[\\/]{2}[^\\/]+[\\/]+[^\\/]+)?[\\/]?/i : /^\/?/).exec(path)![0];
  let start = path.length;
  while (start > root.length && !separators.includes(path[start - 1])) start--;
  const base = path.slice(start);
  // En Windows la raíz va entera («C:\»); en lo demás sobra la barra final.
  const dir = windows && start === root.length ? root : path.slice(0, Math.max(0, start - 1));
  const dot = extensionStart(base);
  return { root, dir, base, name: base.slice(0, dot), ext: base.slice(dot) };
}

/** Dónde empieza la extensión: en el último punto, si antes queda un nombre. */
function extensionStart(base: string): number {
  if (base === '.' || base === '..') return base.length;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? dot : base.length;
}
