// Portado de Metrica Nexus: core/libs/path-parser.ts
// Reference: https://raw.githubusercontent.com/jbgutierrez/path-parse/master/index.js.
import { isWindows } from './platform';

export interface ParsedPath {
  root: string;
  dir: string;
  base: string;
  ext: string;
  name: string;
}

// Regex to split a windows path into into [dir, root, basename, name, ext]
const regExpWindows = /^(((?:[a-zA-Z]:|[\\\/]{2}[^\\\/]+[\\\/]+[^\\\/]+)?[\\\/]?)(?:[^\\\/]*[\\\/])*)((\.{1,2}|[^\\\/]+?|)(\.[^.\/\\]*|))[\\\/]*$/;
// Split a filename into [dir, root, basename, name, ext], unix version
// 'root' is just a slash, or nothing.
const regExpPosix = /^((\/?)(?:[^\/]*\/)*)((\.{1,2}|[^\/]+?|)(\.[^.\/]*|))[\/]*$/;

export function parsePath(path: string, windows: boolean = isWindows): ParsedPath {
  const pathParts = _splitPath(path, windows ? regExpWindows : regExpPosix);
  if (!pathParts || pathParts.length !== 5) {
    throw new TypeError("Invalid path '" + path + "'");
  }
  const firstPart = pathParts[0];
  const root = pathParts[1];
  const base = pathParts[2];
  const name = pathParts[3];
  const ext = pathParts[4];
  let dir: string;
  if (windows) {
    dir = pathParts[0] === pathParts[1] ? firstPart : firstPart.slice(0, -1);
  } else {
    dir = firstPart.slice(0, -1);
  }
  // TODO: normalize slashes using 'normalizePathSlashes' from libs/path.ts.
  return { root, dir, base, ext, name };
}

function _splitPath(path: string, regExp: RegExp): string[] {
  const matches = regExp.exec(path);
  if (!matches) {
    return [];
  }
  return matches.slice(1);
}
