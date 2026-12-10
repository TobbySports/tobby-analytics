import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { BaseFieldOptions, FieldSettings } from '../../../factories/rendering/field-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { cssToThreeColor } from '../../../utils/color.utils';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { RenderingType } from '../rendering.model';
import { createLabelText, createTroikaText, TextMeshLike } from '../text/text-mesh';
import type { BaseFieldModel } from './base-field-model';
import { FieldDrawing, samplePath } from './field-geometry';
import { getFieldModel } from './field-models';

/** Canchas que son ayudas de edicion (se dibujan arriba de todo). */
const EditionFields: readonly VideoComponentType[] = [VideoComponentType.FieldHomography, VideoComponentType.Field3d];
const LineWidthPixels = 3;
/** Tamano de los numeros de la cancha (unidades normalizadas). */
const LabelFontSize = 0.025;

/**
 * Base de lo que dibuja una cancha: arma las lineas (continuas o punteadas,
 * de grosor fijo en pantalla), los puntos y los numeros a partir del modelo
 * del deporte. Las subclases deciden donde y con que camara se ve.
 */
export abstract class BaseFieldRenderer<TOptions extends BaseFieldOptions = BaseFieldOptions> extends BaseObjectRenderer<TOptions> {
  fieldModel: BaseFieldModel;
  protected readonly lineContinuousMaterial: LineMaterial;
  protected readonly lineDashedMaterial: LineMaterial;
  protected readonly pointMaterial: THREE.PointsMaterial;
  protected readonly textMaterial: THREE.MeshBasicMaterial;
  private readonly _fieldObjects: THREE.Object3D[] = [];
  private readonly _labels: TextMeshLike[] = [];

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
    this.textMaterial = new THREE.MeshBasicMaterial({ color, opacity: 1, transparent: true, side: THREE.DoubleSide, depthWrite: false });
    // La base aplico el anclaje antes de conocer la cancha.
    const anchor = options.anchorPointVisualization;
    this.updateAnchorPoint(anchor.x.value, anchor.y.value, anchor.z.value);
  }

  /** Objetos de la cancha (lineas, puntos, numeros). */
  get fieldObjects(): readonly THREE.Object3D[] {
    return this._fieldObjects;
  }

  /** Numeros de la cancha (yardas). */
  get labels(): readonly TextMeshLike[] {
    return this._labels;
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
    for (const material of [this.lineContinuousMaterial, this.lineDashedMaterial, this.pointMaterial, this.textMaterial]) {
      material.color.set(lineColor);
    }
    this._labels.forEach((label) => {
      label.color = lineColor;
      label.sync(() => this.markRenderAsDirty());
    });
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
    this._createLabels(drawing, parent);
  }

  protected destroyFieldObjects(): void {
    for (const object of this._fieldObjects) {
      this.removeMesh(object);
      // Los materiales de linea se comparten: solo se libera la geometria.
      if (!this._labels.includes(object as TextMeshLike)) {
        (object as THREE.Mesh).geometry?.dispose();
      }
    }
    this._labels.forEach((label) => label.dispose());
    this._labels.length = 0;
    this._fieldObjects.length = 0;
  }

  /** El anclaje se mide en el tamano de la cancha (el ancho escala con la proporcion). */
  protected override updateAnchorPoint(x: number, y: number, z: number): void {
    const group = this.groupObject;
    const aspectInv = this.fieldModel?.fieldAspectRatioInv ?? 1;
    group.position.set(x * group.scale.x, y * aspectInv * group.scale.y, z);
  }

  protected override onOpacity(opacity: number): void {
    for (const material of [this.lineContinuousMaterial, this.lineDashedMaterial, this.pointMaterial, this.textMaterial]) {
      material.opacity = opacity;
    }
    this._labels.forEach((label) => {
      label.fillOpacity = opacity;
      label.sync(() => this.markRenderAsDirty());
    });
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
    this.textMaterial.dispose();
  }

  private _addFieldObject(object: THREE.Object3D, name: string, parent: THREE.Object3D): void {
    this._fieldObjects.push(object);
    this.addMesh(object, name, false, false, parent);
  }

  /** Numeros con texto SDF (nitido con cualquier zoom), del color de las lineas. */
  private _createLabels(drawing: FieldDrawing, parent: THREE.Object3D): void {
    const factory = this.context.createTextMesh ?? createTroikaText;
    for (const label of drawing.labels) {
      const text = createLabelText(factory, label.text, this.textMaterial.color.clone(), LabelFontSize);
      text.fillOpacity = this.opacity;
      text.position.set(label.x, label.y, 0);
      // La camara tiene la Y hacia abajo: se invierte para que se lea derecho.
      text.scale.y = -1;
      if (label.upsideDown) {
        text.rotation.z = Math.PI;
      }
      text.renderOrder = 1;
      this._labels.push(text);
      this._addFieldObject(text, label.name, parent);
      text.sync(() => this.markRenderAsDirty());
    }
  }
}
