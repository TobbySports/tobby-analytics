import { describe, expect, it, vi } from 'vitest';
import { closeSafely, type SafeCloseSteps } from './safe-close.utils';

const steps = (overrides: Partial<SafeCloseSteps> = {}): SafeCloseSteps => ({
  confirmExit: vi.fn(async () => true),
  save: vi.fn(async () => undefined),
  onSaveError: vi.fn(),
  confirmDiscard: vi.fn(async () => false),
  destroy: vi.fn(async () => undefined),
  ...overrides,
});

describe('closeSafely', () => {
  it('espera el guardado antes de cerrar', async () => {
    let finish!: () => void;
    const s = steps({ save: () => new Promise<void>((resolve) => { finish = resolve; }) });
    const closing = closeSafely(s);
    await vi.waitFor(() => expect(finish).toBeDefined());
    expect(s.destroy).not.toHaveBeenCalled();
    finish();
    expect(await closing).toBe('closed');
    expect(s.destroy).toHaveBeenCalledTimes(1);
  });

  it('cancelar en el Explorador no guarda ni cierra', async () => {
    const s = steps({ confirmExit: async () => false });
    expect(await closeSafely(s)).toBe('cancelled');
    expect(s.save).not.toHaveBeenCalled();
    expect(s.destroy).not.toHaveBeenCalled();
  });

  it('si no se guardó, la ventana sigue abierta salvo que se acepte perder los cambios', async () => {
    const save = async () => { throw 'disco lleno'; };
    const stay = steps({ save });
    expect(await closeSafely(stay)).toBe('unsaved');
    expect(stay.onSaveError).toHaveBeenCalledWith('disco lleno');
    expect(stay.destroy).not.toHaveBeenCalled();

    const leave = steps({ save, confirmDiscard: async () => true });
    expect(await closeSafely(leave)).toBe('closed');
    expect(leave.destroy).toHaveBeenCalledTimes(1);
  });

  it('un guardado que no termina no deja la ventana colgada', async () => {
    const s = steps({ save: () => new Promise(() => undefined) });
    expect(await closeSafely(s, 10)).toBe('unsaved');
    expect(s.confirmDiscard).toHaveBeenCalled();
  });
});
