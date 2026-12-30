"""Mide qué tan fluida es la reproducción según cuántos dibujos tenga la secuencia."""
import io
import random
import time

import numpy as np
from PIL import Image, ImageChops

from reparto import Modulos, repartir
from tobby import Tobby
from veredicto import resumen

SEGUNDOS = 2.5
AGREGADOS = (0, 10, 20, 40)

MEDIR = """
  const motor = b.lienzo().engine, video = document.querySelector('video');
  b.linea().seek.emit(d.desde); await b.espera(700);
  let pintados = 0; const cuenta = () => pintados++;
  motor.on('frameReady', cuenta);
  const antes = video.getVideoPlaybackQuality(), saltos = [];
  b.boton('Reproducir').click(); await b.espera(250);
  const de = b.linea().time(), t0 = performance.now(); pintados = 0;
  await new Promise((ok) => { let u = t0; const f = (t) => { const n = performance.now(); saltos.push(n - u); u = n; n - t0 < d.segundos * 1000 ? requestAnimationFrame(f) : ok(); }; requestAnimationFrame(f); });
  const pasado = (performance.now() - t0) / 1000, avance = (b.linea().time() - de) / 1000, vistos = pintados;
  b.boton('Pausar', 'Pausa')?.click(); motor.off('frameReady', cuenta); await b.espera(250);
  const despues = video.getVideoPlaybackQuality(); saltos.sort((x, y) => x - y);
  return { fps: saltos.length / pasado, lienzo: vistos / pasado, p95: saltos[Math.floor(saltos.length * 0.95)], peor: saltos.at(-1), avance: avance / pasado,
    perdidos: despues.droppedVideoFrames - antes.droppedVideoFrames };
"""


def _tarea(t: Tobby) -> dict:
    return {m["name"]: m["value"] for m in t.llamar("Performance.getMetrics")["metrics"]}


def medir(t: Tobby, desde: float, repeticiones: int) -> dict:
    t.llamar("Performance.enable")
    pasadas, ocupado = [], []
    for _ in range(repeticiones):
        m0, r0 = _tarea(t), time.time()
        pasadas.append(t.funcion(MEDIR, desde=desde, segundos=SEGUNDOS))
        ocupado.append(100 * (_tarea(t)["TaskDuration"] - m0["TaskDuration"]) / (time.time() - r0))
    r = resumen([p["fps"] for p in pasadas])
    return {**r, "lienzo": resumen([p["lienzo"] for p in pasadas])["mediana"], "p95_ms": resumen([p["p95"] for p in pasadas])["mediana"],
            "peor_ms": round(max(p["peor"] for p in pasadas), 1), "ocupacion": resumen(ocupado)["mediana"], "ritmo": resumen([p["avance"] for p in pasadas])["mediana"],
            "perdidos": sum(p["perdidos"] for p in pasadas)}


def perfilar(t: Tobby, desde: float, modulos: Modulos) -> dict:
    t.llamar("Profiler.enable")
    t.llamar("Profiler.setSamplingInterval", interval=500)
    t.funcion("b.linea().seek.emit(d.desde); await b.espera(700); b.boton('Reproducir').click(); await b.espera(250);", desde=desde)
    t.llamar("Profiler.start")
    time.sleep(SEGUNDOS)
    perfil = t.llamar("Profiler.stop")["profile"]
    t.funcion("b.boton('Pausar', 'Pausa')?.click(); await b.espera(250);")
    return repartir(perfil, modulos)


def presets(t: Tobby) -> list[dict]:
    """Los del catálogo que se insertan solos, siempre en el mismo orden."""
    lista = t.funcion("""const c = b.catalogo(), v = c.visualizations; c.query.set('');
      return c.visible().map((p) => ({ id: p.id, nombre: p.name,
        apto: !v.needsImage(p.id) && !v.drawingToolFor(p.id) && !v.unavailableReason(p.id, c.session.target(), c.session.currentTime()) }));""")
    aptos = sorted((p for p in lista if p["apto"] and p["nombre"] != "Superficie"), key=lambda p: p["id"])
    random.Random(5).shuffle(aptos)
    return aptos


def insertar(t: Tobby, elegidos: list[dict], en: float) -> None:
    t.ir(en)
    for p in elegidos:
        antes = t.js("__banco.linea().items().length")
        t.js(f"__banco.catalogo().insertById({p['id']!r})")
        t.hasta(f"__banco.linea().items().length > {antes}", 10, f"insertar {p['nombre']}")


def _abrir(png: bytes) -> Image.Image:
    return Image.open(io.BytesIO(png)).convert("RGB")


def distintos(a: bytes, b: bytes) -> float:
    """% de píxeles que cambian a simple vista."""
    x, y = _abrir(a), _abrir(b)
    if x.size != y.size:
        return 100.0
    return round(100 * float((np.asarray(ImageChops.difference(x, y)).max(axis=2) > 24).mean()), 3)


def retratos(t: Tobby, tiempos: list[float]) -> list[bytes]:
    t.js("__banco.linea().clearSelection.emit()")
    fotos = []
    for ms in tiempos:
        t.ir(ms)
        fotos.append(t.imagen())
    return fotos


def quedan_restos(t: Tobby, desde: float) -> float:
    """Reproduce pasando por encima de unos dibujos y compara con llegar ahí de un salto."""
    t.funcion("b.linea().seek.emit(d.desde); await b.espera(600); b.boton('Reproducir').click(); await b.espera(2000); b.boton('Pausar', 'Pausa')?.click(); await b.espera(500);", desde=desde)
    reproducido, ahi = t.imagen(), t.js("__banco.linea().time()")
    t.ir(desde - 5000)
    # El video puede quedar un cuadro antes o después: vale la más parecida.
    fotos = []
    for ms in (ahi, ahi - 20, ahi + 20):
        t.ir(ms)
        fotos.append(distintos(reproducido, t.imagen()))
    return min(fotos)
