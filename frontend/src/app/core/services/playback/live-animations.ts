/**
 * Cuántas animaciones «en vivo» (que se mueven con el reloj aunque el video esté en
 * pausa) hay entre todos los lienzos. El bucle de reproducción lo consulta para saber
 * si, con todo en pausa, puede bajar a pocos ticks por segundo.
 */
let liveAnimations = 0;

export function addLiveAnimations(delta: number): void {
  liveAnimations = Math.max(0, liveAnimations + delta);
}

export function hasLiveAnimationsAnywhere(): boolean {
  return liveAnimations > 0;
}
