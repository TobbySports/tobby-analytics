/** Qué se busca en los eventos. */
export enum SearchTermType {
  Code = 'code', Tag = 'tag', TagGroup = 'tag-group', Note = 'note', TimeFrom = 'time-from', TimeUntil = 'time-until',
}

/** Cómo se compara un texto. */
export enum TextMatchMode {
  Exact = 'exact', Contains = 'contains',
}

/** Cuántos términos de un conjunto debe cumplir el evento. */
export enum SetOperator {
  All = 'ALL', One = 'ONE', None = 'NONE',
}

/** Cómo se unen dos conjuntos. */
export enum InterSetOperator {
  And = 'AND', Or = 'OR',
}

export enum SearchExpressionKind {
  Set = 'set', Group = 'group',
}
