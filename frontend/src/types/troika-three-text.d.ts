// La libreria publica troika-three-text trae tipos pero no los declara en su
// package.json: aca se declara solo lo que usa Tobby (ver text-mesh.ts).
declare module 'troika-three-text' {
  import type { Mesh } from 'three';

  export class Text extends Mesh {
    constructor();
  }

  /** Lee y prepara una fuente antes de usarla (llama a `callback` al terminar). */
  export function preloadFont(options: { font: string; characters?: string | string[]; sdfGlyphSize?: number }, callback: () => void): void;
}
