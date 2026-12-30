import * as THREE from 'three';

// Carga de imagenes para el lienzo, sin librerias: las fijas con el cargador
// de three.js y las animadas (GIF, APNG, WebP) con `ImageDecoder`, la API del
// navegador (la tiene el WebView de Tauri en Windows).

/** Lo que se usa de `ImageDecoder` (no esta en todos los tipos de TypeScript). */
interface FrameDecoder {
  readonly tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null };
  decode(options: { frameIndex: number }): Promise<{ image: { displayWidth: number; displayHeight: number; close(): void } & CanvasImageSource }>;
  close(): void;
}

type FrameDecoderConstructor = new (init: { data: ArrayBuffer; type: string }) => FrameDecoder;

const AnimatedTypes: Record<string, string> = { gif: 'image/gif', png: 'image/png', apng: 'image/apng', webp: 'image/webp' };

/** Imagen fija como textura. */
export function loadStaticTexture(url: string): Promise<THREE.Texture> {
  return new THREE.TextureLoader().loadAsync(url);
}

/**
 * Cuadros de una imagen animada; `null` si el navegador no puede decodificar
 * cuadros o la imagen tiene uno solo (entonces se usa como imagen fija).
 */
export async function loadAnimatedFrames(url: string, path: string, decoder: FrameDecoderConstructor | undefined = (globalThis as { ImageDecoder?: FrameDecoderConstructor }).ImageDecoder): Promise<THREE.Texture[] | null> {
  const extension = path.split('.').pop()?.toLowerCase() ?? '';
  const type = AnimatedTypes[extension];
  if (!decoder || !type) {
    return null;
  }
  const data = await (await fetch(url)).arrayBuffer();
  const image = new decoder({ data, type });
  try {
    await image.tracks.ready;
    const count = image.tracks.selectedTrack?.frameCount ?? 0;
    if (count <= 1) {
      return null;
    }
    const textures: THREE.Texture[] = [];
    for (let i = 0; i < count; i++) {
      const { image: frame } = await image.decode({ frameIndex: i });
      const canvas = document.createElement('canvas');
      canvas.width = frame.displayWidth;
      canvas.height = frame.displayHeight;
      canvas.getContext('2d')?.drawImage(frame, 0, 0);
      frame.close();
      textures.push(new THREE.CanvasTexture(canvas));
    }
    return textures;
  } finally {
    image.close();
  }
}

/** Qué imágenes de los dibujos siguen cargando y cuáles no se pudieron cargar. La exportación no sale sin ellas. */
export class ImageLoads {
  private readonly _loading = new Map<string, number>();
  private readonly _failed = new Set<string>();

  /** `onFailed`: la primera vez que no carga cada una (se vuelve a decir si falla después de cargar). */
  constructor(private readonly onFailed?: (path: string) => void) {}

  async track<T>(path: string, load: () => Promise<T>): Promise<T> {
    this._loading.set(path, (this._loading.get(path) ?? 0) + 1);
    try {
      const result = await load();
      this._failed.delete(path);
      return result;
    } catch (error) {
      const known = this._failed.has(path);
      this._failed.add(path);
      if (!known) this.onFailed?.(path);
      throw error;
    } finally {
      const left = this._loading.get(path)! - 1;
      if (left) this._loading.set(path, left); else this._loading.delete(path);
    }
  }

  /** Si no hay nada cargando ni fallido, no hay nada que mirar. */
  get settled(): boolean {
    return !this._loading.size && !this._failed.size;
  }

  loading(paths: ReadonlySet<string>): string | null {
    return [...this._loading.keys()].find((path) => paths.has(path)) ?? null;
  }

  failed(paths: ReadonlySet<string>): string | null {
    return [...this._failed].find((path) => paths.has(path)) ?? null;
  }
}
