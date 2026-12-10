import type { TimelineItemState } from '../../core/components/timeline/timeline.component';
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

function state(id: TimelineItemState['id'], label: string, text: string): TimelineItemState {
  return { id, label, text };
}

/** Convierte opciones persistidas del dibujo en estados legibles por la línea de tiempo. */
export function drawingTimelineVisual(item: AnnotationDocument, hasChildren: boolean): {
  transitionIn: number;
  transitionOut: number;
  states: readonly TimelineItemState[];
  hint: string;
} {
  const options = item.options ?? {};
  const duration = Math.max(0, item.endTime - item.startTime);
  const transitionIn = transitionDuration(options, 'In', duration);
  const transitionOut = transitionDuration(options, 'Out', duration);
  const states: TimelineItemState[] = [];
  if (checked(options, 'isLocked')) states.push(state('locked', 'Bloqueado', '🔒'));
  if (hasChildren) states.push(state('group', 'Grupo', 'G'));
  if (checked(options, 'isChromaKey')) states.push(state('chroma', 'Chroma', 'C'));
  if (checked(options, 'is3d')) states.push(state('3d', '3D', '3D'));

  const details = [
    item.name || 'Dibujo',
    `${formatSequenceTime(item.startTime, 2)}–${formatSequenceTime(item.endTime, 2)}`,
    `duración ${formatSequenceTime(duration, 2)}`,
  ];
  if (transitionIn) details.push(`entrada ${formatSequenceTime(transitionIn, 2)}`);
  if (transitionOut) details.push(`salida ${formatSequenceTime(transitionOut, 2)}`);
  if (states.length) details.push(states.map((value) => value.label).join(', '));
  return { transitionIn, transitionOut, states, hint: details.join(' · ') };
}
