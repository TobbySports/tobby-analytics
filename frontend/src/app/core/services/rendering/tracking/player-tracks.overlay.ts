import * as THREE from 'three';
import type { VideoRenderer } from '../media/video.renderer';
import { createLabelText, type TextMeshFactory, type TextMeshLike } from '../text/text-mesh';
import { placeVideoGuide } from './video-guide';

/** Una caja de un jugador en un instante, en coordenadas de la imagen (0..1, arriba a la izquierda = 0,0). */
export interface PlayerTrackBox {
  id: number;
  u1: number;
  v1: number;
  u2: number;
  v2: number;
  color: string;
  /** El jugador no se vio en ese cuadro: la caja se rellenó. */
  interpolated: boolean;
  /** Cerca de una unión dudosa que conviene revisar. */
  review: boolean;
  label: string;
}

/** De dónde salen las cajas: por media y segundo del archivo de video. */
export interface PlayerTrackSource {
  boxesAt(mediaId: string, mediaSeconds: number): readonly PlayerTrackBox[];
  /** Jugador elegido para corregir (se resalta en blanco). */
  selectedTrack?(): number | null;
  /** Jugadores a los que ya está anclado el dibujo elegido (se resaltan en blanco). */
  anchoredTracks?(): ReadonlySet<number>;
  /** Caja de un jugador en ese segundo (para los dibujos que lo siguen); `null` si no se lo ve. */
  boxOf?(mediaId: string, mediaSeconds: number, trackId: number): PlayerTrackBox | null;
  /** Nombre o dorsal del jugador (o «Jugador N»). */
  playerName?(mediaId: string | null | undefined, trackId: number): string | null;
  /** Identidad y equipo necesarios para visualizaciones tácticas agregadas. */
  players?(mediaId: string | null | undefined): readonly { id: number; role: 'team0' | 'team1' | 'referee' | 'other' }[];
  /** Centro del balón en coordenadas normalizadas de imagen, cuando existe detector de balón. */
  ballAt?(mediaId: string, mediaSeconds: number): { u: number; v: number } | null;
}

const MaxBoxes = 64;
/** Vértices por caja: 4 lados (8) o, si es estimada, 4 esquinas de 2 trazos (16). */
const VerticesPerBox = 16;
/** Largo de cada trazo de esquina de una caja estimada (fracción del lado). */
const CornerFraction = 0.28;
/** Actualizaciones sin usarse tras las que se libera la etiqueta de un jugador (~10 s a 60 Hz). */
const LabelReleaseUpdates = 600;
const ReviewColor = new THREE.Color('#ff4fd8');
const SelectedColor = new THREE.Color('#ffffff');

/**
 * Indicación de tracking de jugadores (como «Mostrar Indicación de Tracking
 * de Jugadores» de Metrica): un recuadro por jugador con su número, del color
 * de su equipo, encima del video. Vive en el grupo del video, así sigue el
 * zoom, el desplazamiento y la rotación de la imagen.
 */
export class PlayerTracksOverlay {
  private readonly _group = new THREE.Group();
  private readonly _lines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly _positions = new Float32Array(MaxBoxes * VerticesPerBox * 3);
  private readonly _colors = new Float32Array(MaxBoxes * VerticesPerBox * 3);
  private readonly _labels = new Map<number, TextMeshLike>();
  /** Actualizaciones seguidas que cada etiqueta lleva sin usarse. */
  private readonly _labelIdle = new Map<number, number>();
  private readonly _cornersXY = new Float32Array(8);
  private readonly _corner = new THREE.Vector3();
  private readonly _color = new THREE.Color();
  /** Cajas dibujadas en el último cuadro (para saber qué jugador hay bajo el puntero). */
  private _last: readonly PlayerTrackBox[] = [];

  constructor(private readonly _source: PlayerTrackSource, private readonly _textFactory: TextMeshFactory, private readonly _onReady: () => void = () => {}) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this._positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(this._colors, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setDrawRange(0, 0);
    this._lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, transparent: true }));
    this._lines.frustumCulled = false;
    this._lines.renderOrder = 990;
    this._group.add(this._lines);
    this._group.name = 'player-tracks-overlay';
  }

  /** Actualiza las cajas para el cuadro que muestra el video (`over`: el croma, si hay). Devuelve si cambió algo. */
  update(video: VideoRenderer | null, mediaId: string | null, element: HTMLVideoElement | null, over: THREE.Object3D | null = null): boolean {
    const mesh = video?.mesh ?? null;
    if (!mesh || !mesh.visible || !mesh.parent || !mediaId || !element) {
      const was = this._lines.geometry.drawRange.count > 0;
      this._hideAll();
      return was;
    }
    placeVideoGuide(this._group, mesh.parent, over);
    mesh.updateMatrix();
    const boxes = this._source.boxesAt(mediaId, video?.displayedSeconds ?? element.currentTime).slice(0, MaxBoxes);
    this._last = boxes;
    const selected = this._source.selectedTrack?.() ?? null;
    const anchored = this._source.anchoredTracks?.() ?? null;
    const used = new Set<number>();
    let k = 0;
    // Delante del video (que está al fondo) y sin depender del orden de los dibujos.
    const z = mesh.position.z + 1e-3;
    const point = (u: number, v: number) => {
      this._corner.set(u - 0.5, v - 0.5, 0).applyMatrix4(mesh.matrix);
      this._corner.z = z;
      return this._corner;
    };
    for (const box of boxes) {
      this._color.set(box.id === selected || anchored?.has(box.id) ? SelectedColor : box.review ? ReviewColor : box.color);
      if (box.interpolated) this._color.multiplyScalar(0.55);
      // Las 4 esquinas (sin crear vectores ni arreglos por caja en cada cuadro).
      const xy = this._cornersXY;
      const us = [box.u1, box.u2, box.u2, box.u1];
      const vs = [box.v1, box.v1, box.v2, box.v2];
      for (let c = 0; c < 4; c++) {
        const corner = point(us[c], vs[c]);
        xy[c * 2] = corner.x;
        xy[c * 2 + 1] = corner.y;
      }
      const vertex = (x: number, y: number) => {
        const o = k * 3;
        this._positions[o] = x;
        this._positions[o + 1] = y;
        this._positions[o + 2] = z;
        this._colors[o] = this._color.r;
        this._colors[o + 1] = this._color.g;
        this._colors[o + 2] = this._color.b;
        k++;
      };
      if (box.interpolated) {
        // Estimada (el jugador no se vio; tapado o perdido): solo las esquinas, así no se
        // confunde con una detección aunque quede sobre el compañero que lo tapa.
        for (let c = 0; c < 4; c++) {
          for (const n of [(c + 1) % 4, (c + 3) % 4]) {
            const x = xy[c * 2];
            const y = xy[c * 2 + 1];
            vertex(x, y);
            vertex(x + (xy[n * 2] - x) * CornerFraction, y + (xy[n * 2 + 1] - y) * CornerFraction);
          }
        }
      } else {
        for (let e = 0; e < 4; e++) {
          for (const c of [e, (e + 1) % 4]) vertex(xy[c * 2], xy[c * 2 + 1]);
        }
      }
      let label = this._labels.get(box.id);
      if (!label) {
        label = createLabelText(this._textFactory, box.label, box.color, 0.018);
        label.renderOrder = 991;
        label.frustumCulled = false;
        // La cámara 2D tiene la Y hacia abajo: sin este giro los números salían de cabeza
        // (como Metrica y TextRenderer, que giran 180° en X).
        label.rotation.x = Math.PI;
        (label.material as THREE.Material).side = THREE.DoubleSide;
        (label.material as THREE.Material).depthTest = false;
        this._labels.set(box.id, label);
        this._group.add(label);
        // Los números se preparan aparte: en pausa no saldrían hasta el siguiente repintado.
        label.sync(() => this._onReady());
      }
      if (label.text !== box.label) label.text = box.label;
      if (label.color !== box.color) label.color = box.color;
      const top = point((box.u1 + box.u2) / 2, box.v1);
      // Un poco por encima de la caja (en la imagen, «arriba» es v menor).
      const above = point((box.u1 + box.u2) / 2, box.v1 - 0.012);
      label.position.set(above.x, above.y, top.z);
      label.visible = true;
      used.add(box.id);
      this._labelIdle.set(box.id, 0);
    }
    for (const [id, label] of this._labels) {
      if (used.has(id)) continue;
      label.visible = false;
      // Antes quedaban todas para siempre: en un partido largo, cientos de textos
      // ocultos que three.js seguía recorriendo.
      const idle = (this._labelIdle.get(id) ?? 0) + 1;
      if (idle >= LabelReleaseUpdates) {
        this._releaseLabel(id, label);
      } else {
        this._labelIdle.set(id, idle);
      }
    }
    const geometry = this._lines.geometry;
    geometry.setDrawRange(0, k);
    geometry.attributes['position'].needsUpdate = true;
    geometry.attributes['color'].needsUpdate = true;
    // Sin computeBoundingSphere: las líneas no se recortan por la vista (frustumCulled = false).
    return true;
  }

  /**
   * El jugador cuya caja contiene ese punto de la imagen (0..1); si hay varias, la más chica.
   * `reach`: si no cae en ninguna, la más cercana dentro de ese margen.
   */
  trackAt(u: number, v: number, reach: { u: number; v: number } | null = null): number | null {
    const pad = 0.004;
    let best: PlayerTrackBox | null = null;
    for (const b of this._last) {
      if (u < b.u1 - pad || u > b.u2 + pad || v < b.v1 - pad || v > b.v2 + pad) continue;
      if (!best || (b.u2 - b.u1) * (b.v2 - b.v1) < (best.u2 - best.u1) * (best.v2 - best.v1)) best = b;
    }
    if (best || !reach || !(reach.u > 0) || !(reach.v > 0)) return best?.id ?? null;
    let nearest = 1;
    for (const b of this._last) {
      const away = Math.hypot(Math.max(b.u1 - u, 0, u - b.u2) / reach.u, Math.max(b.v1 - v, 0, v - b.v2) / reach.v);
      if (away <= nearest) {
        nearest = away;
        best = b;
      }
    }
    return best?.id ?? null;
  }

  private _releaseLabel(id: number, label: TextMeshLike): void {
    label.removeFromParent();
    (label as unknown as { dispose?: () => void }).dispose?.();
    this._labels.delete(id);
    this._labelIdle.delete(id);
  }

  private _hideAll(): void {
    this._last = [];
    this._lines.geometry.setDrawRange(0, 0);
    for (const label of this._labels.values()) label.visible = false;
  }

  destroy(): void {
    this._group.removeFromParent();
    this._lines.geometry.dispose();
    this._lines.material.dispose();
    for (const label of this._labels.values()) {
      label.removeFromParent();
      (label as unknown as { dispose?: () => void }).dispose?.();
    }
    this._labels.clear();
    this._labelIdle.clear();
  }
}
