import type { AnnotationDocument } from '../../core/services/database/annotation-database';
import { formatSequenceTime } from '../../core/utils/time.utils';

type AnimationLike = { duration?: unknown; delay?: unknown };

function checked(options: Record<string, any>, key: string): boolean {
  return options[key]?.checked === true;
}

function transitionDuration(options: Record<string, any>, kind: 'In' | 'Out', itemDuration: number): number {
  if (!checked(options, `hasTransition${kind}`)) return 0;
  const animations = options[`transitions${kind}`]?.values;
  if (!Array.isArray(animations)) return 0;
  const duration = animations.reduce((longest: number, value: AnimationLike) => {
    const animation = Math.max(0, Number(value?.duration) || 0);
    const delay = kind === 'In' ? Math.max(0, Number(value?.delay) || 0) : 0;
    return Math.max(longest, animation + delay);
  }, 0);
  return Math.min(Math.max(0, itemDuration), duration);
}

/** Lo que la línea de tiempo muestra de un dibujo: sus transiciones y, en la ayuda, todo lo demás. */
export function drawingTimelineVisual(item: AnnotationDocument, hasChildren: boolean): {
  transitionIn: number;
  transitionOut: number;
  hint: string;
} {
  const options = item.options ?? {};
  const duration = Math.max(0, item.endTime - item.startTime);
  const transitionIn = transitionDuration(options, 'In', duration);
  const transitionOut = transitionDuration(options, 'Out', duration);
  const states = [
    ...(checked(options, 'isLocked') ? ['bloqueado'] : []),
    ...(options['isVisible']?.checked === false ? ['oculto'] : []),
    ...(hasChildren ? ['grupo'] : []),
    ...(checked(options, 'isChromaKey') ? ['detrás de los jugadores (croma)'] : []),
    ...(checked(options, 'is3d') ? ['fijado a la cancha'] : []),
  ];

  const details = [
    item.name || 'Dibujo',
    `${formatSequenceTime(item.startTime, 2)}–${formatSequenceTime(item.endTime, 2)}`,
    `duración ${formatSequenceTime(duration, 2)}`,
  ];
  if (transitionIn) details.push(`entrada ${formatSequenceTime(transitionIn, 2)}`);
  if (transitionOut) details.push(`salida ${formatSequenceTime(transitionOut, 2)}`);
  if (states.length) details.push(states.join(', '));
  return { transitionIn, transitionOut, hint: details.join(' · ') };
}
