// Portado de Metrica Nexus: core/libs/path-parser.ts
// Reference: https://raw.githubusercontent.com/jbgutierrez/path-parse/master/index.js.
// Misma salida que las expresiones regulares de path-parse, pero con un recorrido
// lineal del texto: aquellas podían tardar de forma cuadrática con rutas largas.
import { isWindows } from './platform';

export interface ParsedPath {
  root: string;
  dir: string;
  base: string;
  ext: string;
  name: string;
}

const isWindowsSeparator = (char: string | undefined): boolean => char === '\\' || char === '/';
const isPosixSeparator = (char: string | undefined): boolean => char === '/';

/**
 * Raíz de una ruta de Windows: unidad («C:») o recurso de red («\\servidor\recurso»),
 * seguida de una barra opcional. Equivale a
 * `((?:[a-zA-Z]:|[\\/]{2}[^\\/]+[\\/]+[^\\/]+)?[\\/]?)`.
 */
function windowsRoot(path: string): string {
  let end = 0;
  const first = path.charCodeAt(0);
  const isLetter = (first >= 65 && first <= 90) || (first >= 97 && first <= 122);
  if (isLetter && path[1] === ':') {
    end = 2;
  } else if (isWindowsSeparator(path[0]) && isWindowsSeparator(path[1])) {
    let server = 2;
    while (server < path.length && !isWindowsSeparator(path[server])) server += 1;
    let share = server;
    while (share < path.length && isWindowsSeparator(path[share])) share += 1;
    let shareEnd = share;
    while (shareEnd < path.length && !isWindowsSeparator(path[shareEnd])) shareEnd += 1;
    // Hacen falta servidor, al menos una barra y recurso, cada uno no vacío.
    if (server > 2 && share > server && shareEnd > share) end = shareEnd;
  }
  if (isWindowsSeparator(path[end])) end += 1;
  return path.slice(0, end);
}

/** Raíz POSIX: la barra inicial, si la hay (`(\/?)`). */
function posixRoot(path: string): string {
  return isPosixSeparator(path[0]) ? '/' : '';
}

/** Una extensión válida: vacía, o un punto seguido de caracteres sin punto (`(\.[^.]*|)`). */
function isExtension(text: string): boolean {
  return text === '' || (text[0] === '.' && !text.includes('.', 1));
}

/**
 * Separa nombre y extensión como `(\.{1,2}|[^/]+?|)(\.[^.]*|)` aplicado al nombre completo:
 * primero «..» o «.» seguidos de una extensión, si no el nombre más corto posible.
 */
function splitBase(base: string): [name: string, ext: string] {
  for (const dots of ['..', '.']) {
    if (base.startsWith(dots) && isExtension(base.slice(dots.length))) return [dots, base.slice(dots.length)];
  }
  // El nombre más corto deja como extensión el tramo desde el último punto, si no es el primer carácter.
  const lastDot = base.lastIndexOf('.');
  return lastDot >= 1 ? [base.slice(0, lastDot), base.slice(lastDot)] : [base, ''];
}

export function parsePath(path: string, windows: boolean = isWindows): ParsedPath {
  const isSeparator = windows ? isWindowsSeparator : isPosixSeparator;
  const root = windows ? windowsRoot(path) : posixRoot(path);
  // La carpeta llega hasta la última barra (las barras finales también son carpeta).
  let lastSeparator = path.length - 1;
  while (lastSeparator >= root.length && !isSeparator(path[lastSeparator])) lastSeparator -= 1;
  const firstPart = lastSeparator >= root.length ? path.slice(0, lastSeparator + 1) : root;
  const base = path.slice(firstPart.length);
  const [name, ext] = splitBase(base);
  const dir = windows && firstPart === root ? firstPart : firstPart.slice(0, -1);
  // TODO: normalize slashes using 'normalizePathSlashes' from libs/path.ts.
  return { root, dir, base, ext, name };
}
