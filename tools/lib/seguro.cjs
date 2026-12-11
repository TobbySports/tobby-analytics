// Utilidades de seguridad para las herramientas de tools/ (no forman parte de la app).
//
// - rutaDentroDe: una ruta recibida por la línea de comandos sólo se acepta si queda
//   dentro de una carpeta permitida (evita recorrer el disco con «..» o rutas absolutas).
// - ejecutarAislado: corre código ajeno (las definiciones reconstruidas de la referencia)
//   en un contexto de `vm` sin `require`, `process` ni acceso a archivos, con tiempo límite.
const path = require('path');
const vm = require('vm');

function rutaDentroDe(base, valor) {
  const raiz = path.resolve(base);
  const ruta = path.resolve(raiz, valor);
  const relativa = path.relative(raiz, ruta);
  if (relativa === '..' || relativa.startsWith(`..${path.sep}`) || path.isAbsolute(relativa)) {
    throw new Error(`La ruta «${valor}» queda fuera de la carpeta permitida «${raiz}».`);
  }
  return ruta;
}

function ejecutarAislado(codigo, globales, nombre = 'definicion.js') {
  const contexto = vm.createContext({ ...globales });
  // Excepción revisada (S1523): los generadores necesitan ejecutar las definiciones reales de la
  // referencia, que incluyen funciones. Es una herramienta local de desarrollo (no viaja con la app),
  // el código sale de la carpeta de investigación del propio desarrollador y corre sin require,
  // process ni archivos, con tiempo límite.
  vm.runInContext(codigo, contexto, { filename: nombre, timeout: 10_000 }); // NOSONAR
  return contexto;
}

module.exports = { rutaDentroDe, ejecutarAislado };
