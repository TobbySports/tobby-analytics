import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { VideoRenderer } from '../media/video.renderer';
import type { TextMeshLike } from '../text/text-mesh';
import { PlayerTracksOverlay, type PlayerTrackBox } from './player-tracks.overlay';

function fakeText(): TextMeshLike {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()) as unknown as TextMeshLike;
  Object.assign(mesh, { text: '', fontSize: 0.05, anchorX: 'center', anchorY: 'middle', color: '#fff' });
  mesh.sync = (callback?: () => void) => callback?.();
  mesh.dispose = () => {};
  return mesh;
}

const box = (id: number, interpolated: boolean): PlayerTrackBox => ({ id, u1: 0.1, v1: 0.1, u2: 0.2, v2: 0.3, color: '#ff0000', interpolated, review: false, label: String(id) });

function drawn(boxes: PlayerTrackBox[]): { vertices: number; positions: Float32Array } {
  const overlay = new PlayerTracksOverlay({ boxesAt: () => boxes }, fakeText);
  const parent = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
  parent.add(mesh);
  overlay.update({ mesh } as unknown as VideoRenderer, 'm', { currentTime: 0 } as HTMLVideoElement);
  const lines = parent.children.find((c) => c.name === 'player-tracks-overlay')!.children[0] as THREE.LineSegments;
  return { vertices: lines.geometry.drawRange.count, positions: lines.geometry.attributes['position'].array as Float32Array };
}

describe('cajas del tracking', () => {
  it('usa el tiempo del cuadro que se ve, no el reloj del <video> (al arrancar va atrasado)', () => {
    const asked: number[] = [];
    const overlay = new PlayerTracksOverlay({ boxesAt: (_id, seconds) => (asked.push(seconds), []) }, fakeText);
    const mesh = new THREE.Mesh();
    new THREE.Group().add(mesh);
    overlay.update({ mesh, displayedSeconds: 10.8 } as unknown as VideoRenderer, 'm', { currentTime: 10 } as HTMLVideoElement);
    expect(asked).toEqual([10.8]);
  });

  it('con croma va encima del recorte: si no, tapa los números que caen sobre la publicidad', () => {
    const overlay = new PlayerTracksOverlay({ boxesAt: () => [box(4, false)] }, fakeText);
    const [image, chroma, mesh] = [new THREE.Group(), new THREE.Group(), new THREE.Mesh()];
    image.position.x = 0.25;
    image.add(mesh);
    const at = (over: THREE.Group | null) => {
      overlay.update({ mesh } as unknown as VideoRenderer, 'm', { currentTime: 0 } as HTMLVideoElement, over);
      const group = (over ?? image).children.find((child) => child.name === 'player-tracks-overlay')!;
      return group.children[1].getWorldPosition(new THREE.Vector3()).toArray().map((value) => +value.toFixed(5));
    };
    const place = at(null);
    expect(at(chroma)).toEqual(place);
    expect(image.children).toEqual([mesh]);
    expect(at(null)).toEqual(place);
  });

  it('con margen, un clic al lado del recuadro cuenta como ese jugador', () => {
    const overlay = new PlayerTracksOverlay({ boxesAt: () => [box(1, false), { ...box(2, false), u1: 0.24, u2: 0.3 }] }, fakeText);
    const mesh = new THREE.Mesh();
    new THREE.Group().add(mesh);
    overlay.update({ mesh } as unknown as VideoRenderer, 'm', { currentTime: 0 } as HTMLVideoElement);
    const reach = { u: 0.03, v: 0.05 };
    expect([overlay.trackAt(0.15, 0.2), overlay.trackAt(0.21, 0.2), overlay.trackAt(0.15, 0.33)]).toEqual([1, null, null]);
    expect([overlay.trackAt(0.21, 0.2, reach), overlay.trackAt(0.23, 0.2, reach), overlay.trackAt(0.15, 0.33, reach), overlay.trackAt(0.5, 0.2, reach)]).toEqual([1, 2, 1, null]);
  });

  it('una caja detectada es un rectángulo (4 lados)', () => {
    expect(drawn([box(1, false)]).vertices).toBe(8);
  });

  it('una caja estimada (sin detección) son solo las esquinas, para no confundirla', () => {
    const { vertices, positions } = drawn([box(1, true)]);
    expect(vertices).toBe(16);
    // Cada trazo sale de una esquina y mide menos de un tercio del lado.
    const p = (i: number) => new THREE.Vector2(positions[i * 3], positions[i * 3 + 1]);
    const width = 0.1;
    expect(p(0).distanceTo(p(1))).toBeCloseTo(width * 0.28, 5);
    // Con muchas cajas estimadas no se pasa del espacio reservado.
    expect(drawn(Array.from({ length: 64 }, (_, i) => box(i, true))).vertices).toBe(64 * 16);
  });
});
