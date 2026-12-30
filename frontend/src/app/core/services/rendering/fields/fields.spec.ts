import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { createField3dOptions, createFieldRadarOptions, defaultFieldSettings } from '../../../factories/rendering/field-options.factory';
import type { FieldType } from '../../../models/generated/FieldType';
import { Visibility3dAnnotationsType } from '../../../models/rendering/field-radar-options.model';
import { cssAlpha, cssToThreeColor, getContrastColor } from '../../../utils/color.utils';
import { parseCssColor } from '../../../utils/css-color';
import { TimeCode } from '../../../classes/time-code.class';
import { createBaseRendererOptions } from '../../../factories/rendering/base-renderer-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { BaseObjectRenderer, RendererState, RenderingContext } from '../base-object.renderer';
import { GpuRenderer, RenderEngine } from '../render-engine';
import { RenderingCanvasType, SceneUserData } from '../rendering.model';
import { arcSweep, drawFieldOnCanvas2d, FieldCanvas2d, FieldPath, samplePath } from './field-geometry';
import { getFieldModel } from './field-models';
import { FieldLabels, FieldSizes } from './field-sizes';
import { Field3dRenderer } from './field-3d.renderer';
import { FieldRadarRenderer, RadarTrackSource } from './field-radar.renderer';
import { TextMeshLike } from '../text/text-mesh';

const AllTypes = Object.keys(FieldSizes) as FieldType[];

function createEngine() {
  let target: THREE.WebGLRenderTarget | null = null;
  const gpu: GpuRenderer = {
    autoClear: true,
    outputColorSpace: '',
    setPixelRatio: () => {},
    setSize: () => {},
    setViewport: () => {},
    getRenderTarget: () => target,
    setRenderTarget: (t) => (target = t),
    setClearAlpha: () => {},
    clear: () => {},
    clearDepth: () => {},
    render: () => {},
    dispose: () => {},
  };
  const engine = new RenderEngine({ gpuRendererFactory: () => gpu });
  engine.setup({ width: 1600, height: 900 } as unknown as HTMLCanvasElement);
  return engine;
}


/** Texto simulado (troika usa workers y WebGL, que el entorno de tests no tiene). */
function createFakeText(): TextMeshLike {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()) as unknown as TextMeshLike & { disposed: boolean };
  Object.assign(mesh, { text: '', fontSize: 0.05, disposed: false });
  mesh.sync = (callback?: () => void) => callback?.();
  mesh.dispose = () => ((mesh as { disposed: boolean }).disposed = true);
  return mesh;
}

function createContext(engine: RenderEngine, frame = 0): RenderingContext {
  return { renderEngine: engine, canvasType: RenderingCanvasType.Annotation, allowEdition: false, timeCode: new TimeCode({ timeCode: frame, frameRate: 25 }), getMedia: () => null, createTextMesh: createFakeText };
}

function ready<T extends BaseObjectRenderer<any>>(renderer: T): T {
  renderer.create();
  renderer.markAsReady();
  return renderer;
}

describe('modelos de cancha', () => {
  it('sólo fútbol y la cuadrícula libre, con nombre en español', () => {
    expect([...AllTypes].sort()).toEqual(['custom-grid', 'football']);
    expect(FieldLabels.map((v) => v.type).sort()).toEqual([...AllTypes].sort());
  });

  it('un proyecto antiguo con otro deporte se dibuja como fútbol', () => {
    const old = 'basketball-nba' as FieldType;
    expect(getFieldModel(old).fieldType).toBe('football');
    expect(defaultFieldSettings(old)).toEqual(defaultFieldSettings('football'));
  });

  it.each(AllTypes)('%s: lineas validas dentro de la cancha', (type) => {
    const model = getFieldModel(type);
    const drawing = model.getDrawing();
    expect(drawing.paths.length).toBeGreaterThan(0);
    expect(model.fieldAspectRatio).toBeCloseTo(model.fieldLength / model.fieldWidth);
    const margin = 0.2;
    for (const { path } of drawing.paths) {
      for (const polyline of samplePath(path)) {
        for (const [x, y] of polyline) {
          expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
          expect(x).toBeGreaterThanOrEqual(-margin);
          expect(x).toBeLessThanOrEqual(drawing.length + margin);
          expect(y).toBeGreaterThanOrEqual(-margin);
          expect(y).toBeLessThanOrEqual(drawing.width + margin);
        }
      }
    }
    for (const point of model.keypointsArray) {
      expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
    }
  });

  it('futbol: circulo central de 9,15 m y puntos de penal a 11 m', () => {
    const model = getFieldModel('football');
    const drawing = model.getDrawing();
    const circle = drawing.paths.find((v) => v.name === 'center-circle')!.path.commands[0];
    expect(circle.kind).toBe('arc');
    expect((circle as any).radius).toBeCloseTo(9.15 / 105);
    expect(drawing.points.map((p) => p.x)).toEqual([11 / 105, 1 - 11 / 105].map((v) => expect.closeTo(v, 10)));
    expect(model.keypointsMap['cornerC'][0]).toBe(1);
    expect(model.keypointsMap['cornerC'][1]).toBeCloseTo(68 / 105);
  });

  it('cambiar las medidas recalcula el dibujo', () => {
    const model = getFieldModel('football');
    const before = model.getDrawing();
    expect(model.getDrawing()).toBe(before);
    model.setSize(100, 50);
    const after = model.getDrawing();
    expect(after).not.toBe(before);
    expect(after.width).toBeCloseTo(0.5);
    expect(model.minFieldLength).toBe(90);
  });

  it('la grilla personalizada tiene filas + 1 y columnas + 1 lineas', () => {
    const model = getFieldModel('custom-grid', 10, 10, 2, 4);
    const drawing = model.getDrawing();
    expect(drawing.paths.filter((v) => v.name.startsWith('vertical'))).toHaveLength(5);
    expect(drawing.paths.filter((v) => v.name.startsWith('horizontal'))).toHaveLength(3);
    expect(model.keypointsArray).toHaveLength(15);
  });


});

describe('geometria de trazos', () => {
  it('los arcos giran como en canvas y three.js', () => {
    expect(arcSweep({ startAngle: 0, endAngle: Math.PI, clockwise: false })).toBeCloseTo(Math.PI);
    expect(arcSweep({ startAngle: 0, endAngle: Math.PI, clockwise: true })).toBeCloseTo(-Math.PI);
    expect(arcSweep({ startAngle: 0, endAngle: 2 * Math.PI, clockwise: false })).toBeCloseTo(2 * Math.PI);
    expect(arcSweep({ startAngle: 1, endAngle: 1, clockwise: false })).toBe(0);
    expect(arcSweep({ startAngle: Math.PI, endAngle: 0, clockwise: false })).toBeCloseTo(Math.PI);
  });

  it('cada moveTo empieza otra polilinea y un circulo cierra', () => {
    const path = new FieldPath().moveTo(0, 0).lineTo(1, 0).moveTo(0, 1).lineTo(1, 1);
    expect(samplePath(path)).toEqual([
      [
        [0, 0],
        [1, 0],
      ],
      [
        [0, 1],
        [1, 1],
      ],
    ]);
    const circle = samplePath(new FieldPath().arc(0, 0, 1, 0, 2 * Math.PI), 8)[0];
    expect(circle).toHaveLength(9);
    expect(circle[8][0]).toBeCloseTo(circle[0][0]);
    expect(circle[8][1]).toBeCloseTo(circle[0][1]);
  });

  it('dibuja en un canvas 2D: un trazo por linea y punteado donde corresponde', () => {
    const calls: string[] = [];
    const ctx: FieldCanvas2d = {
      lineWidth: 0.01,
      beginPath: () => calls.push('begin'),
      moveTo: () => {},
      lineTo: () => {},
      arc: () => {},
      setLineDash: (d) => calls.push(d.length ? 'dash' : 'solid'),
      stroke: () => calls.push('stroke'),
      fillRect: () => calls.push('point'),
    };
    const drawing = getFieldModel('football').getDrawing();
    drawFieldOnCanvas2d(ctx, drawing);
    expect(calls.filter((c) => c === 'stroke')).toHaveLength(drawing.paths.length);
    expect(calls.filter((c) => c === 'dash')).toHaveLength(drawing.paths.filter((p) => p.style === 'dashed').length);
    expect(calls.filter((c) => c === 'point')).toHaveLength(2);
  });
});

describe('colores', () => {
  it('lee hex y rgba, alfa y contraste', () => {
    expect(parseCssColor('#f00')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseCssColor('#00ff0080')!.a).toBeCloseTo(128 / 255);
    expect(parseCssColor('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseCssColor('verde')).toBeNull();
    expect(cssAlpha('#ffffff')).toBe(1);
    expect(cssToThreeColor('#ffffff').getHexString()).toBe('ffffff');
    expect(getContrastColor('#ffff00')).toBe('#1f1f1f');
    expect(getContrastColor('#000080')).toBe('#f1f1f1');
  });
});

describe('Field3dRenderer', () => {
  it('arma lineas de grosor fijo y las rehace al cambiar de deporte', () => {
    const engine = createEngine();
    const field = ready(new Field3dRenderer(createContext(engine), 'f', createField3dOptions({}, null, defaultFieldSettings('football'), 'f', 'db')));
    const lines = field.fieldObjects.filter((v) => v instanceof Line2);
    expect(lines.length).toBeGreaterThan(5);
    expect(field.isEdition).toBe(true);
    expect(field.setField(defaultFieldSettings('football'))).toBe(false);
    expect(field.setField(defaultFieldSettings('custom-grid'))).toBe(true);
    expect(field.fieldModel.fieldType).toBe('custom-grid');
    expect(lines.every((v) => v.parent === null)).toBe(true);
    field.setOpacity(0.5);
    const material = (field.fieldObjects.find((v) => v instanceof Line2) as Line2).material;
    expect(material.opacity).toBe(0.5);
    engine.setSize(800, 400);
    engine.render();
    expect(material.resolution.x).toBe(800);
    field.destroy();
    expect(field.state).toBe(RendererState.Destroyed);
    expect(field.fieldObjects).toHaveLength(0);
  });
});


describe('FieldRadarRenderer', () => {
  const source: RadarTrackSource = {
    tracks: () => [
      { trackId: 'a7', teamIndex: 0, number: 7, order: 0 },
      { trackId: 'b9', teamIndex: 1, number: 9, order: 1 },
    ],
    position: (trackId, frame) => (trackId === 'a7' ? [0.1 * frame, 0.2] : frame > 5 ? null : [0.5, 0.3]),
    ball: (frame) => (frame % 2 === 0 ? [0.4, 0.25] : null),
  };

  function createRadar(frame = 1, payload = {}) {
    const engine = createEngine();
    const context = createContext(engine, frame);
    const radar = ready(new FieldRadarRenderer(context, 'r', createFieldRadarOptions(payload, null, defaultFieldSettings('football'), 'r', 'db')));
    return { engine, radar, context };
  }

  it('se pinta en una pasada salvo los cilindros translúcidos, que conservan las dos', () => {
    const { radar } = createRadar();
    radar.setTrackSource(source);
    const player = (radar.playerMeshes.get('a7') as THREE.Mesh).material as THREE.MeshPhongMaterial;
    const ball = radar.ballMesh!.material as THREE.MeshPhongMaterial;
    const onePass = (material: THREE.Material) => {
      const version = material.version;
      (material.onBeforeRender as () => void)();
      return [material.forceSinglePass, material.version - version];
    };
    expect([onePass(player), onePass(ball)]).toEqual([[true, 1], [true, 1]]);
    // Sin cambios no se vuelve a preparar.
    expect(onePass(player)).toEqual([true, 0]);
    radar.setTeamColor(0, 'rgba(255, 0, 0, 0.5)');
    expect(onePass(player)).toEqual([false, 1]);
    radar.setTeamColor(0, 'rgb(255, 0, 0)');
    expect(onePass(player)).toEqual([true, 1]);
    radar.setTeamColor(0, 'rgba(255, 0, 0, 0.5)');
    radar.setPlayerHeight(0);
    expect(onePass(player)).toEqual([true, 0]);
    radar.setPlayerHeight(0.01);
    expect(onePass(player)).toEqual([false, 1]);
  });

  it('la transición «Posición de Cámara» corre la cámara virtual (progreso × desplazamiento), como la referencia', () => {
    const { radar } = createRadar(1, { useCamera3d: { checked: true } });
    const x0 = radar.camera3d.position.x;
    radar.applyAnimationValue('cameraPosition', 0.5, { id: 'camera-position', type: 'in', targetParams: [{ container: 'cameraPosition', from: 0, to: 1, data: { x: { value: 0.4 }, y: { value: 0 }, z: { value: 0.2 } } }] } as any);
    radar.update(new TimeCode({ timeCode: 1, frameRate: 25 }) as any);
    expect(radar.camera3d.position.x).toBeCloseTo(x0 + 0.2);
    radar.applyAnimationValue('cameraPosition', null, { id: 'camera-position', type: 'in', targetParams: [] } as any);
    radar.update(new TimeCode({ timeCode: 1, frameRate: 25 }) as any);
    expect(radar.camera3d.position.x).toBeCloseTo(x0);
    radar.destroy();
  });

  it('vive en su propia escena, con fondo y la cancha a lo alto del lienzo', () => {
    const { engine, radar } = createRadar();
    expect(engine.scenes.includes(radar.scene)).toBe(true);
    expect((radar.scene.userData as SceneUserData).isExternal).toBe(true);
    expect(radar.rootGroupObject.parent).toBe(radar.scene);
    expect(radar.backgroundMesh.parent).toBe(radar.groupObject);
    expect(radar.groupObject.scale.x).toBeCloseTo(105 / 68);
    radar.destroy();
    expect(engine.scenes.includes(radar.scene)).toBe(false);
  });

  it('jugadores y balon salen de la fuente y se mueven con el frame', () => {
    const { radar } = createRadar(2);
    radar.setTrackSource(source);
    expect([...radar.playerMeshes.keys()]).toEqual(['a7', 'b9']);
    radar.update(new TimeCode({ timeCode: 2, frameRate: 25 }) as any);
    const a7 = radar.playerMeshes.get('a7')!;
    expect(a7.visible).toBe(true);
    expect(a7.position.x).toBeCloseTo(0.2);
    expect(radar.ballMesh!.visible).toBe(true);
    radar.update(new TimeCode({ timeCode: 7, frameRate: 25 }) as any);
    expect(radar.playerMeshes.get('b9')!.visible).toBe(false);
    expect(radar.ballMesh!.visible).toBe(false);

    radar.setTeamColor(0, '#ffff00');
    expect((a7.material as THREE.MeshPhongMaterial).color.getHexString()).toBe('ffff00');
    // Dorsales con texto SDF y color de contraste con el equipo.
    const numbers: TextMeshLike[] = [];
    a7.traverse((child) => {
      if ((child as TextMeshLike).text === '7') numbers.push(child as TextMeshLike);
    });
    expect(numbers).toHaveLength(1);
    expect(new THREE.Color(numbers[0].color).getHexString()).toBe('1f1f1f');
    radar.setTeamColor(0, '#000080');
    expect(new THREE.Color(numbers[0].color).getHexString()).toBe('f1f1f1');
    radar.setShowPlayers(false);
    expect(radar.playerMeshes.size).toBe(0);
    radar.setShowBall(false);
    expect(radar.ballMesh).toBeNull();
    radar.setTrackSource(null);
  });

  it('toma automáticamente la fuente del contexto de reproducción/exportación', () => {
    const engine = createEngine();
    const context = { ...createContext(engine, 2), radarTrackSource: source };
    const radar = ready(new FieldRadarRenderer(context, 'r-context', createFieldRadarOptions({}, null, defaultFieldSettings('football'), 'r-context', 'db')));
    expect([...radar.playerMeshes.keys()]).toEqual(['a7', 'b9']);
    expect(radar.playerMeshes.get('a7')!.position.x).toBeCloseTo(0.2);
    expect(radar.ballMesh!.visible).toBe(true);
    radar.destroy();
  });

  it('las anotaciones 3D hermanas se pueden ver solo en el radar', () => {
    const { engine, radar, context } = createRadar(1, { is3d: { checked: true } });
    class Box3d extends BaseObjectRenderer {
      constructor() {
        super(context, 'box', createBaseRendererOptions({ is3d: { checked: true } }, 'box', 'db'), VideoComponentType.Shape3d);
      }
    }
    const box = ready(new Box3d());
    const originalScene = box.rootGroupObject.parent;
    radar.setVisibility3dAnnotations(Visibility3dAnnotationsType.RadarOnly);
    expect(box.rootGroupObject.parent).toBe(radar.groupObject);
    radar.setVisibility3dAnnotations(Visibility3dAnnotationsType.VideoOnly);
    expect(box.rootGroupObject.parent).toBe(originalScene);
    expect(engine.scenes.includes(originalScene as THREE.Scene)).toBe(true);
  });

  /** Un radar y un dibujo 3D sueltos en el video, con el modo pedido. */
  function radarWithBox(visibility: Visibility3dAnnotationsType) {
    const engine = createEngine();
    const context = createContext(engine, 1);
    class Box3d extends BaseObjectRenderer {
      constructor() {
        super(context, 'box', createBaseRendererOptions({ is3d: { checked: true } }, 'box', 'db'), VideoComponentType.Shape3d);
        this.addMesh(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial()), 'pieza', true, false, this.groupObject);
      }
    }
    const radar = ready(new FieldRadarRenderer(context, 'radar', { ...createFieldRadarOptions(), visibility3dAnnotations: { selected: visibility } }));
    const drawing = ready(new Box3d());
    engine.render();
    return { engine, radar, drawing, box: drawing.rootGroupObject };
  }

  it('oculto no toma prestados los dibujos del video (moverlos en cada cuadro frenaba la reproducción)', () => {
    const { radar, box } = radarWithBox(Visibility3dAnnotationsType.VideoAndRadar);
    const video = box.parent;
    const whereWhileDrawing = () => {
      (radar.scene.onBeforeRender as () => void)();
      const where = box.parent;
      (radar.scene.onAfterRender as () => void)();
      expect(box.parent).toBe(video);
      return where;
    };
    expect(whereWhileDrawing()).toBe(radar.groupObject);
    radar.setVisible(false);
    expect(whereWhileDrawing()).toBe(video);
    // Desde el primer cuadro en que vuelve a verse.
    radar.setVisible(true);
    expect(whereWhileDrawing()).toBe(radar.groupObject);
  });

  it('«solo en el radar» ordena las escenas una vez, no en cada cuadro, y no deja salir los dibujos al video', () => {
    const { engine, radar, box } = radarWithBox(Visibility3dAnnotationsType.RadarOnly);
    let orders = 0;
    engine.on('orderPreStage', () => (orders += 1));
    radar.setVisible(false);
    // Un solo cambio de orden, como al agregar otro dibujo.
    engine.markOrderAsDirty();
    for (let i = 0; i < 3; i += 1) {
      engine.markRenderAsDirty();
      engine.render();
    }
    expect(orders).toBe(1);
    expect(box.parent).toBe(radar.groupObject);
  });

  it('los dibujos que solo viven en el radar se desvanecen con él, también si algo reordena las escenas a mitad', () => {
    const { engine, radar, drawing } = radarWithBox(Visibility3dAnnotationsType.RadarOnly);
    radar.setOpacity(0.25);
    for (let i = 0; i < 2; i += 1) {
      engine.markOrderAsDirty();
      engine.render();
      expect(drawing.opacity).toBe(0.25);
    }
    radar.setVisibility3dAnnotations(Visibility3dAnnotationsType.VideoOnly);
    expect(drawing.opacity).toBe(1);
  });

  it('un radar dentro de un grupo 3D no se traga a su propio grupo al crearse', () => {
    const { context } = createRadar(1);
    class Group3d extends BaseObjectRenderer {
      constructor() {
        super(context, 'grupo', createBaseRendererOptions({ is3d: { checked: true } }, 'grupo', 'db'), VideoComponentType.Group);
      }
    }
    const group = ready(new Group3d());
    const options = { ...createFieldRadarOptions(), visibility3dAnnotations: { selected: Visibility3dAnnotationsType.RadarOnly } };
    const radar = ready(new FieldRadarRenderer(context, 'radar-en-grupo', options));
    radar.setParentId('grupo', VideoComponentType.Group);
    radar.updateHierarchy();
    expect(radar.rootGroupObject.parent).toBe(group.groupObject);
    // Antes: «Maximum call stack size exceeded».
    group.setOpacity(0.5);
    expect(radar.opacity).toBeCloseTo(0.5);
  });

  it('las piezas que el radar muestra adentro se dibujan según su orden (la más grande debajo)', () => {
    const { context, engine } = createRadar(1);
    class Piece extends BaseObjectRenderer {
      readonly mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
      constructor(id: string, order: number) {
        super(context, id, createBaseRendererOptions({ is3d: { checked: true }, order }, id, 'db'), VideoComponentType.ShapePlanar);
        this.addMesh(this.mesh, 'pieza', true, false, this.groupObject);
      }
    }
    const options = { ...createFieldRadarOptions(), visibility3dAnnotations: { selected: Visibility3dAnnotationsType.RadarOnly } };
    const radar = ready(new FieldRadarRenderer(context, 'radar-orden', options));
    const first = ready(new Piece('primera', 3));
    const second = ready(new Piece('segunda', 2));
    for (const renderer of [radar, first, second]) renderer.setParentId('grupo-suelto', null);
    engine.render();
    expect(first.rootGroupObject.parent).toBe(radar.groupObject);
    expect(first.mesh.renderOrder).toBeGreaterThan(second.mesh.renderOrder);
    first.setOrder(2);
    second.setOrder(3);
    engine.render();
    expect(first.mesh.renderOrder).toBeLessThan(second.mesh.renderOrder);
  });

  it('en 3D usa su camara virtual o la del lienzo', () => {
    const { engine, radar } = createRadar(1, { is3d: { checked: true } });
    radar.setUseCamera3d(true);
    expect((radar.scene.userData as SceneUserData).camera).toBe(radar.camera3d);
    radar.setUseCamera3d(false);
    // Sin cámara propia la escena no fija ninguna: el motor usa la activa (la calibrada si hay).
    expect((radar.scene.userData as SceneUserData).camera).toBeUndefined();
    expect(engine.getActiveCamera3d()).toBe(engine.getCamera3d());
    const positions: number[] = [];
    radar.camera3dUpdated$.subscribe(() => positions.push(radar.camera3d.position.z));
    radar.setCamera3d({ ...createFieldRadarOptions().camera3d, position: { x: { value: 0.5 }, y: { value: 1 }, z: { value: 2 } } });
    expect(positions).toEqual([2]);
  });
});
