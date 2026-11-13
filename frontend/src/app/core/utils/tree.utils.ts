// Orden de nodos en un arbol (carpetas y elementos del organizer): cada grupo
// de hermanos tiene `order` 0..n-1. Sirve para renumerar y para mover nodos
// (antes/despues de otro, o adentro de una carpeta) sin crear ciclos.

export interface TreeAccessors<N, P> {
  getId(node: N): string;
  getParentId(node: N): string | null;
  getOrder(node: N): number;
  setParentId(parentId: string | null): P;
  setOrder(order: number): P;
}

/** Nodos a cambiar y el cambio de cada uno (listas paralelas). */
export interface TreeUpdate<N, P> {
  nodes: N[];
  payloads: P[];
}

export interface NestedMoveRequest<N> {
  nodes: N[];
  parentId: string | null;
  /** 'inside': al final de `parentId`; 'before'/'after': junto a `target`. */
  placement: 'before' | 'after' | 'inside';
  target: N;
}

interface Move {
  ids: Set<string>;
  parentId: string | null;
  order: number;
  sign: number;
}

export function buildChildrenByParentId<N>(nodes: readonly N[], getParentId: (node: N) => string | null): Map<string, N[]> {
  const childrenByParentId = new Map<string, N[]>();
  for (const node of nodes) {
    const parentId = getParentId(node);
    if (parentId === null) {
      continue;
    }
    const siblings = childrenByParentId.get(parentId);
    if (siblings) {
      siblings.push(node);
    } else {
      childrenByParentId.set(parentId, [node]);
    }
  }
  return childrenByParentId;
}

/** Deja cada grupo de hermanos con orden 0..n-1 (solo devuelve lo que cambia). */
export function renumberNestedOrder<N, P extends object>(nodes: readonly N[], accessors: TreeAccessors<N, P>): TreeUpdate<N, P> {
  const payloadsById = new Map<string, P>();
  collectOrderPayloads(nodes, accessors, null, payloadsById);
  return toUpdate(nodes, accessors, payloadsById);
}

/** Mueve nodos a otro padre/posicion. Se ignoran los que crearian un ciclo o ya vienen dentro de otro movido. */
export function resolveNestedMove<N, P extends object>(nodes: readonly N[], accessors: TreeAccessors<N, P>, request: NestedMoveRequest<N>): TreeUpdate<N, P> {
  const moved = withoutNestedChildren(nodes, accessors, request.nodes, request.parentId);
  if (moved.length === 0) {
    return { nodes: [], payloads: [] };
  }
  const payloadsById = new Map<string, P>();
  for (const node of moved) {
    if (accessors.getParentId(node) !== request.parentId) {
      payloadsById.set(accessors.getId(node), accessors.setParentId(request.parentId));
    }
  }
  if (request.placement !== 'inside') {
    const move: Move = {
      ids: new Set(moved.map((node) => accessors.getId(node))),
      parentId: request.parentId,
      order: accessors.getOrder(request.target),
      sign: request.placement === 'before' ? -1 : 1,
    };
    collectOrderPayloads(nodes, accessors, move, payloadsById);
  }
  return toUpdate(nodes, accessors, payloadsById);
}

function withoutNestedChildren<N, P>(nodes: readonly N[], accessors: TreeAccessors<N, P>, moved: readonly N[], targetParentId: string | null): N[] {
  const movedIds = new Set(moved.map((node) => accessors.getId(node)));
  const byId = new Map(nodes.map((node) => [accessors.getId(node), node]));
  // El nuevo padre y sus ancestros: mover uno de ellos adentro seria un ciclo.
  const targetAncestry = new Set<string>();
  let ancestorId = targetParentId;
  while (ancestorId !== null && !targetAncestry.has(ancestorId)) {
    targetAncestry.add(ancestorId);
    const ancestor = byId.get(ancestorId);
    ancestorId = ancestor === undefined ? null : accessors.getParentId(ancestor);
  }
  return moved.filter((node) => {
    if (targetAncestry.has(accessors.getId(node))) {
      return false;
    }
    // Si un ancestro tambien se mueve, este viaja con el.
    let parentId = accessors.getParentId(node);
    const seen = new Set<string>();
    while (parentId !== null && !seen.has(parentId)) {
      if (movedIds.has(parentId)) {
        return false;
      }
      seen.add(parentId);
      const parent = byId.get(parentId);
      parentId = parent === undefined ? null : accessors.getParentId(parent);
    }
    return true;
  });
}

function collectOrderPayloads<N, P extends object>(nodes: readonly N[], accessors: TreeAccessors<N, P>, move: Move | null, payloadsById: Map<string, P>): void {
  const groups = new Map<string | null, N[]>();
  for (const node of nodes) {
    const id = accessors.getId(node);
    const parentId = move !== null && move.ids.has(id) ? move.parentId : accessors.getParentId(node);
    const siblings = groups.get(parentId);
    if (siblings) {
      siblings.push(node);
    } else {
      groups.set(parentId, [node]);
    }
  }
  for (const [parentId, siblings] of groups) {
    const groupMove = move !== null && parentId === move.parentId ? move : null;
    const sorted = [...siblings].sort((a, b) => compareSiblings(a, b, accessors, groupMove));
    sorted.forEach((node, i) => {
      if (accessors.getOrder(node) === i) {
        return;
      }
      const id = accessors.getId(node);
      payloadsById.set(id, { ...payloadsById.get(id), ...accessors.setOrder(i) } as P);
    });
  }
}

function compareSiblings<N, P>(a: N, b: N, accessors: TreeAccessors<N, P>, move: Move | null): number {
  if (move === null) {
    return accessors.getOrder(a) - accessors.getOrder(b);
  }
  const aMoved = move.ids.has(accessors.getId(a));
  const bMoved = move.ids.has(accessors.getId(b));
  const aOrder = aMoved ? move.order : accessors.getOrder(a);
  const bOrder = bMoved ? move.order : accessors.getOrder(b);
  if (aOrder !== bOrder) {
    return aOrder - bOrder;
  }
  if (aMoved !== bMoved) {
    return aMoved ? move.sign : -move.sign;
  }
  return 0;
}

function toUpdate<N, P>(nodes: readonly N[], accessors: TreeAccessors<N, P>, payloadsById: Map<string, P>): TreeUpdate<N, P> {
  const update: TreeUpdate<N, P> = { nodes: [], payloads: [] };
  for (const node of nodes) {
    const payload = payloadsById.get(accessors.getId(node));
    if (payload) {
      update.nodes.push(node);
      update.payloads.push(payload);
    }
  }
  return update;
}
