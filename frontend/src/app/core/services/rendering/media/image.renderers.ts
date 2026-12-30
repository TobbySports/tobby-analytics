import { Subscription } from 'rxjs';
import * as THREE from 'three';
import { AnnotationBaseRendererOptions, createAnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import type { ColorField, ValueField } from '../../../factories/rendering/controlled-value.model';
import { createFieldRadarOptions, defaultFieldSettings, FieldRadarCamera, FieldSettings } from '../../../factories/rendering/field-options.factory';
import { Visibility3dAnnotationsType } from '../../../models/rendering/field-radar-options.model';
import type { SpriteOrientationType } from '../../../models/rendering/sprite.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { cssAlpha, cssToThreeColor } from '../../../utils/color.utils';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import type { RendererAnimation } from '../animations/renderer-animation-engine';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { fitMediaInCanvas } from '../camera.utils';
import { FieldRadarRenderer } from '../fields/field-radar.renderer';
import { InputOrder, RenderingType } from '../rendering.model';

/** La camara 2D tiene la Y hacia abajo: las imagenes se cargan sin invertir. */
function prepareTexture(texture: THREE.Texture): THREE.Texture {
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function imageAspect(texture: THREE.Texture): number {
  const image = texture.image as { width?: number; height?: number } | undefined;
  return image?.width && image?.height ? image.width / image.height : 1;
}

/**
 * Plano con una imagen del disco que entra entera y centrada. La carga es
 * asincrona: hasta que llega, el renderer no marca sus recursos como listos.
 */
class ImagePlane {
  readonly mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false }));
  private _path = '';
  private _loading = 0;
  private _failed = false;

  constructor(private readonly _owner: BaseObjectRenderer<any>) {
    this.mesh.visible = false;
  }

  get material(): THREE.MeshBasicMaterial {
    return this.mesh.material;
  }

  /** Carga la imagen (vacio = sin imagen); `onReady` cuando termina, con `false` si no se pudo. */
  async setPath(path: string, onReady: (loaded: boolean) => void): Promise<void> {
    if (path === this._path) {
      onReady(!this._failed);
      return;
    }
    this._path = path;
    this._failed = false;
    const id = ++this._loading;
    this.material.map?.dispose();
    this.material.map = null;
    this.mesh.visible = false;
    if (!path || !this._owner.context.loadImageTexture) {
      onReady(true);
      return;
    }
    let texture: THREE.Texture | null = null;
    let failed = false;
    try {
      texture = await this._owner.context.loadImageTexture(path);
    } catch (error) {
      failed = true;
      console.warn(`No se pudo cargar la imagen '${path}'`, error);
    }
    if (id !== this._loading) {
      texture?.dispose();
      return;
    }
    if (texture) {
      this.material.map = prepareTexture(texture);
      this.material.needsUpdate = true;
      this.mesh.visible = true;
    }
    this._failed = failed;
    onReady(!failed);
    this._owner.markRenderAsDirty();
  }

  /** Carga otra vez la misma imagen (cambió en el disco). */
  reload(onReady: (loaded: boolean) => void): Promise<void> {
    const path = this._path;
    this._path = '';
    return this.setPath(path, onReady);
  }

  dispose(): void {
    this._loading++;
    this.material.map?.dispose();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

// -- Slide ----------------------------------------------------------------------

export interface SlideOptions extends AnnotationBaseRendererOptions {
  color: ColorField;
  image: { path: string };
}

/**
 * Fondo de un timeline sin video (presentacion): color de fondo del tamano
 * del lienzo y, si tiene, una imagen encima que entra entera.
 */
export class SlideRenderer extends BaseObjectRenderer<SlideOptions> {
  readonly backgroundMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly image: ImagePlane;
  private _imageReady = false;

  constructor(context: RenderingContext, rendererId: string, options: SlideOptions, type = VideoComponentType.Slide, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.backgroundMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, depthWrite: false }));
    this.image = new ImagePlane(this);
    this.addMesh(this.backgroundMesh, 'slide', true, false, this.groupObject, InputOrder.Video);
    this.addMesh(this.image.mesh, 'slide-image', false, false, this.backgroundMesh);
    this.image.mesh.position.z = 0.0001;
    this._updateSize();
    this.setColor();
  }

  /** La imagen se carga al crearse (no en el constructor, que no debe lanzar trabajo asíncrono). */
  protected override onCreate(): void {
    void this.setImagePath(this.options.image.path);
  }

  setColor(): void {
    const color = this.options.color.color;
    this.backgroundMesh.material.color.set(cssToThreeColor(color));
    this.backgroundMesh.material.opacity = cssAlpha(color) * this.opacity;
    this.backgroundMesh.material.transparent = this.backgroundMesh.material.opacity < 1;
    this.markRenderAsDirty();
  }

  async setImagePath(path: string): Promise<void> {
    this._imageReady = false;
    await this.image.setPath(path, (loaded) => this._onImage(loaded));
  }

  private _onImage(loaded: boolean): void {
    this._imageReady = loaded;
    this.setResourcesFailed(!loaded);
    this._updateSize();
    this.markResourcesAsReady();
  }

  override reloadImages(changed: ReadonlySet<string>): void {
    if (changed.has(this.options.image.path)) void this.image.reload((loaded) => this._onImage(loaded));
  }

  /** Recursos listos recien con la imagen cargada (o sin imagen). */
  override markResourcesAsReady(): void {
    if (this._imageReady || !this.options.image.path) {
      super.markResourcesAsReady();
    }
  }

  protected override onResize(): void {
    this._updateSize();
  }

  protected override onOpacity(): void {
    this.setColor();
    this.image.material.opacity = this.opacity;
  }

  protected override onDestroy(): void {
    this.image.dispose();
    this.backgroundMesh.geometry.dispose();
    this.backgroundMesh.material.dispose();
  }

  /** Tamano del lienzo (alto 1), con el plano centrado donde esta el renderer. */
  private _updateSize(): void {
    const aspect = this.renderEngine.getAspectRatio();
    this.backgroundMesh.scale.set(aspect, 1, 1);
    // El hijo hereda la escala del fondo: la imagen se ajusta en unidades del plano unitario.
    const map = this.image.material.map;
    if (map) {
      const fit = fitMediaInCanvas(aspect, imageAspect(map));
      this.image.mesh.scale.set(fit.scaleX / aspect, fit.scaleY, 1);
    }
    this.markRenderAsDirty();
  }
}

// -- Pizarra tactica --------------------------------------------------------------

export interface TacticalBoardOptions extends AnnotationBaseRendererOptions {
  backgroundColor: ColorField;
  backgroundImage: { path: string };
  fieldColor: ColorField;
  fieldPadding: ValueField;
  fieldLineColor: ColorField;
  camera3d: FieldRadarCamera;
  field?: FieldSettings;
}

/**
 * Pizarra tactica: fondo (color e imagen) con una cancha en perspectiva
 * encima. La camara 3D del lienzo copia la de la cancha, asi las
 * anotaciones 3D (flechas, jugadores...) quedan apoyadas sobre ella.
 */
export class TacticalBoardRenderer extends SlideRenderer {
  readonly fieldRadar: FieldRadarRenderer;
  private readonly _subscription = new Subscription();

  constructor(context: RenderingContext, rendererId: string, options: TacticalBoardOptions, type = VideoComponentType.TacticalBoard, renderingType = RenderingType.Annotation) {
    super(context, rendererId, { ...options, color: options.backgroundColor, image: options.backgroundImage }, type, renderingType);
    const radarOptions = createFieldRadarOptions(
      {
        isSelectable: { checked: false },
        position: { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } },
        backgroundColor: { color: options.fieldColor.color },
        backgroundPadding: { value: options.fieldPadding.value },
        lineColor: { color: options.fieldLineColor.color },
        visibility3dAnnotations: { selected: Visibility3dAnnotationsType.VideoOnly },
        showPlayers: { checked: false },
        showNumbers: { checked: false },
        showBall: { checked: false },
        is3d: { checked: true },
        useCamera3d: { checked: true },
        camera3d: options.camera3d,
      },
      null,
      options.field ?? defaultFieldSettings('football'),
      this.dataId,
      this.storageType,
    );
    this.fieldRadar = new FieldRadarRenderer(context, `field-radar-${rendererId}`, radarOptions, VideoComponentType.FieldRadar, renderingType);
    this.fieldRadar.create();
    this.fieldRadar.markAsReady();
    this._subscription.add(this.fieldRadar.camera3dUpdated$.subscribe(() => this._copyCamera()));
    this._copyCamera();
  }

  setField(field: FieldSettings): void {
    this.fieldRadar.setField(field);
  }

  setFieldColor(color: string): void {
    this.fieldRadar.setBackgroundColor(color);
  }

  setFieldPadding(padding: number): void {
    this.fieldRadar.setBackgroundPadding(padding);
  }

  setFieldLineColor(color: string): void {
    this.fieldRadar.setLineColor(color);
  }

  setCamera3d(camera: FieldRadarCamera): void {
    this.fieldRadar.setCamera3d(camera);
  }

  protected override onDestroy(): void {
    this._subscription.unsubscribe();
    this.fieldRadar.destroy();
    super.onDestroy();
  }

  /** La camara 3D del lienzo pasa a ser la de la cancha. */
  private _copyCamera(): void {
    const source = this.fieldRadar.camera3d;
    const target = this.renderEngine.getCamera3d();
    target.matrixAutoUpdate = false;
    target.matrixWorldAutoUpdate = false;
    target.fov = source.fov;
    target.near = source.near;
    target.far = source.far;
    target.projectionMatrix.copy(source.projectionMatrix);
    target.projectionMatrixInverse.copy(source.projectionMatrixInverse);
    target.matrix.copy(source.matrix);
    target.matrixWorld.copy(source.matrixWorld);
    target.matrixWorldInverse.copy(source.matrixWorldInverse);
    this.markRenderAsDirty();
  }
}

// -- Sprite ---------------------------------------------------------------------

export interface SpriteOptions extends AnnotationBaseRendererOptions {
  sprite?: { path: string };
  color?: ColorField;
  orientation?: { selected: SpriteOrientationType };
  sizeAll?: ValueField;
}

/**
 * Imagen (fija o animada) pegada a un punto: de frente a la camara siempre
 * ('billboard') o apoyada en el plano ('perspective'). Una imagen animada
 * avanza con el progreso de su transicion 'sprite'.
 */
export class SpriteRenderer extends BaseObjectRenderer<SpriteOptions> {
  private readonly _billboardMaterial = new THREE.SpriteMaterial({ depthWrite: false, depthTest: false, transparent: true });
  private readonly _planeMaterial = new THREE.MeshBasicMaterial({ depthWrite: false, depthTest: false, transparent: true, side: THREE.DoubleSide });
  readonly billboard = new THREE.Sprite(this._billboardMaterial);
  readonly plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this._planeMaterial);
  private _frames: THREE.Texture[] = [];
  private _frameIndex = -1;
  private _loading = 0;
  private _loaded = false;

  constructor(context: RenderingContext, rendererId: string, options: SpriteOptions, type = VideoComponentType.Sprite, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.billboard.visible = false;
    this.plane.visible = false;
    this.addMesh(this.billboard, 'sprite', false, false, this.groupObject);
    this.addMesh(this.plane, 'mesh', false, false, this.groupObject);
    this._updateSize();
  }

  /** La imagen se carga al crearse (no en el constructor, que no debe lanzar trabajo asíncrono). */
  protected override onCreate(): void {
    void this.setImagePath(this.options.sprite?.path ?? '');
  }

  get frameCount(): number {
    return this._frames.length;
  }

  get frameIndex(): number {
    return this._frameIndex;
  }

  override reloadImages(changed: ReadonlySet<string>): void {
    const path = this.options.sprite?.path;
    if (path && changed.has(path)) void this.setImagePath(path);
  }

  /** Carga la imagen: todos sus cuadros si es animada, o uno solo. */
  async setImagePath(path: string): Promise<void> {
    const id = ++this._loading;
    this._loaded = false;
    this._disposeFrames();
    let frames: THREE.Texture[] = [];
    let failed = false;
    if (path) {
      try {
        frames = (await this.context.loadImageFrames?.(path)) ?? [];
        if (frames.length === 0) {
          const single = await this.context.loadImageTexture?.(path);
          frames = single ? [single] : [];
        }
      } catch (error) {
        failed = true;
        console.warn(`No se pudo cargar el sprite '${path}'`, error);
      }
    }
    if (id !== this._loading) {
      frames.forEach((f) => f.dispose());
      return;
    }
    this._frames = frames.map(prepareTexture);
    this._loaded = !failed;
    this.setResourcesFailed(failed);
    this.setProgress(0);
    this.updateColor();
    this.updateOrientation();
    this.markResourcesAsReady();
  }

  /** Cuadro de la animacion segun el progreso (0..1, se repite si se pasa). */
  setProgress(progress: number): void {
    if (this._frames.length === 0) {
      return;
    }
    const index = Math.min(this._frames.length - 1, Math.floor((((progress % 1) + 1) % 1) * this._frames.length));
    if (index === this._frameIndex) {
      return;
    }
    this._frameIndex = index;
    this._billboardMaterial.map = this._frames[index];
    this._planeMaterial.map = this._frames[index];
    this._billboardMaterial.needsUpdate = true;
    this._planeMaterial.needsUpdate = true;
    this.markRenderAsDirty();
  }

  updateColor(): void {
    const color = this.options.color?.color ?? '#ffffff';
    const opacity = cssAlpha(color) * this.opacity;
    for (const material of [this._billboardMaterial, this._planeMaterial]) {
      material.color.set(cssToThreeColor(color));
      material.opacity = opacity;
    }
    this.markRenderAsDirty();
  }

  updateOrientation(): void {
    const ready = this._loaded && this._frames.length > 0;
    const billboard = (this.options.orientation?.selected ?? 'billboard') === 'billboard';
    this.billboard.visible = ready && billboard;
    this.plane.visible = ready && !billboard;
    this.markRenderAsDirty();
  }

  override markResourcesAsReady(): void {
    if (this._loaded || !this.options.sprite?.path) {
      super.markResourcesAsReady();
    }
  }

  override applyAnimationValue(container: string, value: number | null, animation: RendererAnimation): void {
    if (container === 'sprite') {
      this.setProgress(value ?? 0);
      return;
    }
    super.applyAnimationValue(container, value, animation);
  }

  protected override onUpdate(_timeCode: ReadonlyTimeCode | null): void {
    this._updateSize();
  }

  protected override onOpacity(): void {
    this.updateColor();
  }

  protected override onDestroy(): void {
    this._loading++;
    this._disposeFrames();
    this._billboardMaterial.dispose();
    this._planeMaterial.dispose();
    this.plane.geometry.dispose();
  }

  private _updateSize(): void {
    const size = this.options.sizeAll?.value ?? 0.1;
    this.groupObject.scale.set(size, size, 1);
  }

  private _disposeFrames(): void {
    this._frames.forEach((f) => f.dispose());
    this._frames = [];
    this._frameIndex = -1;
    this._billboardMaterial.map = null;
    this._planeMaterial.map = null;
  }
}

// -- Grupo ----------------------------------------------------------------------

export interface GroupVideoOptions extends AnnotationBaseRendererOptions {
  opacity: ValueField;
}

/**
 * Agrupa anotaciones: no dibuja nada, pero sus hijos heredan su posicion,
 * escala y opacidad (cambiar la del grupo los atenua a todos).
 */
export class GroupVideoRenderer extends BaseObjectRenderer<GroupVideoOptions> {
  private _groupOpacity: number;

  constructor(context: RenderingContext, rendererId: string, options: GroupVideoOptions, type = VideoComponentType.Group, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this._groupOpacity = options.opacity?.value ?? 1;
    this.refreshOpacity();
  }

  /**
   * Como la referencia: la opacidad propia del grupo (opción) se multiplica por
   * la de sus transiciones (aparecer, desaparecer), en lugar de reemplazarla.
   */
  override get opacity(): number {
    return super.opacity * (this.options?.opacity?.value ?? 1);
  }

  /** Aplica la opacidad del grupo si cambio en las opciones. */
  protected override onUpdate(): void {
    const opacity = this.options.opacity?.value ?? 1;
    if (opacity !== this._groupOpacity) {
      this._groupOpacity = opacity;
      this.refreshOpacity();
    }
  }
}

// -- Marca de agua ------------------------------------------------------------------

/** Ancho de la marca de agua (fraccion del alto del lienzo) y margen al borde. */
const WatermarkWidth = 0.25;
const WatermarkMargin = 0.03;

/**
 * Marca de agua: una imagen propia del usuario en la esquina de abajo a la
 * derecha, encima de todo y sin poder seleccionarse. Sin imagen no se dibuja.
 */
export class WatermarkRenderer extends BaseObjectRenderer {
  readonly image: ImagePlane;

  constructor(context: RenderingContext, rendererId: string, options: AnnotationBaseRendererOptions, private readonly _path: string) {
    // Sin tipo de guardado: queda arriba de las anotaciones.
    super(context, rendererId, { ...options, dataStorageType: null, isSelectable: { checked: false } }, VideoComponentType.ShapePlanar, RenderingType.Annotation);
    this.image = new ImagePlane(this);
    this.addMesh(this.image.mesh, 'watermark', false, false, this.groupObject);
  }

  override reloadImages(changed: ReadonlySet<string>): void {
    if (changed.has(this._path)) void this.image.reload(() => this._place());
  }

  protected override onCreate(): void {
    void this.image.setPath(this._path, () => {
      this._place();
      this.markResourcesAsReady();
    });
  }

  protected override onResize(): void {
    this._place();
  }

  protected override onOpacity(): void {
    this.image.material.opacity = this.opacity;
  }

  protected override onDestroy(): void {
    this.image.dispose();
  }

  /** Abajo a la derecha del lienzo, con el ancho fijo y su proporcion. */
  private _place(): void {
    const map = this.image.material.map;
    if (!map) {
      return;
    }
    const aspect = imageAspect(map);
    const width = WatermarkWidth;
    const height = width / aspect;
    this.image.mesh.scale.set(width, height, 1);
    this.rootGroupObject.position.set(this.renderEngine.getAspectRatio() - WatermarkMargin - width / 2, 1 - WatermarkMargin - height / 2, 0);
    this.markRenderAsDirty();
  }
}

// -- Sprites de transicion ------------------------------------------------------

/**
 * Sprite que una transicion pone sobre `owner` (un efecto animado): cuelga
 * de el (se mueve con el), no se selecciona, se dibuja encima como animacion
 * y arranca oculto hasta que la transicion lo muestra.
 */
export function createAnimationSprite(owner: BaseObjectRenderer<any>, spriteId: string, options: Record<string, unknown>): SpriteRenderer {
  const base = createAnnotationBaseRendererOptions(
    {
      ...(options as object),
      isSelectable: { checked: false },
      hasTransitionIn: { checked: false },
      hasTransitionOut: { checked: false },
      hasTransitionLoop: { checked: false },
    },
    null,
    spriteId,
    owner.storageType,
    owner.objectId,
  );
  const sprite = new SpriteRenderer(owner.context, spriteId, { ...base, ...(options as object), startTime: null, endTime: null } as SpriteOptions, VideoComponentType.Sprite, RenderingType.Animation);
  sprite.create();
  sprite.setParentId(owner.objectId, owner.type);
  sprite.markAsReady();
  sprite.setVisible(false);
  return sprite;
}
