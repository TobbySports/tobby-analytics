// El radar toma prestados los dibujos 3D del video para mostrarlos también en su cancha.
// Hoy lo hace en cada cuadro aunque el radar no esté en pantalla; aquí, solo si se ve.
(() => {
  const motor = __banco.lienzo().engine;
  const seVe = (objeto) => {
    for (; objeto; objeto = objeto.parent) if (!objeto.visible) return false;
    return true;
  };
  const arreglar = (dibujo) => {
    if (typeof dibujo._borrow3dAnnotations !== 'function') return;
    const prestar = dibujo._borrow3dAnnotations;
    dibujo._borrow3dAnnotations = function () {
      if (seVe(this.rootGroupObject)) prestar.call(this);
    };
  };
  motor.renderers.forEach(arreglar);
  // Y los que se agreguen después.
  const agregar = motor.addObject;
  motor.addObject = function (objeto, dibujo, padre) {
    if (!this.renderers.includes(dibujo)) arreglar(dibujo);
    return agregar.call(this, objeto, dibujo, padre);
  };
  return 'listo';
})();
