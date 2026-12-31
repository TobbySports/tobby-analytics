import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createBaseRendererOptions } from '../../../factories/rendering/base-renderer-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { BaseObjectRenderer, type RenderingContext } from '../base-object.renderer';
import { type GpuRenderer, RenderEngine } from '../render-engine';
import { InputOrder, RenderingCanvasType, type RendererUserData } from '../rendering.model';
import { CanvasInputController, setRayFromCamera, type CanvasInputEvent } from './canvas-input.controller';

class Square extends BaseObjectRenderer {
  readonly mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.4, 0.4),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
  );
  constructor(
    context: RenderingContext,
    id: string,
    priority = InputOrder.Default,
    selectable = true,
  ) {
    super(
      context,
      id,
      createBaseRendererOptions({ isSelectable: { checked: selectable } }, id, 'db'),
      VideoComponentType.ShapePlanar,
    );
    this.addMesh(this.mesh, id, true, false, this.groupObject, priority);
    this.create();
    this.markAsReady();
    this.setPosition(8 / 9, 0.5, 0);
  }
  protected override onDestroy(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const destroy of cleanup.splice(0)) destroy();
});
function setup(minZoom: number | null = null) {
  let target: THREE.WebGLRenderTarget | null = null;
  const gpu: GpuRenderer = {
    autoClear: true,
    outputColorSpace: '',
    setPixelRatio() {},
    setSize() {},
    setViewport() {},
    getRenderTarget: () => target,
    setRenderTarget: (value) => {
      target = value;
    },
    setClearAlpha() {},
    clear() {},
    clearDepth() {},
    render() {},
    dispose() {},
  };
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 900;
  canvas.style.cursor = 'crosshair';
  document.body.append(canvas);
  canvas.getBoundingClientRect = () => ({ left: 100, top: 50, width: 800, height: 450 }) as DOMRect;
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  const engine = new RenderEngine({ centerOnMedia: true, gpuRendererFactory: () => gpu });
  engine.setup(canvas);
  engine.render();
  const input = new CanvasInputController(engine, true, minZoom);
  input.attach(canvas);
  const context: RenderingContext = {
    renderEngine: engine,
    allowEdition: true,
    canvasType: RenderingCanvasType.Annotation,
    timeCode: null,
    getMedia: () => null,
    addSelectableObject: (object) => input.addSelectableObject(object),
    removeSelectableObjects: (id) => input.removeSelectableObjects(id),
  };
  const events: CanvasInputEvent[] = [];
  input.events$.subscribe((event) => events.push(event));
  const selected: (readonly string[])[] = [];
  input.selection$.subscribe((ids) => selected.push(ids));
  cleanup.push(() => {
    engine.tearDown();
    input.destroy();
    canvas.remove();
  });
  const pointer = (type: string, x = 500, y = 275, properties: object = {}) => {
    const event = new MouseEvent(type, {
      clientX: x,
      clientY: y,
      bubbles: true,
      cancelable: true,
      ...properties,
    });
    Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
    canvas.dispatchEvent(event);
    return event;
  };
  return { input, canvas, engine, context, events, selected, pointer };
}

describe('entrada del lienzo', () => {
  it('mantiene el desplazamiento relativo al vídeo al redimensionar', () => {
    const { engine } = setup();
    engine.moveCamera2d(0.2, 0.1);
    engine.setSize(900, 900);
    engine.render();
    expect(engine.getCamera2dCenter().x).toBeCloseTo(0.5 + 0.2);
    expect(engine.getCamera2dCenter().y).toBeCloseTo(0.6);
  });

  it('permite activar la selección de una malla creada con selección desactivada', () => {
    const { context, input } = setup();
    const square = new Square(context, 'a', InputOrder.Default, false);
    expect(input.pick(500, 275)).toBeNull();
    square.getOptions().isSelectable.checked = true;
    expect(input.pick(500, 275)?.rendererId).toBe('a');
  });
  it('amplía sobre el cursor con tamaño CSS distinto y restaura la calidad elegida', () => {
    const { canvas, input, engine } = setup();
    engine.setResolutionFactor(0.5);
    engine.render();
    const before = input.worldPoint(700, 150)!;
    const wheel = new WheelEvent('wheel', {
      clientX: 700,
      clientY: 150,
      deltaY: -100,
      cancelable: true,
    });
    canvas.dispatchEvent(wheel);
    const after = input.worldPoint(700, 150)!;
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(wheel.defaultPrevented).toBe(true);
    expect(engine.getResolutionFactor()).toBe(0.5);
    expect(engine.getEffectiveResolutionFactor()).toBe(1);
    canvas.dispatchEvent(new MouseEvent('dblclick', { clientX: 700, clientY: 150 }));
    expect(engine.getEffectiveResolutionFactor()).toBe(0.5);
    expect(engine.getCamera2dCenter().x).toBeCloseTo(8 / 9);
  });

  it('con zoom mínimo, alejar no achica el video: al llegar al encuadre vuelve a centrarlo', () => {
    const { canvas, engine } = setup(1);
    const wheel = (deltaY: number, clientX: number, clientY: number) => canvas.dispatchEvent(new WheelEvent('wheel', { clientX, clientY, deltaY, cancelable: true }));
    // Ampliar sobre una esquina corre el centro hacia ella.
    wheel(-100, 850, 80);
    wheel(-100, 850, 80);
    expect(engine.getCamera2dZoom()).toBeGreaterThan(1);
    expect(engine.getCamera2dCenter().x).not.toBeCloseTo(8 / 9);
    for (let i = 0; i < 5; i++) wheel(100, 150, 400);
    expect(engine.getCamera2dZoom()).toBe(1);
    expect(engine.getCamera2dCenter().x).toBeCloseTo(8 / 9);
    expect(engine.getCamera2dCenter().y).toBeCloseTo(0.5);
    // Sin límite (pizarras, 3D) se puede seguir alejando.
    const free = setup();
    free.canvas.dispatchEvent(new WheelEvent('wheel', { clientX: 150, clientY: 400, deltaY: 100, cancelable: true }));
    expect(free.engine.getCamera2dZoom()).toBeLessThan(1);
  });

  it('con el filtro de desplazamiento, el botón izquierdo mueve la vista y sin arrastrar sigue siendo clic', () => {
    const { input, pointer, engine, events } = setup();
    input.setPanFilter((hit) => hit === null);
    const before = { ...engine.getCamera2dCenter() };
    pointer('pointerdown', 500, 275, { button: 0 });
    pointer('pointermove', 590, 320);
    pointer('pointerup', 590, 320, { button: 0 });
    expect(engine.getCamera2dCenter().x).toBeCloseTo(before.x - 90 / 450);
    expect(engine.getCamera2dCenter().y).toBeCloseTo(before.y - 45 / 450);
    expect(events.some((e) => e.kind === 'dragstart' || e.kind === 'drag')).toBe(false);
    const moved = { ...engine.getCamera2dCenter() };
    pointer('pointerdown', 500, 275, { button: 0 });
    pointer('pointermove', 501, 276);
    pointer('pointerup', 501, 276, { button: 0 });
    expect(engine.getCamera2dCenter()).toEqual(moved);
    expect(events.at(-1)?.kind).toBe('click');
    // Si el filtro dice que no (ej. sobre un dibujo), el arrastre es un gesto de edición.
    input.setPanFilter(() => false);
    pointer('pointerdown', 500, 275, { button: 0 });
    pointer('pointermove', 560, 300);
    pointer('pointerup', 560, 300, { button: 0 });
    expect(engine.getCamera2dCenter()).toEqual(moved);
    expect(events.at(-1)?.kind).toBe('dragend');
  });

  it('con límites, la vista ampliada no sale del video al desplazarse ni al ampliar en una esquina', () => {
    const { canvas, engine, input, pointer } = setup(1);
    const bounds = { x: 0, y: 0, width: 16 / 9, height: 1 };
    engine.setCamera2dBounds(bounds);
    const visible = () => {
      const tl = input.worldPoint(100, 50)!;
      const br = input.worldPoint(900, 500)!;
      return { left: tl.x, top: tl.y, right: br.x, bottom: br.y };
    };
    const inside = () => {
      const v = visible();
      expect(v.left).toBeGreaterThanOrEqual(-1e-6);
      expect(v.top).toBeGreaterThanOrEqual(-1e-6);
      expect(v.right).toBeLessThanOrEqual(bounds.width + 1e-6);
      expect(v.bottom).toBeLessThanOrEqual(bounds.height + 1e-6);
    };
    // Ampliar en la esquina de arriba a la izquierda.
    for (let i = 0; i < 4; i++) canvas.dispatchEvent(new WheelEvent('wheel', { clientX: 102, clientY: 52, deltaY: -100, cancelable: true }));
    expect(engine.getCamera2dZoom()).toBeGreaterThan(1);
    inside();
    // Arrastrar mucho hacia abajo a la derecha (mueve la vista hacia arriba a la izquierda).
    pointer('pointerdown', 500, 275, { button: 1 });
    pointer('pointermove', 890, 495);
    pointer('pointerup', 890, 495, { button: 1 });
    inside();
    pointer('pointerdown', 500, 275, { button: 1 });
    pointer('pointermove', 110, 60);
    pointer('pointerup', 110, 60, { button: 1 });
    inside();
    // Sin zoom no hay límite que aplicar: se ve el lienzo entero.
    canvas.dispatchEvent(new MouseEvent('dblclick', { clientX: 500, clientY: 275 }));
    expect(engine.getCamera2dZoom()).toBe(1);
  });

  it('desplaza con botón central y Escape restaura la cámara', () => {
    const { canvas, pointer, engine } = setup();
    const before = { ...engine.getCamera2dCenter() };
    pointer('pointerdown', 500, 275, { button: 1 });
    pointer('pointermove', 590, 320);
    expect(engine.getCamera2dCenter().x).toBeCloseTo(before.x - 90 / 450);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    expect(engine.getCamera2dCenter()).toEqual(before);
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(1);
  });

  it('espacio más arrastre termina y la pérdida de foco libera el gesto', () => {
    const { canvas, pointer, engine } = setup();
    canvas.releasePointerCapture = () => canvas.dispatchEvent(new Event('lostpointercapture'));
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    pointer('pointerdown');
    pointer('pointermove', 550);
    pointer('pointerup', 550);
    const moved = { ...engine.getCamera2dCenter() };
    expect(moved.x).toBeLessThan(8 / 9);
    pointer('pointerdown');
    pointer('pointermove', 600);
    window.dispatchEvent(new Event('blur'));
    expect(engine.getCamera2dCenter()).toEqual(moved);
    expect(canvas.style.cursor).toBe('crosshair');
  });

  it('elige por prioridad y omite objetos bloqueados u ocultos', () => {
    const { context, input } = setup();
    const bottom = new Square(context, 'bottom');
    const top = new Square(context, 'top', InputOrder.EditionPoint);
    expect(input.pick(500, 275)?.rendererId).toBe('top');
    top.getOptions().isLocked.checked = true;
    expect(input.pick(500, 275)?.rendererId).toBe('bottom');
    bottom.setVisible(false);
    expect(input.pick(500, 275)).toBeNull();
  });

  it('no exige puntería: vale tocar al lado de una línea fina o dentro de un aro', () => {
    const { input, context } = setup();
    const figure = (id: string, geometry: THREE.BufferGeometry, x: number, pickRadius?: number) => {
      const renderer = new Square(context, id);
      renderer.mesh.geometry.dispose();
      renderer.mesh.geometry = geometry as THREE.PlaneGeometry;
      if (pickRadius) (renderer.mesh.userData as RendererUserData).pickRadius = pickRadius;
      renderer.setPosition(x, 0.5, 0);
      input.addSelectableObject(renderer.mesh);
      return renderer;
    };
    // 450 px = 1 de alto: la línea mide menos de 1 px y el aro, 22 px de radio.
    figure('línea', new THREE.PlaneGeometry(0.4, 0.002), 0.5);
    figure('aro', new THREE.RingGeometry(0.048, 0.05, 32), 1.2, 0.05);
    const at = (x: number, y: number, seenOnly = false) => input.pick(100 + x * 450, 50 + 0.5 * 450 + y, seenOnly)?.rendererId ?? null;
    expect([at(0.5, 0), at(0.5, 6), at(0.5, 14)]).toEqual(['línea', 'línea', null]);
    expect([at(1.2, 0), at(1.2, 12), at(1.2, 40)]).toEqual(['aro', 'aro', null]);
    // El borrador tiene su propia goma: solo cuenta lo que toca.
    expect([at(0.5, 6, true), at(1.2, 0, true)]).toEqual([null, null]);
  });

  it('en un aro enorme, el medio sigue siendo el vídeo', () => {
    const { input, context } = setup();
    const renderer = new Square(context, 'aro');
    renderer.mesh.geometry.dispose();
    renderer.mesh.geometry = new THREE.RingGeometry(0.4, 0.402, 64) as unknown as THREE.PlaneGeometry;
    (renderer.mesh.userData as RendererUserData).pickRadius = 0.402;
    input.addSelectableObject(renderer.mesh);
    const x = 100 + (8 / 9) * 450;
    expect(input.pick(x + 100, 275)).toBeNull();
    expect(input.pick(x + 184, 275)?.rendererId).toBe('aro');
  });

  it('selecciona, alterna con Shift y retira la selección al destruir el objeto', () => {
    const { context, pointer, selected } = setup();
    const square = new Square(context, 'a');
    pointer('pointerdown');
    pointer('pointerup');
    expect(selected.at(-1)).toEqual(['a']);
    pointer('pointerdown', 500, 275, { shiftKey: true });
    pointer('pointerup', 500, 275, { shiftKey: true });
    expect(selected.at(-1)).toEqual([]);
    pointer('pointerdown');
    pointer('pointerup');
    square.destroy();
    expect(selected.at(-1)).toEqual([]);
  });

  it('como la referencia: Ctrl/Cmd elige la pieza misma (no suma a la selección) y sólo Mayús suma', () => {
    const { context, pointer, selected, input } = setup();
    new Square(context, 'a');
    const asked: [string, boolean][] = [];
    input.selectionTarget = (id, inner) => (asked.push([id, inner]), inner ? `${id}-pieza` : `${id}-grupo`);
    pointer('pointerdown');
    pointer('pointerup');
    expect(selected.at(-1)).toEqual(['a-grupo']);
    pointer('pointerdown', 500, 275, { ctrlKey: true });
    pointer('pointerup', 500, 275, { ctrlKey: true });
    // Ctrl no suma: reemplaza la selección por la pieza.
    expect(selected.at(-1)).toEqual(['a-pieza']);
    expect(asked.map(([, inner]) => inner)).toEqual([false, true]);
  });

  it('emite un gesto de edición con delta total y cancelación, sin convertirlo en clic', () => {
    const { context, pointer, canvas, events } = setup();
    new Square(context, 'a');
    pointer('pointerdown');
    pointer('pointermove', 545);
    expect(events.map((e) => e.kind)).toEqual(['dragstart', 'drag']);
    expect(events.at(-1)?.delta.x).toBeCloseTo(0.1);
    canvas.dispatchEvent(new Event('pointercancel'));
    expect(events.at(-1)?.kind).toBe('cancel');
    pointer('pointerup', 545);
    expect(events.some((e) => e.kind === 'click')).toBe(false);
  });

  it('un grupo bloqueado impide elegir sus hijos y cambiar isSelectable se aplica al instante', () => {
    const { context, input } = setup();
    const parent = new Square(context, 'parent');
    const child = new Square(context, 'child', InputOrder.EditionPoint);
    child.setParentId('parent', VideoComponentType.ShapePlanar);
    child.setPosition(0, 0, 0);
    parent.getOptions().isLocked.checked = true;
    expect(input.pick(500, 275)).toBeNull();
    parent.getOptions().isLocked.checked = false;
    child.getOptions().isSelectable.checked = false;
    expect(input.pick(500, 275)?.rendererId).toBe('parent');
  });

  it('clear cancela una edición al cambiar de timeline y elimina objetivos anteriores', () => {
    const { context, input, pointer, events } = setup();
    new Square(context, 'old');
    pointer('pointerdown');
    pointer('pointermove', 545);
    input.clear();
    expect(events.at(-1)?.kind).toBe('cancel');
    expect(input.pick(500, 275)).toBeNull();
    pointer('pointerup');
    expect(events.at(-1)?.kind).toBe('cancel');
  });

  it('desmontar elimina los listeners y restaura el elemento', () => {
    const { input, canvas, engine, pointer, events } = setup();
    input.attach(canvas);
    input.detach();
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 500, clientY: 275 }));
    pointer('pointerdown');
    pointer('pointerup');
    expect(events).toEqual([]);
    expect(engine.getCamera2dZoom()).toBe(1);
    expect(canvas.tabIndex).toBe(-1);
    expect(canvas.style.cursor).toBe('crosshair');
  });
});

describe('rayo del ratón con la cámara de la cancha calibrada', () => {
  it('una cámara de proyección propia da el mismo rayo que su equivalente de perspectiva', () => {
    const perspective = new THREE.PerspectiveCamera(50, 16 / 9, 0.01, 100);
    perspective.position.set(0.5, -0.4, 0.3);
    perspective.lookAt(0.5, 0.3, 0);
    perspective.updateMatrixWorld();
    // Como `fieldCalibrationCamera`: matriz del mundo identidad y todo en la proyección.
    const calibrated = new THREE.Camera();
    calibrated.matrixAutoUpdate = false;
    calibrated.projectionMatrix.copy(perspective.projectionMatrix).multiply(perspective.matrixWorldInverse);
    calibrated.projectionMatrixInverse.copy(calibrated.projectionMatrix).invert();

    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ndc = new THREE.Vector2(0.2, -0.3);
    const expected = new THREE.Raycaster();
    expected.setFromCamera(ndc, perspective);
    const actual = new THREE.Raycaster();
    setRayFromCamera(actual, ndc, calibrated);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    expect(actual.ray.direction.angleTo(expected.ray.direction)).toBeLessThan(1e-6);
    // El origen está sobre la misma recta.
    expect(expected.ray.distanceSqToPoint(actual.ray.origin)).toBeLessThan(1e-10);

    // Y encuentra un cubo apoyado en el césped justo donde apunta el ratón.
    const hit = new THREE.Vector3();
    expected.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), hit);
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.02), new THREE.MeshBasicMaterial());
    cube.position.set(hit.x, hit.y, 0.01);
    cube.updateMatrixWorld();
    expect(actual.intersectObject(cube, false).length).toBeGreaterThan(0);
  });
});
