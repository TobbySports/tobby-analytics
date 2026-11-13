import * as THREE from 'three';

/**
 * Caja que rodea objetos medida respecto de un objeto raiz y "aplastada"
 * contra el suelo (Z = 0): sirve para ajustar un contenedor a lo que tiene
 * adentro sin que la altura de los hijos lo deforme.
 */
export class FlatBoundingBox extends THREE.Box3 {
  private readonly _box = new THREE.Box3();

  expandByObjectRelativeTo(object: THREE.Object3D, root: THREE.Object3D): this {
    object.updateWorldMatrix(false, false);
    const geometry = (object as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!geometry) {
      return this;
    }
    if (!geometry.boundingBox) {
      geometry.computeBoundingBox();
    }
    if (!geometry.boundingBox) {
      return this;
    }
    this._box.copy(geometry.boundingBox);
    this._box.min.z = 0.0;
    this._box.max.z = 0.0;
    const rootInverse = root.matrix.clone().invert();
    this._box.applyMatrix4(object.matrixWorld.clone().premultiply(rootInverse));
    this.union(this._box);
    return this;
  }
}
