import * as THREE from 'three';
import type { VideoImageSource } from '../effects/video-effects.renderers';

/**
 * Cancha de muestra (dibujo propio de Tobby) para las miniaturas de lo que
 * trabaja sobre el video, como la lupa o el arrastrador: cesped a franjas,
 * una linea y dos jugadores simples. Se comporta como el video del lienzo
 * (misma orientacion y espacio de color), ocupando el rectangulo 16:9 de
 * `aspect` × 1 con la Y hacia abajo.
 */
export class SamplePitch implements VideoImageSource {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly _canvas: HTMLCanvasElement;
  private readonly _displayTexture: THREE.CanvasTexture;
  /** La misma imagen sin decodificar, como llega la textura de un video (los efectos la decodifican). */
  private readonly _rawTexture: THREE.CanvasTexture;
  private readonly _rect: { x: number; y: number; width: number; height: number };

  /** Alto de un jugador (fraccion del alto del video). */
  static readonly PlayerHeight = 0.085;
  /** Jugadores (centro de los pies, en el rectangulo del video). El primero tiene el cuerpo en el centro. */
  static readonly Players: readonly { x: number; y: number }[] = [
    { x: 0.5, y: 0.5 + SamplePitch.PlayerHeight / 2 },
    { x: 0.27, y: 0.47 },
  ];

  constructor(private readonly _aspect: number, width = 1280) {
    this._rect = { x: 0, y: 0, width: _aspect, height: 1 };
    this._canvas = document.createElement('canvas');
    this._canvas.width = width;
    this._canvas.height = Math.round(width / _aspect);
    drawSamplePitch(this._canvas);
    this._displayTexture = new THREE.CanvasTexture(this._canvas);
    this._displayTexture.colorSpace = THREE.SRGBColorSpace;
    // Como el video: la Y del lienzo va hacia abajo.
    this._displayTexture.flipY = false;
    this._rawTexture = new THREE.CanvasTexture(this._canvas);
    this._rawTexture.colorSpace = THREE.NoColorSpace;
    this._rawTexture.flipY = false;
    this._rawTexture.generateMipmaps = false;
    this._rawTexture.minFilter = THREE.LinearFilter;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ map: this._displayTexture, side: THREE.DoubleSide, depthTest: false, depthWrite: false }));
    this.mesh.position.set(_aspect / 2, 0.5, 0);
    this.mesh.scale.set(_aspect, 1, 1);
    // Detras de todo lo demas.
    this.mesh.renderOrder = -1e6;
    this.mesh.name = 'sample-pitch';
  }

  getTexture(): THREE.Texture {
    return this._rawTexture;
  }

  getVideoRect(): { x: number; y: number; width: number; height: number } {
    return this._rect;
  }

  canvasToUv(x: number, y: number): [number, number] {
    return [(x - this._rect.x) / this._rect.width, (y - this._rect.y) / this._rect.height];
  }

  readRegion(u0: number, v0: number, u1: number, v1: number, maxSize = 64): { data: Uint8ClampedArray; width: number; height: number } | null {
    const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
    const sx = clamp01(Math.min(u0, u1)) * this._canvas.width;
    const sy = clamp01(Math.min(v0, v1)) * this._canvas.height;
    const sw = Math.max(1, clamp01(Math.max(u0, u1)) * this._canvas.width - sx);
    const sh = Math.max(1, clamp01(Math.max(v0, v1)) * this._canvas.height - sy);
    const scale = Math.min(1, maxSize / Math.max(sw, sh));
    const width = Math.max(1, Math.round(sw * scale));
    const height = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(this._canvas, sx, sy, sw, sh, 0, 0, width, height);
    return { data: ctx.getImageData(0, 0, width, height).data, width, height };
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this._displayTexture.dispose();
    this._rawTexture.dispose();
  }
}

/** Dibuja la cancha de muestra en el lienzo dado. */
export function drawSamplePitch(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: h } = canvas;
  // Cesped cortado a franjas.
  const stripe = w / 12;
  for (let i = 0; i * stripe < w; i++) {
    ctx.fillStyle = i % 2 ? '#3f8a37' : '#47943e';
    ctx.fillRect(i * stripe, 0, stripe + 1, h);
  }
  // Un poco de variacion para que no se vea plano.
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(0, 0, 0, 0.18)');
  shade.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  // Linea de la cancha.
  ctx.strokeStyle = 'rgba(245, 245, 240, 0.85)';
  ctx.lineWidth = h * 0.006;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.78);
  ctx.lineTo(w, h * 0.7);
  ctx.stroke();
  for (const player of SamplePitch.Players) {
    drawPlayer(ctx, player.x * w, player.y * h, h * SamplePitch.PlayerHeight);
  }
}

/** Jugador simple visto de frente: pies en (x, y) y `size` de alto. */
function drawPlayer(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  const u = size / 10;
  // Sombra en el cesped.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
  ctx.beginPath();
  ctx.ellipse(x + u * 0.8, y, u * 2.2, u * 0.6, 0, 0, Math.PI * 2);
  ctx.fill();
  // Piernas y medias.
  ctx.fillStyle = '#e9e9e9';
  ctx.fillRect(x - u * 1.3, y - u * 1.6, u * 0.9, u * 1.5);
  ctx.fillRect(x + u * 0.4, y - u * 1.6, u * 0.9, u * 1.5);
  ctx.fillStyle = '#c99a6e';
  ctx.fillRect(x - u * 1.2, y - u * 3.6, u * 0.8, u * 2.0);
  ctx.fillRect(x + u * 0.5, y - u * 3.6, u * 0.8, u * 2.0);
  // Botines.
  ctx.fillStyle = '#1b1b1b';
  ctx.fillRect(x - u * 1.5, y - u * 0.3, u * 1.2, u * 0.4);
  ctx.fillRect(x + u * 0.3, y - u * 0.3, u * 1.2, u * 0.4);
  // Pantalon.
  ctx.fillStyle = '#f4f4f4';
  ctx.fillRect(x - u * 1.5, y - u * 5.0, u * 3.0, u * 1.6);
  // Camiseta y brazos.
  ctx.fillStyle = '#d42a2a';
  ctx.fillRect(x - u * 1.7, y - u * 8.2, u * 3.4, u * 3.4);
  ctx.fillRect(x - u * 2.6, y - u * 8.0, u * 1.0, u * 2.6);
  ctx.fillRect(x + u * 1.6, y - u * 8.0, u * 1.0, u * 2.6);
  ctx.fillStyle = '#c99a6e';
  ctx.fillRect(x - u * 2.5, y - u * 5.5, u * 0.8, u * 1.3);
  ctx.fillRect(x + u * 1.7, y - u * 5.5, u * 0.8, u * 1.3);
  // Cabeza y pelo.
  ctx.fillStyle = '#c99a6e';
  ctx.beginPath();
  ctx.arc(x, y - u * 9.1, u * 0.95, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2b1d14';
  ctx.beginPath();
  ctx.arc(x, y - u * 9.4, u * 0.95, Math.PI, Math.PI * 2);
  ctx.fill();
}
