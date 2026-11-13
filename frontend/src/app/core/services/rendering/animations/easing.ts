// Curvas de aceleracion: transforman el progreso lineal (0..1) en otro que
// arranca lento, frena al final, rebota, etc. Son las formulas clasicas de
// interpolacion; todas valen 0 en 0 y 1 en 1.

export enum AnimationEasing {
  Linear = 'linear',
  EaseInQuad = 'easeInQuad',
  EaseOutQuad = 'easeOutQuad',
  EaseInOutQuad = 'easeInOutQuad',
  EaseInCubic = 'easeInCubic',
  EaseOutCubic = 'easeOutCubic',
  EaseInOutCubic = 'easeInOutCubic',
  EaseInQuart = 'easeInQuart',
  EaseOutQuart = 'easeOutQuart',
  EaseInOutQuart = 'easeInOutQuart',
  EaseInQuint = 'easeInQuint',
  EaseOutQuint = 'easeOutQuint',
  EaseInOutQuint = 'easeInOutQuint',
  EaseInSine = 'easeInSine',
  EaseOutSine = 'easeOutSine',
  EaseInOutSine = 'easeInOutSine',
  EaseInExpo = 'easeInExpo',
  EaseOutExpo = 'easeOutExpo',
  EaseInOutExpo = 'easeInOutExpo',
  EaseInCirc = 'easeInCirc',
  EaseOutCirc = 'easeOutCirc',
  EaseInOutCirc = 'easeInOutCirc',
  EaseInBack = 'easeInBack',
  EaseOutBack = 'easeOutBack',
  EaseInOutBack = 'easeInOutBack',
  EaseInElastic = 'easeInElastic',
  EaseOutElastic = 'easeOutElastic',
  EaseInOutElastic = 'easeInOutElastic',
  EaseInBounce = 'easeInBounce',
  EaseOutBounce = 'easeOutBounce',
  EaseInOutBounce = 'easeInOutBounce',
}

type EaseFn = (t: number) => number;

/** Version "frenando" de una curva "arrancando lento" (espejo). */
const out = (easeIn: EaseFn): EaseFn => (t) => 1 - easeIn(1 - t);
/** Primera mitad con la curva de entrada y segunda con la de salida. */
const inOut = (easeIn: EaseFn): EaseFn => (t) => (t < 0.5 ? easeIn(t * 2) / 2 : 1 - easeIn((1 - t) * 2) / 2);

const power = (exponent: number): EaseFn => (t) => t ** exponent;
const sine: EaseFn = (t) => 1 - Math.cos((t * Math.PI) / 2);
const expo: EaseFn = (t) => (t === 0 ? 0 : 2 ** (10 * t - 10));
const circ: EaseFn = (t) => 1 - Math.sqrt(1 - t * t);
/** Retrocede un poco antes de avanzar. */
const BackOvershoot = 1.70158;
const back: EaseFn = (t) => (BackOvershoot + 1) * t ** 3 - BackOvershoot * t * t;
/** Oscila como un resorte. */
const elastic: EaseFn = (t) => (t === 0 || t === 1 ? t : -(2 ** (10 * t - 10)) * Math.sin((t * 10 - 10.75) * ((2 * Math.PI) / 3)));
/** Rebota como una pelota al caer. */
const bounceOut: EaseFn = (t) => {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) {
    return n * t * t;
  }
  if (t < 2 / d) {
    const u = t - 1.5 / d;
    return n * u * u + 0.75;
  }
  if (t < 2.5 / d) {
    const u = t - 2.25 / d;
    return n * u * u + 0.9375;
  }
  const u = t - 2.625 / d;
  return n * u * u + 0.984375;
};
const bounceIn: EaseFn = (t) => 1 - bounceOut(1 - t);

const Functions: Readonly<Record<AnimationEasing, EaseFn>> = {
  [AnimationEasing.Linear]: (t) => t,
  [AnimationEasing.EaseInQuad]: power(2),
  [AnimationEasing.EaseOutQuad]: out(power(2)),
  [AnimationEasing.EaseInOutQuad]: inOut(power(2)),
  [AnimationEasing.EaseInCubic]: power(3),
  [AnimationEasing.EaseOutCubic]: out(power(3)),
  [AnimationEasing.EaseInOutCubic]: inOut(power(3)),
  [AnimationEasing.EaseInQuart]: power(4),
  [AnimationEasing.EaseOutQuart]: out(power(4)),
  [AnimationEasing.EaseInOutQuart]: inOut(power(4)),
  [AnimationEasing.EaseInQuint]: power(5),
  [AnimationEasing.EaseOutQuint]: out(power(5)),
  [AnimationEasing.EaseInOutQuint]: inOut(power(5)),
  [AnimationEasing.EaseInSine]: sine,
  [AnimationEasing.EaseOutSine]: out(sine),
  [AnimationEasing.EaseInOutSine]: inOut(sine),
  [AnimationEasing.EaseInExpo]: expo,
  [AnimationEasing.EaseOutExpo]: out(expo),
  [AnimationEasing.EaseInOutExpo]: inOut(expo),
  [AnimationEasing.EaseInCirc]: circ,
  [AnimationEasing.EaseOutCirc]: out(circ),
  [AnimationEasing.EaseInOutCirc]: inOut(circ),
  [AnimationEasing.EaseInBack]: back,
  [AnimationEasing.EaseOutBack]: out(back),
  [AnimationEasing.EaseInOutBack]: inOut(back),
  [AnimationEasing.EaseInElastic]: elastic,
  [AnimationEasing.EaseOutElastic]: out(elastic),
  [AnimationEasing.EaseInOutElastic]: inOut(elastic),
  [AnimationEasing.EaseInBounce]: bounceIn,
  [AnimationEasing.EaseOutBounce]: bounceOut,
  [AnimationEasing.EaseInOutBounce]: inOut(bounceIn),
};

/** Aplica la curva a un progreso 0..1 (fuera de rango se limita; desconocida = lineal). */
export function applyEasing(easing: AnimationEasing | string | undefined, progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  const fn = Functions[(easing ?? AnimationEasing.Linear) as AnimationEasing] ?? Functions[AnimationEasing.Linear];
  return fn(t);
}

/** Nombres en espanol para el selector de la interfaz. */
export const AnimationEasingLabels: ReadonlyArray<{ easing: AnimationEasing; label: string }> = [
  { easing: AnimationEasing.Linear, label: 'Lineal' },
  ...(['Quad', 'Cubic', 'Quart', 'Quint', 'Sine', 'Expo', 'Circ', 'Back', 'Elastic', 'Bounce'] as const).flatMap((name) => {
    const spanish: Record<typeof name, string> = {
      Quad: 'cuadrática',
      Cubic: 'cúbica',
      Quart: 'cuártica',
      Quint: 'quíntica',
      Sine: 'seno',
      Expo: 'exponencial',
      Circ: 'circular',
      Back: 'con retroceso',
      Elastic: 'elástica',
      Bounce: 'con rebote',
    };
    return [
      { easing: `easeIn${name}` as AnimationEasing, label: `Arranque suave (${spanish[name]})` },
      { easing: `easeOut${name}` as AnimationEasing, label: `Frenado suave (${spanish[name]})` },
      { easing: `easeInOut${name}` as AnimationEasing, label: `Arranque y frenado suaves (${spanish[name]})` },
    ];
  }),
];
