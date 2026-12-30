import { Observable, Subject } from 'rxjs';
import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { FieldRadarCamera, FieldRadarOptions } from '../../../factories/rendering/field-options.factory';
import { Visibility3dAnnotationsType } from '../../../models/rendering/field-radar-options.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { cssAlpha, cssToThreeColor, getContrastColor } from '../../../utils/color.utils';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import type { RenderingContext } from '../base-object.renderer';
import { RendererUserData, RenderingType, SceneUserData } from '../rendering.model';
import { createLabelText, createTroikaText, TextMeshLike } from '../text/text-mesh';
import { BaseFieldRenderer } from './base-field.renderer';


/** Grosor del borde de los jugadores en el radar, en píxeles de la interfaz. */
const RadarBorderPixels = 2.0;
/** Un jugador que puede aparecer en el radar. */
export interface RadarTrack {
  trackId: string;
  /** 0 = equipo A, 1 = equipo B, otro = equipo C (arbitros, etc.). */
  teamIndex: number;
  number: number;
  /** Orden de dibujo (los de orden mayor quedan encima). */
  order: number;
}

/**
 * De donde salen los jugadores y el balon (posiciones normalizadas a la
 * cancha por frame). Lo implementa el tracking; sin fuente el radar muestra
 * solo la cancha.
 */
export interface RadarTrackSource {
  tracks(): readonly RadarTrack[];
  position(trackId: string, frame: number): [number, number] | null;
  ball(frame: number): [number, number] | null;
}

const MinScale = 0.000001;
/** Evita que dos cilindros a la misma altura parpadeen (z-fighting). */
const DiffHeight = 0.00005;

/**
 * three.js pinta dos veces (y vuelve a preparar) cada material transparente de doble cara.
 * Basta una si es opaco (lo de atrás queda tapado) o si es un disco plano, que aquí es el que no escribe
 * profundidad (sus dos caras son del mismo color). Un cilindro translúcido necesita las dos.
 */
function onePassWhenPossible<T extends THREE.Material>(material: T): T {
  material.onBeforeRender = () => {
    const onePass = material.opacity >= 1 || !material.depthWrite;
    if (material.forceSinglePass !== onePass) {
      material.forceSinglePass = onePass;
      material.needsUpdate = true;
    }
  };
  return material;
}

/**
 * Radar: la cancha vista desde arriba (o con una camara virtual en
 * perspectiva) con fondo, jugadores y balon. Vive en una escena propia. Las
 * anotaciones 3D del video pueden verse tambien dentro del radar, solo ahi o
 * solo en el video.
 */
export class FieldRadarRenderer extends BaseFieldRenderer<FieldRadarOptions> {
  private readonly _scene: THREE.Scene;
  private readonly _camera3d = new THREE.PerspectiveCamera(54.0, 16 / 9, 0.01, 100.0);
  private readonly _cameraUpdated$ = new Subject<void>();
  private _trackSource: RadarTrackSource | null = null;
  private _backgroundMesh = new THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhongMaterial>(new THREE.BufferGeometry(), onePassWhenPossible(new THREE.MeshPhongMaterial({ transparent: true, side: THREE.DoubleSide })));
  private _playerGeometry = new THREE.CylinderGeometry();
  private readonly _teamMaterials: THREE.MeshPhongMaterial[];
  private readonly _borderMaterials: LineMaterial[];
  private readonly _borderGeometry: LineGeometry;
  private readonly _playerMeshes = new Map<string, THREE.Mesh>();
  private readonly _numberMeshes = new Map<string, TextMeshLike>();
  private readonly _numberTeams = new Map<string, number>();
  private _ballMesh: THREE.Mesh | null = null;
  private readonly _borrowed = new Map<THREE.Object3D, THREE.Scene>();
  private readonly _onOrderPreStage = () => {
    if (this.options.visibility3dAnnotations.selected === Visibility3dAnnotationsType.RadarOnly) {
      this._returnBorrowed();
      this._borrow3dAnnotations();
      // Al devolverlos recuperan su opacidad: sin esto saltarían al 100 % con el radar a medio desvanecer.
      this.propagateOpacity();
    }
  };

  constructor(context: RenderingContext, rendererId: string, options: FieldRadarOptions, type = VideoComponentType.FieldRadar, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this._scene = this.renderEngine.createScene(this.is3d, false, this.storageType, true);
    // Camara espejada en X con Z hacia arriba: asi la cancha no sale invertida.
    this._camera3d.name = 'camera-3d-radar';
    this._camera3d.scale.x = -1.0;
    this._camera3d.up.set(0.0, 0.0, 1.0);
    this._camera3d.matrixAutoUpdate = false;
    this._camera3d.matrixWorldAutoUpdate = false;
    this._camera3d.aspect = this.renderEngine.getAspectRatio();
    const teamMaterial = new THREE.MeshPhongMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: options.playerHeight.value > 0.0 });
    this._teamMaterials = [teamMaterial, teamMaterial.clone(), teamMaterial.clone()].map(onePassWhenPossible);
    const border = new THREE.Shape().arc(0.0, 0.01, 1.0, 0.0, Math.PI * 2.0, false);
    this._borderGeometry = new LineGeometry().setPositions(border.getPoints(64).flatMap((p) => [p.x, p.y, 0]));
    const borderMaterial = this.lineContinuousMaterial.clone();
    borderMaterial.linewidth = RadarBorderPixels * this.renderEngine.getDisplayScale();
    borderMaterial.depthTest = true;
    this._borderMaterials = [borderMaterial, borderMaterial.clone(), borderMaterial.clone()];

    this.setBackgroundColor(options.backgroundColor.color);
    this.setTeamColor(0, options.teamAColor.color);
    this.setTeamColor(1, options.teamBColor.color);
    this.setTeamColor(2, options.teamCColor.color);
    this.setUseCamera3d(options.useCamera3d.checked);
    this.setCamera3d(options.camera3d);
    this.setVisibility3dAnnotations(options.visibility3dAnnotations.selected);
    this._createMeshes();
    this.setTrackSource(context.radarTrackSource ?? null);
    this.renderEngine.on('orderPreStage', this._onOrderPreStage);
  }

  get scene(): THREE.Scene {
    return this._scene;
  }
  get camera3d(): THREE.PerspectiveCamera {
    return this._camera3d;
  }
  get camera3dUpdated$(): Observable<void> {
    return this._cameraUpdated$.asObservable();
  }
  get backgroundMesh(): THREE.Mesh {
    return this._backgroundMesh;
  }
  get playerMeshes(): ReadonlyMap<string, THREE.Mesh> {
    return this._playerMeshes;
  }
  get ballMesh(): THREE.Mesh | null {
    return this._ballMesh;
  }

  /** Conecta (o desconecta) los jugadores y el balon. */
  setTrackSource(source: RadarTrackSource | null): void {
    this._trackSource = source;
    this._createPlayerMeshes();
    this._createBallMesh();
    this.markUpdateAsDirty();
    this.markRenderAsDirty();
  }

  setBackgroundColor(color: string): void {
    this._backgroundMesh.material.color.set(cssToThreeColor(color));
    this._backgroundMesh.material.opacity = cssAlpha(color) * this.opacity;
    this.markRenderAsDirty();
  }

  setBackgroundPadding(padding: number): void {
    this.options = { ...this.options, backgroundPadding: { value: padding } };
    this._updateBackgroundMesh();
    this.markRenderAsDirty();
  }

  setShowPlayers(show: boolean): void {
    this.options = { ...this.options, showPlayers: { checked: show } };
    this._createPlayerMeshes();
    this.markUpdateAsDirty();
    this.markRenderAsDirty();
  }

  setShowNumbers(show: boolean): void {
    this.options = { ...this.options, showNumbers: { checked: show } };
    this._createPlayerMeshes();
    this.markUpdateAsDirty();
    this.markRenderAsDirty();
  }

  setPlayerRadius(radius: number): void {
    this._playerMeshes.forEach((mesh) => mesh.scale.set(radius, radius, mesh.scale.z));
    this.markRenderAsDirty();
  }

  /** Altura de los cilindros; en 0 son discos planos (sin escribir profundidad). */
  setPlayerHeight(height: number): void {
    let index = 1;
    this._playerMeshes.forEach((mesh) => {
      mesh.scale.z = height > 0.0 ? height + index * DiffHeight : MinScale;
      index += 1;
    });
    this._teamMaterials.forEach((material) => (material.depthWrite = height > 0.0));
    this.markRenderAsDirty();
  }

  /** Color de un equipo: el cilindro, su borde (contraste) y sus numeros. */
  setTeamColor(teamIndex: number, color: string): void {
    const index = Math.min(2, Math.max(0, teamIndex));
    const alpha = cssAlpha(color) * this.opacity;
    this._teamMaterials[index].color.set(cssToThreeColor(color));
    this._teamMaterials[index].opacity = alpha;
    this._borderMaterials[index].color.set(cssToThreeColor(getContrastColor(color)));
    this._borderMaterials[index].opacity = alpha;
    this._updateTeamNumbers(index, color);
    this.markRenderAsDirty();
  }

  setShowBall(show: boolean): void {
    this.options = { ...this.options, showBall: { checked: show } };
    this._createBallMesh();
    this.markUpdateAsDirty();
    this.markRenderAsDirty();
  }

  setBallRadius(radius: number): void {
    this._ballMesh?.scale.set(radius, radius, this._ballMesh.scale.z);
    this.markRenderAsDirty();
  }

  setBallHeight(height: number): void {
    if (this._ballMesh) {
      this._ballMesh.scale.z = height;
    }
    this.markRenderAsDirty();
  }

  /**
   * En 3D: cámara virtual propia o la del video. Sin cámara propia la escena no fija
   * ninguna y el motor usa la cámara activa en cada cuadro (la calibrada si hay): así el
   * «Radar de Campo 3D» queda sobre la cancha del video. Antes quedaba fija la cámara
   * genérica y los jugadores se dibujaban fuera de la vista.
   */
  setUseCamera3d(use: boolean): void {
    const data = this._scene.userData as SceneUserData;
    data.camera = this.is3d && use ? this._camera3d : undefined;
    this.markRenderAsDirty();
  }

  /** Posicion, punto de mira y lente de la camara virtual. */
  setCamera3d(camera: FieldRadarCamera): void {
    this._camera3d.fov = camera.fov.value;
    this._camera3d.near = camera.near.value;
    this._camera3d.far = camera.far.value;
    this._camera3d.updateProjectionMatrix();
    // Sin actualizacion automatica: se compone la matriz a mano.
    const offset = this._cameraOffset();
    this._cameraKey = JSON.stringify(offset);
    this._camera3d.position.set(camera.position.x.value + offset[0], camera.position.y.value + offset[1], camera.position.z.value + offset[2]);
    this._camera3d.updateMatrix();
    this._camera3d.matrixWorld.copy(this._camera3d.matrix);
    this._camera3d.lookAt(camera.lookAt.x.value, camera.lookAt.y.value, camera.lookAt.z.value);
    this._camera3d.updateMatrix();
    this._camera3d.matrixWorld.copy(this._camera3d.matrix);
    this._camera3d.matrixWorldInverse.copy(this._camera3d.matrixWorld).invert();
    this._cameraUpdated$.next();
    this.markRenderAsDirty();
  }

  /**
   * Donde se ven las anotaciones 3D: en el video y en el radar (se prestan al
   * radar solo mientras se dibuja), solo en el radar o solo en el video.
   */
  setVisibility3dAnnotations(visibility: Visibility3dAnnotationsType): void {
    this.options = { ...this.options, visibility3dAnnotations: { selected: visibility } };
    if (visibility === Visibility3dAnnotationsType.VideoAndRadar) {
      this._scene.onBeforeRender = () => {
        // Oculto no hay dónde mostrarlos, y moverlos en cada cuadro frenaba la reproducción.
        if (this.rootGroupObject.visible) this._borrow3dAnnotations();
      };
      this._scene.onAfterRender = () => this._returnBorrowed();
    } else {
      this._scene.onBeforeRender = () => {};
      this._scene.onAfterRender = () => {};
    }
    this._returnBorrowed();
    // Al construirlo aún no se conoce su padre: tomaría como hermano al grupo que lo contiene
    // y cada uno quedaría dentro del otro (bucle infinito). Se toman al ordenar las escenas.
    if (visibility === Visibility3dAnnotationsType.RadarOnly && this.isReady) {
      this._borrow3dAnnotations();
    }
    this.markOrderAsDirty();
    this.markRenderAsDirty();
  }

  protected override onCreate(): void {
    this._scene.add(this.rootGroupObject);
    this.renderEngine.addExternalScene(this._scene);
  }

  protected override onUpdate(timeCode: ReadonlyTimeCode | null): void {
    this._updatePositions(timeCode?.frameCount ?? 0);
    // Transición 'cameraPosition' (como la referencia): la cámara se corre progreso × desplazamiento.
    if (JSON.stringify(this._cameraOffset()) !== this._cameraKey) this.setCamera3d(this.options.camera3d);
  }

  private _cameraKey = '[0,0,0]';

  /** Lo que la transición de cámara suma a la posición de la cámara virtual. */
  private _cameraOffset(): [number, number, number] {
    const animation = this.animationDatas['cameraPosition'];
    const data = animation?.data as { x?: { value: number }; y?: { value: number }; z?: { value: number } } | undefined;
    const t = animation?.progress ?? 0;
    return [t * (data?.x?.value ?? 0), t * (data?.y?.value ?? 0), t * (data?.z?.value ?? 0)];
  }

  protected override onFieldChanged(): void {
    this._destroyMeshes();
    this._createMeshes();
  }

  protected override onOpacity(opacity: number): void {
    super.onOpacity(opacity);
    this.setBackgroundColor(this.options.backgroundColor.color);
    this.setTeamColor(0, this.options.teamAColor.color);
    this.setTeamColor(1, this.options.teamBColor.color);
    this.setTeamColor(2, this.options.teamCColor.color);
  }

  protected override onResize(width: number, height: number): void {
    super.onResize(width, height);
    this._borderMaterials.forEach((material) => {
      material.resolution.set(width, height);
      material.linewidth = RadarBorderPixels * this.renderEngine.getDisplayScale();
    });
    this._camera3d.aspect = height > 0 ? width / height : 1;
    this._camera3d.updateProjectionMatrix();
    this._updatePositions(this.context.timeCode?.frameCount ?? 0);
  }

  protected override onDestroy(): void {
    this.renderEngine.off('orderPreStage', this._onOrderPreStage);
    this._returnBorrowed();
    this._destroyMeshes();
    super.onDestroy();
    this._backgroundMesh.geometry.dispose();
    this._backgroundMesh.material.dispose();
    this._playerGeometry.dispose();
    this._teamMaterials.forEach((m) => m.dispose());
    this._borderGeometry.dispose();
    this._borderMaterials.forEach((m) => m.dispose());
    this._cameraUpdated$.complete();
    this.renderEngine.removeExternalScene(this._scene);
  }

  // -- Mallas ----------------------------------------------------------------

  private _createMeshes(): void {
    this.createFieldObjects(this.groupObject);
    this._updateBackgroundMesh();
    this.addMesh(this._backgroundMesh, 'background', true, false, this.groupObject);
    this._createPlayerMeshes();
    this._createBallMesh();
    this._updatePositions(this.context.timeCode?.frameCount ?? 0);
  }

  private _destroyMeshes(): void {
    this._destroyBallMesh();
    this._destroyPlayerMeshes();
    if (this._backgroundMesh.parent) {
      this.removeMesh(this._backgroundMesh);
    }
    this.destroyFieldObjects();
  }

  /** Fondo con bordes redondeados apenas detras de la cancha (con margen). */
  private _updateBackgroundMesh(): void {
    const width = 1.0;
    const height = width * this.fieldModel.fieldAspectRatioInv;
    const padding = this.options.backgroundPadding.value;
    const shape = new THREE.Shape()
      .moveTo(0, 0)
      .lineTo(0, height + padding)
      .lineTo(width + padding, height + padding)
      .lineTo(width + padding, 0)
      .lineTo(0, 0);
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: -0.01, bevelEnabled: true, bevelSegments: 2, steps: 2, bevelSize: 0.0025, bevelThickness: 0.0025 });
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    this._backgroundMesh.geometry.dispose();
    this._backgroundMesh.geometry = geometry;
    this._backgroundMesh.position.set(-0.5 * padding, -0.5 * padding, 0.0);
  }

  /** Cilindro unitario parado sobre la cancha (hacia el espectador en 2D). */
  private _createCylinder(): THREE.CylinderGeometry {
    const geometry = new THREE.CylinderGeometry(1.0, 1.0, 1.0, 32);
    geometry.applyMatrix4(new THREE.Matrix4().makeTranslation(0.0, this.is3d ? 0.5 : -0.5, 0.0));
    geometry.applyMatrix4(new THREE.Matrix4().makeRotationX(this.is3d ? Math.PI * 0.5 : -Math.PI * 0.5));
    return geometry;
  }

  private _createPlayerMeshes(): void {
    this._destroyPlayerMeshes();
    if (!this.options.showPlayers.checked || !this._trackSource) {
      return;
    }
    this._playerGeometry.dispose();
    this._playerGeometry = this._createCylinder();
    const radius = this.options.playerRadius.value;
    const height = this.options.playerHeight.value;
    for (const track of this._trackSource.tracks()) {
      const team = track.teamIndex === 0 ? 0 : track.teamIndex === 1 ? 1 : 2;
      const mesh = new THREE.Mesh(this._playerGeometry, this._teamMaterials[team]);
      mesh.renderOrder = track.order * 10;
      mesh.scale.set(radius, radius, height > 0.0 ? height + (track.order + 1) * DiffHeight : MinScale);
      mesh.visible = false;
      this.addMesh(mesh, `player-${track.trackId}`, false, false, this.groupObject);
      this._playerMeshes.set(track.trackId, mesh);

      const border = new Line2(this._borderGeometry, this._borderMaterials[team]);
      border.renderOrder = mesh.renderOrder + 1;
      border.position.set(0.0, 0.0, 1.0);
      this.addMesh(border, `border-${track.trackId}`, false, false, mesh);

      if (this.options.showNumbers.checked) {
        // Color que contrasta con el del equipo; tamano relativo al cilindro.
        const color = getContrastColor(`#${this._teamMaterials[team].color.getHexString()}`);
        const number = createLabelText(this.context.createTextMesh ?? createTroikaText, track.number.toFixed(0), cssToThreeColor(color), 1.3);
        number.fillOpacity = this._teamMaterials[team].opacity;
        number.renderOrder = mesh.renderOrder + 2;
        // Algo adelante del cilindro para que no parpadee contra el.
        number.depthOffset = -0.02;
        // Girado en X porque el cilindro esta acostado.
        number.rotation.x = Math.PI;
        number.position.set(0.0, 0.0, 1.0);
        this.addMesh(number, `number-${track.trackId}`, false, false, mesh);
        this._numberMeshes.set(track.trackId, number);
        this._numberTeams.set(track.trackId, team);
        number.sync(() => this.markRenderAsDirty());
      }
    }
  }

  private _destroyPlayerMeshes(): void {
    this._playerMeshes.forEach((mesh) => this.removeMesh(mesh));
    this._numberMeshes.forEach((number) => number.dispose());
    this._playerMeshes.clear();
    this._numberMeshes.clear();
    this._numberTeams.clear();
  }

  /** Dorsales de un equipo: color de contraste y transparencia del equipo. */
  private _updateTeamNumbers(team: number, color: string): void {
    for (const [trackId, number] of this._numberMeshes) {
      if (this._numberTeams.get(trackId) !== team) {
        continue;
      }
      number.color = cssToThreeColor(getContrastColor(color));
      number.fillOpacity = cssAlpha(color) * this.opacity;
      number.sync(() => this.markRenderAsDirty());
    }
  }

  private _createBallMesh(): void {
    this._destroyBallMesh();
    if (!this.options.showBall.checked || !this._trackSource) {
      return;
    }
    const mesh = new THREE.Mesh(this._createCylinder(), onePassWhenPossible(new THREE.MeshPhongMaterial({ color: '#ffffff', opacity: this.opacity, transparent: true, side: THREE.DoubleSide })));
    mesh.scale.set(this.options.ballRadius.value, this.options.ballRadius.value, this.options.ballHeight.value);
    mesh.visible = false;
    this._ballMesh = mesh;
    this.addMesh(mesh, 'ball', false, false, this.groupObject);
  }

  private _destroyBallMesh(): void {
    if (!this._ballMesh) {
      return;
    }
    this.removeMesh(this._ballMesh);
    this._ballMesh.geometry.dispose();
    (this._ballMesh.material as THREE.Material).dispose();
    this._ballMesh = null;
  }

  /** Escala de la cancha y posicion de jugadores y balon en ese frame. */
  private _updatePositions(frame: number): void {
    // En 2D la cancha ocupa el alto del lienzo (largo = proporcion de la cancha).
    const scale = this.is3d ? 1.0 : this.fieldModel.fieldAspectRatio;
    this.groupObject.scale.set(scale, scale, 1);
    const anchor = this.options.anchorPointVisualization;
    this.updateAnchorPoint(anchor.x.value, anchor.y.value, anchor.z.value);
    const source = this._trackSource;
    for (const [trackId, mesh] of this._playerMeshes) {
      const position = source?.position(trackId, frame) ?? null;
      mesh.visible = !!position;
      if (position) {
        mesh.position.set(position[0], position[1], 0.0);
      }
    }
    if (this._ballMesh) {
      const ball = source?.ball(frame) ?? null;
      this._ballMesh.visible = !!ball;
      if (ball) {
        this._ballMesh.position.set(ball[0], ball[1], 0.0);
      }
    }
  }

  // -- Anotaciones 3D prestadas --------------------------------------------------

  /** Mueve al radar las anotaciones 3D hermanas (mismo padre) de las otras escenas. */
  private _borrow3dAnnotations(): void {
    for (const scene of this.renderEngine.scenes) {
      const data = scene.userData as SceneUserData;
      if (!data.is3d || data.isExternal || scene === this._scene) {
        continue;
      }
      for (const child of [...scene.children]) {
        const childData = child.userData as RendererUserData;
        if (child === this.rootGroupObject || child instanceof THREE.Light || childData.isEdition || (childData.parentId ?? null) !== this.parentId) {
          continue;
        }
        this._borrowed.set(child, scene);
        this.groupObject.add(child);
      }
    }
    this.groupObject.updateWorldMatrix(false, true);
  }

  /** Devuelve lo prestado a su escena (y la escena al motor si se habia quitado). */
  private _returnBorrowed(): void {
    for (const [object, scene] of this._borrowed) {
      if (object.parent === this.groupObject) {
        scene.add(object);
        const data = object.userData as RendererUserData;
        const renderer = data.rendererId ? (this.renderEngine.getRendererObject(data.rendererId, data.rendererType) as unknown as { updateAncestorsOpacity?: (o: number) => void } | null) : null;
        renderer?.updateAncestorsOpacity?.(1.0);
      }
      this.renderEngine.ensureScene(scene);
      scene.updateWorldMatrix(false, true);
    }
    this._borrowed.clear();
  }
}
