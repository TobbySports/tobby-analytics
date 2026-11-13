// Una cancha como datos: trazos (linea continua o punteada), puntos y
// textos, en coordenadas normalizadas: el largo mide 1 y el ancho
// `ancho/largo`. Se dibuja igual en WebGL o en un Canvas 2D.

export type FieldPathCommand =
  | { kind: 'move'; x: number; y: number }
  | { kind: 'line'; x: number; y: number }
  | { kind: 'arc'; x: number; y: number; radius: number; startAngle: number; endAngle: number; clockwise: boolean };

/** Trazo con la misma interfaz que `CanvasRenderingContext2D` / `THREE.Shape`. */
export class FieldPath {
  readonly commands: FieldPathCommand[] = [];

  moveTo(x: number, y: number): this {
    this.commands.push({ kind: 'move', x, y });
    return this;
  }

  lineTo(x: number, y: number): this {
    this.commands.push({ kind: 'line', x, y });
    return this;
  }

  /** Arco alrededor de (x, y); angulos en radianes; `clockwise` = angulos decrecientes. */
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, clockwise = false): this {
    this.commands.push({ kind: 'arc', x, y, radius, startAngle, endAngle, clockwise });
    return this;
  }
}

export type FieldLineStyle = 'line' | 'dashed';

export interface FieldPathDrawing {
  name: string;
  style: FieldLineStyle;
  path: FieldPath;
}

export interface FieldPointDrawing {
  name: string;
  x: number;
  y: number;
}

export interface FieldLabelDrawing {
  name: string;
  text: string;
  x: number;
  y: number;
  /** Girado 180 grados (los numeros del lado de enfrente). */
  upsideDown: boolean;
}

export interface FieldDrawing {
  /** Largo y ancho normalizados (largo = 1). */
  length: number;
  width: number;
  paths: FieldPathDrawing[];
  points: FieldPointDrawing[];
  labels: FieldLabelDrawing[];
}

/**
 * Cuanto gira un arco, con la misma regla que canvas y three.js: angulos
 * iguales = nada; si no, la diferencia llevada a (0, 2PI] (vuelta completa
 * si difieren en multiplos de 2PI), negativa con `clockwise`.
 */
export function arcSweep(command: { startAngle: number; endAngle: number; clockwise: boolean }): number {
  const fullTurn = 2 * Math.PI;
  let sweep = command.endAngle - command.startAngle;
  const samePoints = Math.abs(sweep) < Number.EPSILON;
  if (samePoints) {
    return 0;
  }
  sweep = ((sweep % fullTurn) + fullTurn) % fullTurn;
  if (sweep < Number.EPSILON) {
    sweep = fullTurn;
  }
  if (command.clockwise) {
    sweep = sweep === fullTurn ? -fullTurn : sweep - fullTurn;
  }
  return sweep;
}

/**
 * Puntos de un trazo para dibujarlo como polilinea. Cada `moveTo` empieza
 * otra polilinea; los arcos se dividen en `segmentsPerTurn` partes por vuelta
 * (minimo 2 por arco). Como en canvas, un arco se une con una linea al punto
 * anterior.
 */
export function samplePath(path: FieldPath, segmentsPerTurn = 64): number[][][] {
  const polylines: number[][][] = [];
  let current: number[][] | null = null;
  const push = (x: number, y: number) => {
    if (!current) {
      current = [];
      polylines.push(current);
    }
    current.push([x, y]);
  };
  for (const command of path.commands) {
    if (command.kind === 'move') {
      current = [];
      polylines.push(current);
      current.push([command.x, command.y]);
    } else if (command.kind === 'line') {
      push(command.x, command.y);
    } else {
      const sweep = arcSweep(command);
      const steps = Math.max(2, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * segmentsPerTurn));
      for (let i = 0; i <= steps; i++) {
        const angle = command.startAngle + (sweep * i) / steps;
        push(command.x + command.radius * Math.cos(angle), command.y + command.radius * Math.sin(angle));
      }
    }
  }
  return polylines.filter((v) => v.length >= 2);
}

/** Lo que se usa de un canvas 2D para dibujar una cancha. */
export interface FieldCanvas2d {
  lineWidth: number;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void;
  setLineDash(segments: number[]): void;
  stroke(): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number): void;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
}

/**
 * Dibuja la cancha en un canvas 2D ya escalado a coordenadas normalizadas
 * (el llamador fija la transformacion, el color y el grosor).
 */
export function drawFieldOnCanvas2d(ctx: FieldCanvas2d, drawing: FieldDrawing, dash = 0.02): void {
  for (const { style, path } of drawing.paths) {
    ctx.beginPath();
    for (const command of path.commands) {
      if (command.kind === 'move') {
        ctx.moveTo(command.x, command.y);
      } else if (command.kind === 'line') {
        ctx.lineTo(command.x, command.y);
      } else {
        ctx.arc(command.x, command.y, command.radius, command.startAngle, command.endAngle, command.clockwise);
      }
    }
    ctx.setLineDash(style === 'dashed' ? [dash, dash] : []);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  const size = ctx.lineWidth;
  for (const point of drawing.points) {
    ctx.fillRect(point.x - size * 0.5, point.y - size * 0.5, size, size);
  }
  for (const label of drawing.labels) {
    ctx.save();
    ctx.translate(label.x, label.y);
    if (label.upsideDown) {
      ctx.rotate(Math.PI);
    }
    ctx.fillText(label.text, 0, 0);
    ctx.restore();
  }
}
