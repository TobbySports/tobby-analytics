import { computed, signal, type Signal } from '@angular/core';
import { DefaultTablePageSize } from '../constants/table.constants';

export interface PaginatorState {
  pageIndex: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  startIndex: number;
  endIndex: number;
}

/** Estado de la página: el índice siempre queda dentro de las páginas que hay. */
export function computePaginatorState(totalItems: number, pageIndex: number, pageSize: number): PaginatorState {
  const totalPages = Math.ceil(totalItems / pageSize);
  const clamped = totalPages === 0 ? 0 : Math.max(0, Math.min(pageIndex, totalPages - 1));
  const startIndex = clamped * pageSize;
  return {
    pageIndex: clamped,
    pageSize,
    totalItems,
    totalPages,
    hasNextPage: clamped < totalPages - 1,
    hasPreviousPage: clamped > 0,
    startIndex,
    endIndex: Math.min(startIndex + pageSize, totalItems),
  };
}

/**
 * Pagina una lista (como el paginador de Metrica): si la lista se achica, la
 * página se ajusta sola; cambiar el tamaño vuelve a la primera.
 */
export class Paginator<T, R = T> {
  private readonly _input = signal({ pageIndex: 0, pageSize: DefaultTablePageSize });
  readonly state: Signal<PaginatorState>;
  readonly page: Signal<R[]>;

  constructor(source: Signal<readonly T[]>, buildRow: (item: T) => R = (item) => item as unknown as R, pageSize = DefaultTablePageSize) {
    this._input.set({ pageIndex: 0, pageSize });
    this.state = computed(() => computePaginatorState(source().length, this._input().pageIndex, this._input().pageSize));
    this.page = computed(() => {
      const { startIndex, endIndex } = this.state();
      return source().slice(startIndex, endIndex).map(buildRow);
    });
  }

  setPage(index: number): void {
    const { pageSize, totalPages } = this.state();
    this._input.set({ pageIndex: Math.max(0, Math.min(index, Math.max(0, totalPages - 1))), pageSize });
  }

  nextPage(): void {
    if (this.state().hasNextPage) this.setPage(this.state().pageIndex + 1);
  }

  previousPage(): void {
    if (this.state().hasPreviousPage) this.setPage(this.state().pageIndex - 1);
  }

  setPageSize(size: number): void {
    this._input.set({ pageIndex: 0, pageSize: Math.max(1, size) });
  }
}
