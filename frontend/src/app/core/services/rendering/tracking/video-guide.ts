import type * as THREE from 'three';

/**
 * Pega una guía (líneas de calibración, puntos a mano, recuadros de jugadores) a la imagen del
 * video. Con croma va encima del recorte: ahí se vuelve a pintar todo lo que no es césped, y la
 * tapaba justo donde importa, sobre la pintura blanca y la publicidad. `home` es su sitio sin
 * croma y `over` la raíz del recorte, que va en coordenadas del lienzo. Devuelve si se movió.
 */
export function placeVideoGuide(guide: THREE.Object3D, home: THREE.Object3D, over: THREE.Object3D | null): boolean {
  const parent = over ?? home;
  const changed = guide.parent !== parent;
  if (changed) parent.add(guide);
  guide.matrixAutoUpdate = !over;
  if (!over) return changed;
  home.updateWorldMatrix(true, false);
  if (!changed && guide.matrix.equals(home.matrixWorld)) return false;
  guide.matrix.copy(home.matrixWorld);
  guide.matrixWorldNeedsUpdate = true;
  return true;
}
