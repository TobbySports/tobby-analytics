// Metrica: `config.ts` (`Config.isWindows`, `Config.isDesktop`). Tobby siempre
// corre como app de escritorio (Tauri); la plataforma se saca del navegador.
export const isDesktop = true;

export const isWindows: boolean =
  typeof navigator !== 'undefined' && /win/i.test((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? '');

export const isMacOs: boolean =
  typeof navigator !== 'undefined' && /mac/i.test((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? '');
