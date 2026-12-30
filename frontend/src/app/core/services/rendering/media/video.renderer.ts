import * as THREE from 'three';
import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { BaseObjectRenderer, RenderingContext, type VideoFrameSourceLike } from '../base-object.renderer';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import { fitMediaInCanvas } from '../camera.utils';
import { InputOrder, RenderingType } from '../rendering.model';

const degreesToRadians = (degrees: number) => (degrees * Math.PI) / 180;
/** Pedidos de cuadro a WebCodecs en camino a la vez. */
const MaxFramesInFlight = 2;

/**
 * Dibuja el video de un media como textura. El `<video>` lo reproduce el
 * navegador (sincronizado con el reproductor): aca solo se toma su imagen.
 * Va al fondo de todo, entra entero en el lienzo y respeta la rotacion del
 * archivo. Cada cuadro nuevo del video pide redibujar.
 */
export class VideoRenderer extends BaseObjectRenderer<AnnotationBaseRendererOptions> {
  private readonly _mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private _texture: THREE.Texture | null = null;
  /** Sin renderizado directo en GPU (como la referencia): el cuadro se copia por la CPU a este lienzo. */
  private _copy: HTMLCanvasElement | null = null;
  private _directGpu = true;
  private _element: HTMLVideoElement | null = null;
  private _frameCallbackId: number | null = null;
  private readonly _onElementEvent = () => {
    this._copyFrame();
    this._ensureFrameSource();
    this.markRenderAsDirty();
  };
  /** Textura del `<video>` (la que se muestra si no hay WebCodecs). */
  private _elementTexture: THREE.Texture | null = null;
  /** Decodificador WebCodecs del archivo y el cuadro que se muestra. */
  private _frameSource: VideoFrameSourceLike | null = null;
  private _frameSourceUrl: string | null = null;
  private _frameSourceOpening = false;
  private _frameTexture: THREE.Texture | null = null;
  private _frame: VideoFrame | null = null;
  private _framesInFlight = 0;
  private _frameSequence = 0;
  private _shownSequence = 0;
  private _lastFrameRequest: number | null = null;
  private _nextFrameRequest: number | null = null;

  constructor(context: RenderingContext, rendererId: string, options: AnnotationBaseRendererOptions, type = VideoComponentType.Video, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this._mesh = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide }));
    // Atras de todo en Z para que lo demas siempre quede encima.
    const camera = this.renderEngine.getCamera2d();
    this._mesh.position.z = camera.position.z - camera.far;
    this._mesh.visible = false;
    // Seleccionable: recibe los clics sobre el video (ej. para dibujar encima).
    this.addMesh(this._mesh, 'video-quad-mesh', true, false, this.groupObject, InputOrder.Video);
  }

  get mesh(): THREE.Mesh {
    return this._mesh;
  }

  get texture(): THREE.Texture | null {
    return this._texture;
  }

  /** La textura actual (para efectos como el chroma key o la lupa). */
  getTexture(): THREE.Texture | null {
    return this._texture;
  }

  /**
   * Donde se ve el video en el lienzo (esquina de arriba a la izquierda y
   * tamano, en unidades del lienzo); `null` si todavia no hay video.
   */
  getVideoRect(): { x: number; y: number; width: number; height: number } | null {
    if (!this._mesh.visible) {
      return null;
    }
    this._mesh.updateWorldMatrix(true, false);
    const center = new THREE.Vector3().setFromMatrixPosition(this._mesh.matrixWorld);
    const m = this._mesh.matrixWorld.elements;
    const width = Math.abs(m[0]) + Math.abs(m[4]);
    const height = Math.abs(m[1]) + Math.abs(m[5]);
    return { x: center.x - width / 2, y: center.y - height / 2, width, height };
  }

  /** Punto del lienzo a coordenadas de la imagen (0..1, arriba a la izquierda = 0,0). */
  canvasToUv(x: number, y: number): [number, number] | null {
    if (!this._mesh.visible) return null;
    this._mesh.updateWorldMatrix(true, false);
    if (Math.abs(this._mesh.matrixWorld.determinant()) < 1e-12) return null;
    const local = this._mesh.worldToLocal(new THREE.Vector3(x, y, this._mesh.matrixWorld.elements[14]));
    return [local.x + 0.5, local.y + 0.5];
  }

  /**
   * Pixeles RGBA de una zona de la imagen (coordenadas 0..1), reducida a lo
   * sumo a `maxSize` de lado. `null` si no hay video o no se puede leer.
   */
  readRegion(u0: number, v0: number, u1: number, v1: number, maxSize = 64): { data: Uint8ClampedArray; width: number; height: number } | null {
    const element = this._element;
    if (!element || !element.videoWidth || !element.videoHeight) {
      return null;
    }
    const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
    const sx = clamp01(Math.min(u0, u1)) * element.videoWidth;
    const sy = clamp01(Math.min(v0, v1)) * element.videoHeight;
    const sw = Math.max(1, clamp01(Math.max(u0, u1)) * element.videoWidth - sx);
    const sh = Math.max(1, clamp01(Math.max(v0, v1)) * element.videoHeight - sy);
    const scale = Math.min(1, maxSize / Math.max(sw, sh));
    const width = Math.max(1, Math.round(sw * scale));
    const height = Math.max(1, Math.round(sh * scale));
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        return null;
      }
      ctx.drawImage(element, sx, sy, sw, sh, 0, 0, width, height);
      return { data: ctx.getImageData(0, 0, width, height).data, width, height };
    } catch {
      return null;
    }
  }

  protected override onCreate(): void {
    this._attachElement();
    this._updateTransform();
  }

  protected override onMedia(): void {
    this._attachElement();
    this._updateTransform();
  }

  protected override onResize(): void {
    this._updateTransform();
  }

  protected override onOpacity(opacity: number): void {
    this._mesh.material.opacity = opacity;
    this._mesh.material.transparent = opacity < 1;
    this._mesh.material.needsUpdate = true;
  }

  protected override onUpdate(timeCode: ReadonlyTimeCode | null): void {
    if (!this._frameSource || !timeCode) return;
    // El mismo tiempo del video que sigue el `<video>` (sin pausas de la secuencia, con su inicio).
    const ms = (this.context.mediaTimeMs?.(timeCode.timeCount) ?? timeCode.timeCount) + (this.media?.video.fromTime ?? 0);
    this._requestFrame(ms / 1000);
  }

  protected override onDestroy(): void {
    this._dropFrameSource();
    this._detachElement();
    this._external?.dispose();
    this._external = null;
    this._mesh.geometry.dispose();
    this._mesh.material.dispose();
  }

  /** Toma el `<video>` del media (si cambio, suelta el anterior). */
  private _attachElement(): void {
    const mediaId = this.mediaId;
    const element = mediaId ? (this.context.getMediaElement?.(mediaId) ?? null) : null;
    if (element === this._element) {
      return;
    }
    this._detachElement();
    this._element = element;
    if (!element) {
      return;
    }
    let texture: THREE.Texture;
    if (this._directGpu) {
      texture = new THREE.VideoTexture(element);
    } else {
      this._copy = document.createElement('canvas');
      texture = new THREE.CanvasTexture(this._copy);
      this._copyFrame();
    }
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    // La camara 2D tiene la Y hacia abajo: sin invertir la carga el video saldria al reves.
    texture.flipY = false;
    this._elementTexture = texture;
    this._texture = texture;
    this._mesh.material.map = texture;
    this._mesh.material.color.set(0xffffff);
    this._mesh.material.needsUpdate = true;
    this._ensureFrameSource();
    for (const event of ['loadeddata', 'seeked', 'timeupdate'] as const) {
      element.addEventListener(event, this._onElementEvent);
    }
    this._watchFrames();
    this.markResourcesAsReady();
  }

  private _detachElement(): void {
    if (this._element) {
      for (const event of ['loadeddata', 'seeked', 'timeupdate'] as const) {
        this._element.removeEventListener(event, this._onElementEvent);
      }
      if (this._frameCallbackId !== null && 'cancelVideoFrameCallback' in this._element) {
        this._element.cancelVideoFrameCallback(this._frameCallbackId);
      }
    }
    this._frameCallbackId = null;
    this._presentedSeconds = null;
    this._element = null;
    this._dropFrameSource();
    this._elementTexture?.dispose();
    this._elementTexture = null;
    this._texture = null;
    this._copy = null;
    this._mesh.material.map = null;
    this._mesh.material.color.set(0x000000);
    this._mesh.material.needsUpdate = true;
  }

  private _external: THREE.DataTexture | null = null;
  private _externalSeconds: number | null = null;

  /** Segundo del archivo del último cuadro recibido con `setExternalFrame` (null si se muestra el `<video>`). */
  get externalFrameSeconds(): number | null {
    return this._externalSeconds;
  }

  /** Segundo del último cuadro que presentó el `<video>` (null si aún no presentó ninguno). */
  private _presentedSeconds: number | null = null;

  /**
   * Segundo del archivo del cuadro que se ve. Reproduciendo no sirve `currentTime`: al arrancar
   * se queda quieto casi un segundo mientras la imagen ya avanza, y las cajas de los jugadores
   * quedaban atrás.
   */
  get displayedSeconds(): number | null {
    if (this._externalSeconds !== null) return this._externalSeconds;
    if (this._frame && this._texture === this._frameTexture && Number.isFinite(this._frame.timestamp)) {
      return this._frame.timestamp / 1_000_000;
    }
    const element = this._element;
    if (!element) return null;
    // Durante un salto currentTime ya apunta al destino, aunque aún se vea el cuadro anterior.
    return this._presentedSeconds ?? element.currentTime;
  }

  /**
   * Muestra un cuadro ya decodificado (RGBA, sin rotar, fila de arriba primero) en vez del
   * `<video>`: el export lo usa con los cuadros que decodifica Rust. El resto (tamaño,
   * rotación, efectos que leen la textura) sigue igual.
   */
  /**
   * Muestra un cuadro de WebCodecs (el export lo usa con su propia fuente). El renderer se
   * queda con el cuadro y lo cierra al llegar el siguiente.
   */
  setExternalVideoFrame(frame: VideoFrame, seconds: number): void {
    this._externalSeconds = seconds;
    this._showFrame(frame);
  }

  /** Muestra una textura que la exportación mantiene al día (y suelta ella): el video ya pasado a color en la GPU. */
  setExternalTexture(texture: THREE.Texture, seconds: number): void {
    this._dropFrameSource();
    this._externalSeconds = seconds;
    if (this._texture !== texture) {
      this._texture = texture;
      this._mesh.material.map = texture;
      this._mesh.material.color.set(0xffffff);
      this._mesh.material.needsUpdate = true;
    }
    this.markRenderAsDirty();
  }

  setExternalFrame(data: Uint8Array<ArrayBuffer>, width: number, height: number, seconds: number): void {
    this._dropFrameSource();
    this._externalSeconds = seconds;
    let texture = this._external;
    if (!texture || texture.image.width !== width || texture.image.height !== height) {
      texture?.dispose();
      texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
      texture.flipY = false;
      this._external = texture;
    } else {
      (texture.image as { data: Uint8Array<ArrayBuffer> }).data = data;
    }
    texture.needsUpdate = true;
    if (this._texture !== texture) {
      this._texture = texture;
      this._mesh.material.map = texture;
      this._mesh.material.color.set(0xffffff);
      this._mesh.material.needsUpdate = true;
    }
    this.markRenderAsDirty();
  }

  /** Elige si el cuadro va directo a la GPU (por defecto) o se copia por la CPU; se aplica al tomar el video. */
  setDirectGpuRendering(enabled: boolean): void {
    if (this._directGpu === enabled) return;
    this._directGpu = enabled;
    const element = this._element;
    if (element) {
      this._detachElement();
      this._attachElement();
    }
  }

  get directGpuRendering(): boolean {
    return this._directGpu;
  }

  /** Hay un decodificador WebCodecs mostrando los cuadros (no el `<video>`). */
  get usesFrameSource(): boolean {
    return !!this._frameSource;
  }

  /** Abre WebCodecs para el archivo del `<video>` (si el lienzo lo usa); si falla, queda el `<video>`. */
  private _ensureFrameSource(): void {
    const element = this._element;
    const url = element?.currentSrc || null;
    if (!element || !url || !this._directGpu || this._external || !this.context.openVideoFrameSource) return;
    if (url === this._frameSourceUrl || this._frameSourceOpening) return;
    this._dropFrameSource();
    this._frameSourceUrl = url;
    this._frameSourceOpening = true;
    this.context
      .openVideoFrameSource(url)
      .then((source) => {
        if (this.state === 'destroyed' || this._element !== element || this._frameSourceUrl !== url) {
          source?.close();
          return;
        }
        this._frameSource = source;
        // Primer cuadro: el del tiempo actual.
        if (source) this.onUpdate(this.context.timeCode);
      })
      .catch((error: unknown) => console.warn('Sin WebCodecs para el video; se usa el <video>', error))
      .finally(() => {
        if (this._frameSourceUrl === url) this._frameSourceOpening = false;
      });
  }

  /**
   * Pide el cuadro de ese segundo. Hasta dos pedidos en camino (el worker los atiende de a
   * uno, con los cuadros ya decodificados por delante); si hay más, queda el último para
   * después. Una respuesta se muestra solo si es de un pedido más nuevo que el que se ve.
   */
  private _requestFrame(seconds: number): void {
    const source = this._frameSource;
    if (!source || !Number.isFinite(seconds) || seconds === this._lastFrameRequest) return;
    if (this._framesInFlight >= MaxFramesInFlight) {
      this._nextFrameRequest = seconds;
      return;
    }
    this._lastFrameRequest = seconds;
    const sequence = ++this._frameSequence;
    this._framesInFlight++;
    source
      .frameAt(seconds)
      .then((frame) => {
        if (this._frameSource !== source || sequence < this._shownSequence) {
          frame.close();
          return;
        }
        this._shownSequence = sequence;
        this._showFrame(frame);
      })
      .catch((error: unknown) => {
        if (this._frameSource !== source) return;
        console.warn('WebCodecs falló; se vuelve al <video>', error);
        this._dropFrameSource();
      })
      .finally(() => {
        if (this._frameSource !== source) return;
        this._framesInFlight--;
        const next = this._nextFrameRequest;
        this._nextFrameRequest = null;
        if (next !== null) this._requestFrame(next);
      });
  }

  private _showFrame(frame: VideoFrame): void {
    const previous = this._frame;
    let texture = this._frameTexture;
    if (!texture || !previous || previous.displayWidth !== frame.displayWidth || previous.displayHeight !== frame.displayHeight) {
      texture?.dispose();
      texture = new THREE.Texture(frame as unknown as HTMLImageElement);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
      texture.flipY = false;
      this._frameTexture = texture;
    } else {
      texture.image = frame;
    }
    texture.needsUpdate = true;
    this._frame = frame;
    // El anterior ya no se sube a la GPU: se suelta para liberar el decodificador.
    previous?.close();
    if (this._texture !== texture && !this._external) {
      this._texture = texture;
      this._mesh.material.map = texture;
      this._mesh.material.color.set(0xffffff);
      this._mesh.material.needsUpdate = true;
    }
    this.markRenderAsDirty();
  }

  /** Cierra WebCodecs y vuelve a mostrar el `<video>`. */
  private _dropFrameSource(): void {
    this._frameSource?.close();
    this._frameSource = null;
    this._frameSourceUrl = null;
    this._frameSourceOpening = false;
    this._framesInFlight = 0;
    this._lastFrameRequest = null;
    this._nextFrameRequest = null;
    this._frame?.close();
    this._frame = null;
    const wasShown = this._texture === this._frameTexture && !!this._frameTexture;
    this._frameTexture?.dispose();
    this._frameTexture = null;
    if (wasShown) {
      this._texture = this._elementTexture;
      this._mesh.material.map = this._elementTexture;
      this._mesh.material.needsUpdate = true;
      this.markRenderAsDirty();
    }
  }

  /** Copia el cuadro actual al lienzo de la CPU (sólo sin renderizado directo). */
  private _copyFrame(): void {
    const element = this._element;
    const copy = this._copy;
    if (!element || !copy || !element.videoWidth) return;
    if (copy.width !== element.videoWidth || copy.height !== element.videoHeight) {
      copy.width = element.videoWidth;
      copy.height = element.videoHeight;
    }
    copy.getContext('2d')?.drawImage(element, 0, 0);
    if (this._texture) this._texture.needsUpdate = true;
  }

  /** Redibuja con cada cuadro que presenta el video (si el navegador lo avisa). */
  private _watchFrames(): void {
    const element = this._element;
    if (!element || !('requestVideoFrameCallback' in element)) {
      return;
    }
    const onFrame: VideoFrameRequestCallback = (_now, frame) => {
      if (this._element !== element) {
        return;
      }
      this._presentedSeconds = frame?.mediaTime ?? null;
      this._copyFrame();
      this.markRenderAsDirty();
      this._frameCallbackId = element.requestVideoFrameCallback(onFrame);
    };
    this._frameCallbackId = element.requestVideoFrameCallback(onFrame);
  }

  /** Centra el video en el lienzo (relativo a la posicion del renderer). */
  private _updateTransform(): void {
    const video = this.media?.video;
    if (!video || video.width <= 0 || video.height <= 0) {
      this._mesh.visible = false;
      this.markRenderAsDirty();
      return;
    }
    const rotation = video.rotation ?? 0;
    const isRotated = Math.abs(rotation) % 180 === 90;
    const mediaAspectRatio = isRotated ? video.height / video.width : video.width / video.height;
    const fit = fitMediaInCanvas(this.renderEngine.getAspectRatio(), mediaAspectRatio);
    const root = this.rootGroupObject.position;
    const anchor = this.groupObject.position;
    this._mesh.position.x = fit.x - root.x - anchor.x;
    this._mesh.position.y = fit.y - root.y - anchor.y;
    // Rotado 90/270 el plano se dibuja con los lados del archivo y se gira.
    this._mesh.scale.set(isRotated ? fit.scaleY : fit.scaleX, isRotated ? fit.scaleX : fit.scaleY, 1);
    this._mesh.rotation.z = degreesToRadians(rotation);
    this._mesh.visible = true;
    this.markRenderAsDirty();
  }
}
