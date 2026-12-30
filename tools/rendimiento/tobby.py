"""Maneja una ventana de Tobby de desarrollo por su puerto local de depuración."""
import base64
import json
import time
import urllib.request

import websocket

PUERTO = 9333

AYUDAS = """(() => {
  if (window.__banco) return true;
  const todos = () => [...document.querySelectorAll('*')].filter((e) => e.tagName.includes('-')).map((e) => ng.getComponent(e)).filter(Boolean);
  const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const b = window.__banco = {
    errores: [], espera,
    raiz: () => ng.getComponent(document.querySelector('app-root')),
    // Mientras la interfaz carga todavía no existe: «null» para que quien espera siga esperando.
    linea: () => { const e = document.querySelector('app-timeline'); return e && ng.getComponent(e); },
    catalogo: () => todos().find((c) => c.visualizations && c.insertById),
    lienzo: () => todos().find((c) => c._canvasController?.engine)?._canvasController,
    exportador: () => { const c = todos().find((c) => c.exports?.export || c._exports?.export); return c && (c.exports?.export ? c.exports : c._exports); },
    boton: (...nombres) => [...document.querySelectorAll('button')].find((e) => nombres.includes(e.getAttribute('aria-label') ?? '')),
  };
  addEventListener('error', (e) => b.errores.push(e.message));
  addEventListener('unhandledrejection', (e) => b.errores.push(String(e.reason?.message ?? e.reason)));
  return true;
})()"""


ANCHO, ALTO = 1700, 1000


class Tobby:
    def __init__(self, puerto: int = PUERTO):
        paginas = json.load(urllib.request.urlopen(f"http://127.0.0.1:{puerto}/json", timeout=5))
        pagina = next((p for p in paginas if p["type"] == "page" and "localhost:4200" in p["url"]), None)
        if pagina is None:
            raise SystemExit("Tobby no está abierto en modo de desarrollo")
        self._canal = websocket.create_connection(pagina["webSocketDebuggerUrl"], origin=f"http://127.0.0.1:{puerto}", timeout=180, max_size=None)
        self._numero = 0
        # Siempre el mismo tamaño: así las medidas no dependen de la ventana.
        # Se achica al mostrarlo para que quepa en la ventana: en una pantalla menor se veía cortado.
        self.llamar("Emulation.clearDeviceMetricsOverride")
        time.sleep(0.3)
        ancho, alto = json.loads(self.js("JSON.stringify([innerWidth, innerHeight])"))
        self.llamar("Emulation.setDeviceMetricsOverride", width=ANCHO, height=ALTO, deviceScaleFactor=1, mobile=False, scale=min(1, ancho / ANCHO, alto / ALTO))
        self._preparar()

    def llamar(self, metodo: str, **parametros):
        self._numero += 1
        self._canal.send(json.dumps({"id": self._numero, "method": metodo, "params": parametros}))
        while True:
            respuesta = json.loads(self._canal.recv())
            if respuesta.get("id") == self._numero:
                if "error" in respuesta:
                    raise RuntimeError(respuesta["error"])
                return respuesta["result"]

    def js(self, codigo: str):
        """Evalúa una expresión en la página (espera promesas) y devuelve su valor."""
        r = self.llamar("Runtime.evaluate", expression=codigo, awaitPromise=True, returnByValue=True)
        if "exceptionDetails" in r:
            detalle = r["exceptionDetails"]
            raise RuntimeError(detalle.get("exception", {}).get("description") or detalle.get("text"))
        return r["result"].get("value")

    def funcion(self, cuerpo: str, **datos):
        """Ejecuta `async (d) => { cuerpo }` con esos datos."""
        return self.js(f"(async (d) => {{ const b = window.__banco; {cuerpo} }})({json.dumps(datos)})")

    def hasta(self, condicion: str, segundos: float = 30, que: str = "") -> None:
        limite = time.time() + segundos
        while not self.js(f"!!({condicion})"):
            if time.time() > limite:
                raise RuntimeError(f"No llegó a tiempo: {que or condicion}")
            time.sleep(0.25)

    def recargar(self) -> None:
        self.llamar("Page.reload", ignoreCache=True)
        time.sleep(3)
        self._preparar()

    def _preparar(self) -> None:
        self.hasta("window.ng && document.querySelector('app-root')", 60, "la interfaz")
        self.js(AYUDAS)

    def abrir(self, archivo: str, secuencia: str) -> None:
        self.funcion("const r = b.raiz(); await r.open(false, d.archivo);", archivo=archivo)
        time.sleep(1)
        self.funcion("await b.raiz().select(d.id);", id=secuencia)
        self.hasta("__banco.linea() && __banco.lienzo() && document.querySelector('video')?.readyState >= 2", 40, "la secuencia")
        time.sleep(2)

    def cerrar(self, proyecto: str) -> None:
        self.funcion("const r = b.raiz(); await r.closeActiveProject(); await b.espera(400); await r.forgetRecent(d.id);", id=proyecto)

    def errores(self) -> list:
        return self.js("__banco.errores.splice(0)")

    def ir(self, ms: float, pausa: float = 0.55) -> None:
        self.js(f"__banco.linea().seek.emit({ms:f})")
        time.sleep(pausa)

    def imagen(self) -> bytes:
        """PNG de lo que se ve en el lienzo del video."""
        caja = json.loads(self.js("""(() => {
          const c = [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth - a.clientWidth)[0];
          c.scrollIntoView({ block: 'center' });
          const r = c.getBoundingClientRect();
          // El recorte se pide en la página entera, no en lo que se ve: sin sumar lo desplazado salía corrido.
          return JSON.stringify({ x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height, scale: 1 });
        })()"""))
        return base64.b64decode(self.llamar("Page.captureScreenshot", format="png", clip=caja)["data"])
