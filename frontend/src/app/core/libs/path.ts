// Portado de Metrica Nexus: core/libs/path.ts
// Metrica usa el modulo `path` de Node (Electron). En Tauri el frontend no
// tiene Node, asi que `normalize` / `isAbsolute` se implementan aca con las
// mismas reglas (separador unico '/', resolver '.' y '..', raiz de unidad
// de Windows o UNC).
export { PathSeparator, normalizePathSlashes, escapeWhitespaces, unescapeWhitespaces, normalizePath, joinPath, splitPath, isAbsolutePath, getOsFullPath, isLocalPath, dirnamePath, basenamePath, extnamePath };

// NOTE: use same separator for all platforms to avoid potential issues when opening files
// from libraries that doesn't check it. This was causing errors when trying to open an
// imported video on MacOS from a container created on Windows.
const PathSeparator = '/';

// Remove multiple slashes and replace all '\\' instances with '/' to not mix slashes.
function normalizePathSlashes(path: string): string {
  return path.replace(/[/\\]+/g, PathSeparator);
}

function escapeWhitespaces(path: string): string {
  return path.replace(/ /g, '\\ ');
}

function unescapeWhitespaces(path: string): string {
  return path.replace(/\\ /g, ' ');
}

/** Raiz de una ruta: `C:/`, `//servidor/recurso/`, `/` o vacia (relativa). */
function _splitRoot(path: string): [string, string] {
  const unc = /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+[\\/]?/.exec(path);
  if (unc) {
    return [normalizePathSlashes(unc[0]).replace(/^\//, '//').replace(/\/?$/, '/'), path.slice(unc[0].length)];
  }
  const drive = /^[a-zA-Z]:[\\/]?/.exec(path);
  if (drive) {
    const letter = drive[0].slice(0, 2);
    const hasSlash = drive[0].length > 2;
    return [hasSlash ? `${letter}/` : letter, path.slice(drive[0].length)];
  }
  if (/^[\\/]/.test(path)) {
    return ['/', path.replace(/^[\\/]+/, '')];
  }
  return ['', path];
}

/** Como `path.normalize` de Node, con '/' como separador. */
function _normalize(path: string): string {
  const [root, rest] = _splitRoot(path);
  const isAbsolute = root.endsWith('/');
  const parts: string[] = [];
  for (const part of rest.split(/[\\/]+/)) {
    if (!part || part === '.') {
      continue;
    }
    if (part === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') {
        parts.pop();
      } else if (!isAbsolute) {
        parts.push('..');
      }
      continue;
    }
    parts.push(part);
  }
  const trailing = /[\\/]$/.test(rest) && parts.length > 0 ? '/' : '';
  const body = parts.join('/');
  if (!root && !body) {
    return '.';
  }
  return root + body + trailing;
}

function normalizePath(path: string): string {
  if (!path) {
    return path;
  }
  const normalized = normalizePathSlashes(_normalize(path));
  // Las rutas de red (UNC, `\\servidor\recurso`) empiezan con dos barras.
  return /^[\\/]{2}[^\\/]/.test(path) ? `/${normalized}` : normalized;
}

// Not using Path.join to avoid normalizing twice.
function joinPath(...paths: string[]): string {
  return normalizePath(paths.join(PathSeparator));
}

function splitPath(path: string): string[] {
  return path.split(/[/\\]+/);
}

function isAbsolutePath(path: string): boolean {
  return /^([a-zA-Z]:)?[\\/]/.test(path);
}

// En Metrica, fuera de escritorio la ruta se resuelve contra la carpeta de
// datos del usuario. Tobby siempre es escritorio: la ruta queda igual.
function getOsFullPath(path: string): string {
  return path;
}

function isLocalPath(path: string): boolean {
  const protocols = ['http://', 'https://', 'rtsp://', 'rtmp://', 'rtp://', 'srt://', 'udp://', 'tcp://', 'hls://', 'file://'];
  return !protocols.some((protocol) => path.startsWith(protocol));
}

/** Como `path.dirname`. */
function dirnamePath(path: string): string {
  const normalized = normalizePath(path).replace(/(?<=.)\/$/, '');
  const index = normalized.lastIndexOf('/');
  if (index < 0) {
    return '.';
  }
  const dir = normalized.slice(0, index);
  return dir === '' || /^[a-zA-Z]:$/.test(dir) ? `${dir}/` : dir;
}

/** Como `path.basename`. */
function basenamePath(path: string): string {
  const normalized = normalizePathSlashes(path).replace(/\/$/, '');
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

/** Como `path.extname`: incluye el punto; '' si no hay extension. */
function extnamePath(path: string): string {
  const base = basenamePath(path);
  const index = base.lastIndexOf('.');
  return index <= 0 ? '' : base.slice(index);
}
