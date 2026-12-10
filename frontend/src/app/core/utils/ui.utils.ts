// Utilidades de interfaz (inspiradas en `ui.utils.ts` de Metrica).

/** True si el foco esta en un campo de texto (no se disparan atajos mientras se escribe). */
export function isActiveElementInput(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLElement && _isInputElement(active);
}

/** Saca el foco del elemento activo (ej. despues de deshacer, o con Escape). */
export function blurActiveElement(): void {
  const active = document.activeElement;
  if (active && active !== document.body && active instanceof HTMLElement) {
    active.blur();
  }
}

/** Posicion para un elemento flotante (tooltip, menu) sin salirse de la ventana. */
export function getPositionWithinWindow(x: number, y: number, width: number, height: number): { x: number; y: number } {
  const windowWidth = window.innerWidth;
  const windowHeight = window.innerHeight;
  const positionX = x + width > windowWidth ? windowWidth - width - 20 : x + 20;
  // -40 para no tapar la barra de estado.
  const positionY = y + height > windowHeight ? windowHeight - height - 40 : y;
  return { x: positionX, y: positionY };
}

/** Mayor z-index entre los hijos directos de `container` (para poner algo encima de todo). */
export function getMaxZIndex(container: Element = document.body, excludeNode?: Element): number {
  let max = 0;
  for (const child of Array.from(container.children)) {
    if (child === excludeNode || !(child instanceof HTMLElement)) {
      continue;
    }
    const inline = Number.parseInt(child.style.zIndex, 10);
    const value = Number.isNaN(inline) ? Number.parseInt(window.getComputedStyle(child).zIndex, 10) : inline;
    if (!Number.isNaN(value) && value > max) {
      max = value;
    }
  }
  return max;
}

function _isInputElement(element: HTMLElement): boolean {
  const tagName = element.tagName.toLowerCase();
  // Los sliders (range) dejan pasar los atajos.
  if (tagName === 'input' && (element as HTMLInputElement).type?.toLowerCase() === 'range') {
    return false;
  }
  return tagName === 'input' || tagName === 'textarea' || element.isContentEditable;
}
