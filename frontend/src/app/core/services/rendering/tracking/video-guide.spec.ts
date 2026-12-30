import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { placeVideoGuide } from './video-guide';

/** La imagen del video en el lienzo: corrida y estirada, dentro de un grupo que también se mueve. */
function scene() {
  const parent = new THREE.Group();
  const image = new THREE.Mesh();
  parent.position.set(0.2, 0.1, 0);
  image.position.set(0.5, 0.3, 0);
  image.scale.set(1.6, 0.9, 1);
  parent.add(image);
  const guide = new THREE.Object3D();
  const at = () => guide.localToWorld(new THREE.Vector3(0.5, -0.5, 0)).toArray().map((value) => +value.toFixed(6));
  return { parent, image, guide, at, chroma: new THREE.Group() };
}

describe('guías sobre la imagen del video', () => {
  it('sin croma cuelga de la imagen', () => {
    const { image, guide, at } = scene();
    expect(placeVideoGuide(guide, image, null)).toBe(true);
    expect(placeVideoGuide(guide, image, null)).toBe(false);
    expect(guide.parent).toBe(image);
    expect(at()).toEqual([1.5, -0.05, 0]);
  });

  it('con croma cuelga del recorte, en el mismo sitio, y sigue a la imagen', () => {
    const { parent, image, guide, at, chroma } = scene();
    placeVideoGuide(guide, image, null);
    expect(placeVideoGuide(guide, image, chroma)).toBe(true);
    expect(guide.parent).toBe(chroma);
    expect(at()).toEqual([1.5, -0.05, 0]);
    // Quieta no obliga a redibujar.
    expect(placeVideoGuide(guide, image, chroma)).toBe(false);
    parent.position.x = 0;
    expect(placeVideoGuide(guide, image, chroma)).toBe(true);
    expect(at()).toEqual([1.3, -0.05, 0]);
  });

  it('al quitar el croma vuelve a la imagen sin arrastrar su posición', () => {
    const { image, guide, at, chroma } = scene();
    placeVideoGuide(guide, image, chroma);
    expect(placeVideoGuide(guide, image, null)).toBe(true);
    expect(guide.parent).toBe(image);
    expect(at()).toEqual([1.5, -0.05, 0]);
  });
});
