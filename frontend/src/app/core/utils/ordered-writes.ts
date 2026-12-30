import { invoke } from '@tauri-apps/api/core';

/** Última escritura en marcha de cada archivo. */
const running = new Map<string, Promise<unknown>>();

/** Rust escribe fuera del hilo de la ventana: dos escrituras seguidas del mismo archivo podían quedar al revés. */
export function writeInOrder<T = void>(command: string, args: { path: string } & Record<string, unknown>): Promise<T> {
  const previous = running.get(args.path);
  const write = previous ? previous.then(() => invoke<T>(command, args)) : invoke<T>(command, args);
  const settled = Promise.resolve(write).catch(() => undefined).finally(() => {
    if (running.get(args.path) === settled) running.delete(args.path);
  });
  running.set(args.path, settled);
  return write;
}
