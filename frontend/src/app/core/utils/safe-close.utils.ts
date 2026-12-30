/** Lo que tarda como mucho el guardado final antes de preguntar qué hacer. */
export const SaveBeforeCloseTimeoutMs = 15000;

export interface SafeCloseSteps {
  /** Preguntas previas (sesión del Explorador); `false` cancela el cierre. */
  confirmExit: () => Promise<boolean>;
  save: () => Promise<unknown>;
  onSaveError: (error: unknown) => void;
  /** No se pudo guardar: `true` cierra igual y pierde lo pendiente. */
  confirmDiscard: () => Promise<boolean>;
  destroy: () => Promise<void>;
}

/** Cierra la ventana solo con todo guardado, o si el usuario acepta perder lo pendiente. */
export async function closeSafely(steps: SafeCloseSteps, timeoutMs = SaveBeforeCloseTimeoutMs): Promise<'closed' | 'cancelled' | 'unsaved'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!(await steps.confirmExit())) return 'cancelled';
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('El guardado no terminó a tiempo')), timeoutMs);
    });
    await Promise.race([steps.save(), timeout]);
  } catch (error) {
    steps.onSaveError(error);
    if (!(await steps.confirmDiscard().catch(() => false))) return 'unsaved';
  } finally {
    clearTimeout(timer);
  }
  await steps.destroy();
  return 'closed';
}
