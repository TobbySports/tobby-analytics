import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { BaseFieldOptions, FieldSettings } from '../../../factories/rendering/field-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { cssToThreeColor } from '../../../utils/color.utils';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { RenderingType } from '../rendering.model';
import type { BaseFieldModel } from './base-field-model';
import { samplePath } from './field-geometry';
import { getFieldModel } from './field-models';

/** Canchas que son ayudas de edicion (se dibujan arriba de todo). */
const EditionFields: readonly VideoComponentType[] = [VideoComponentType.FieldHomography, VideoComponentType.Field3d];
const LineWidthPixels = 3;

/**
 * Base de lo que dibuja una cancha: arma las lineas (continuas o punteadas,
 * de grosor fijo en pantalla) y los puntos a partir del modelo
 * del deporte. Las subclases deciden donde y con que camara se ve.
 */
export abstract class BaseFieldRenderer<TOptions extends BaseFieldOptions = BaseFieldOptions> extends BaseObjectRenderer<TOptions> {
  fieldModel: BaseFieldModel;
  protected readonly lineContinuousMaterial: LineMaterial;
  protected readonly lineDashedMaterial: LineMaterial;
  protected readonly pointMaterial: THREE.PointsMaterial;
  private readonly _fieldObjects: THREE.Object3D[] = [];

  constructor(context: RenderingContext, rendererId: string, options: TOptions, type: VideoComponentType, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.setIsEdition(EditionFields.includes(type));
    this.fieldModel = getFieldModel(options.type, options.length, options.width, options.rows, options.columns);
    const color = cssToThreeColor(options.lineColor.color);
    const resolution = new THREE.Vector2(this.renderEngine.getWidth(), this.renderEngine.getHeight());
    // Grosor en píxeles de la interfaz: con la escala de pantalla se ve igual de ancho.
    const lineWidth = LineWidthPixels * this.renderEngine.getDisplayScale();
    const lineParams = { color, opacity: 1, transparent: true, linewidth: lineWidth, vertexColors: false, resolution, depthWrite: false };
    this.lineContinuousMaterial = new LineMaterial(lineParams);
    this.lineDashedMaterial = new LineMaterial({ ...lineParams, dashed: true, dashScale: 75.0, dashSize: 1.0, gapSize: 1.0 });
    this.lineDashedMaterial.defines['USE_DASH'] = '';
    this.pointMaterial = new THREE.PointsMaterial({ color, opacity: 1, transparent: true, size: lineWidth, vertexColors: false, sizeAttenuation: false, depthWrite: false });
    // La base aplico el anclaje antes de conocer la cancha.
    const anchor = options.anchorPointVisualization;
    this.updateAnchorPoint(anchor.x.value, anchor.y.value, anchor.z.value);
  }

  /** Objetos de la cancha (lineas y puntos). */
  get fieldObjects(): readonly THREE.Object3D[] {
    return this._fieldObjects;
  }

  /** Cambia deporte o medidas; devuelve si cambio algo. */
  setField(field: FieldSettings): boolean {
    const model = this.fieldModel;
    // Filas y columnas solo cuentan en la grilla personalizada.
    const isGrid = field.type === 'custom-grid';
    const sameGrid = !isGrid || (model.fieldRows === field.rows && model.fieldColumns === field.columns);
    if (model.fieldType === field.type && model.fieldLength === field.length && model.fieldWidth === field.width && sameGrid) {
      return false;
    }
    if (model.fieldType !== field.type) {
      this.fieldModel = getFieldModel(field.type, field.length, field.width, field.rows, field.columns);
    } else {
      model.setSize(field.length, field.width, field.rows, field.columns);
    }
    this.onFieldChanged();
    this.markRenderAsDirty();
    return true;
  }

  setLineColor(color: string): void {
    const lineColor = cssToThreeColor(color);
    for (const material of [this.lineContinuousMaterial, this.lineDashedMaterial, this.pointMaterial]) {
      material.color.set(lineColor);
    }
    this.markRenderAsDirty();
  }

  /** Despues de cambiar la cancha (las subclases rearman sus mallas). */
  protected onFieldChanged(): void {}

  /** Arma las mallas de la cancha dentro de `parent`. */
  protected createFieldObjects(parent: THREE.Object3D): void {
    this.destroyFieldObjects();
    const drawing = this.fieldModel.getDrawing();
    for (const { name, style, path } of drawing.paths) {
      const material = style === 'dashed' ? this.lineDashedMaterial : this.lineContinuousMaterial;
      samplePath(path).forEach((polyline, index) => {
        const geometry = new LineGeometry().setPositions(polyline.flatMap(([x, y]) => [x, y, 0]));
        const line = new Line2(geometry, material);
        line.renderOrder = 1;
        if (style === 'dashed') {
          // Distancias acumuladas: las necesita el material punteado.
          line.computeLineDistances();
        }
        this._addFieldObject(line, `${name}-${index}`, parent);
      });
    }
    if (drawing.points.length > 0) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(drawing.points.flatMap((p) => [p.x, p.y, 0]), 3));
      this._addFieldObject(new THREE.Points(geometry, this.pointMaterial), 'points', parent);
    }
  }

  protected destroyFieldObjects(): void {
    for (const object of this._fieldObjects) {
      this.removeMesh(object);
      // Los materiales de linea se comparten: solo se libera la geometria.
      (object as THREE.Mesh).geometry?.dispose();
    }
    this._fieldObjects.length = 0;
  }

  /** El anclaje se mide en el tamano de la cancha (el ancho escala con la proporcion). */
  protected override updateAnchorPoint(x: number, y: number, z: number): void {
    const group = this.groupObject;
    const aspectInv = this.fieldModel?.fieldAspectRatioInv ?? 1;
    group.position.set(x * group.scale.x, y * aspectInv * group.scale.y, z);
  }

  protected override onOpacity(opacity: number): void {
    for (const material of [this.lineContinuousMaterial, this.lineDashedMaterial, this.pointMaterial]) {
      material.opacity = opacity;
    }
  }

  protected override onResize(width: number, height: number): void {
    const lineWidth = LineWidthPixels * this.renderEngine.getDisplayScale();
    for (const material of [this.lineContinuousMaterial, this.lineDashedMaterial]) {
      material.resolution.set(width, height);
      material.linewidth = lineWidth;
    }
    this.pointMaterial.size = lineWidth;
  }

  protected override onDestroy(): void {
    this.destroyFieldObjects();
    this.lineContinuousMaterial.dispose();
    this.lineDashedMaterial.dispose();
    this.pointMaterial.dispose();
  }

  private _addFieldObject(object: THREE.Object3D, name: string, parent: THREE.Object3D): void {
    this._fieldObjects.push(object);
    this.addMesh(object, name, false, false, parent);
  }
}
