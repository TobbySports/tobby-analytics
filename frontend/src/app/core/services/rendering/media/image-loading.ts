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
