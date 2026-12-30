"""Mide la exportación de Tobby y comprueba que el video quede bien."""
import filecmp
import shutil
import time
from pathlib import Path

import cuadros
from proyecto import carpeta_temporal
from tobby import Tobby
from veredicto import resumen

LIMITE = 600
PARECIDO = 4.0  # niveles de 0 a 255: lo que cambia una recompresión normal

EXPORTAR = """
  const { workspace, timeline: w } = b.lienzo()._bridge.workspaceTimeline, x = b.exportador();
  const base = structuredClone(x._storage.exportVideo.data);
  const timeline = { ...w, startOffset: d.desde - w.start, endOffset: w.end - d.desde - d.dura, name: d.nombre };
  const ajustes = { ...base, location: { path: d.carpeta }, singleFile: { checked: false }, layers: { ...base.layers, selected: 'video-annotations' } };
  const [trabajo] = x.export([{ workspace, timeline }], ajustes, '');
  const t0 = performance.now(); let j;
  do { await b.espera(100); j = x.jobs().find((v) => v.id === trabajo.id); } while (['pending', 'running'].includes(j.status) && performance.now() - t0 < d.limite * 1000);
  const segundos = (performance.now() - t0) / 1000; x.remove(trabajo.id);
  return { segundos, estado: j.status, mensaje: j.message ?? '', etapas: j.stages ?? '', transporte: j.transport ?? '', gpu: j.gpuProfile ?? null };
"""


def preparar(t: Tobby) -> None:
    """La exportación vive en su pestaña: hay que abrirla una vez."""
    if not t.js("!!__banco.exportador()"):
        t.js("[...document.querySelectorAll('[role=tab]')].find((e) => e.textContent.trim().startsWith('Cola de Exportación'))?.click()")
        t.hasta("__banco.exportador()", 10, "la cola de exportación")


def exportar(t: Tobby, nombre: str, desde: float, dura: float, perfil=None) -> tuple[float, Path, str]:
    carpeta = carpeta_temporal() / "exportado"
    carpeta.mkdir(exist_ok=True)
    archivo = carpeta / f"{nombre}.mp4"
    archivo.unlink(missing_ok=True)
    r = t.funcion(EXPORTAR, nombre=nombre, desde=desde, dura=dura, carpeta=str(carpeta), limite=LIMITE)
    if r["estado"] != "finished" or not archivo.exists():
        raise RuntimeError(f"No se exportó {nombre}: {r['estado']} {r['mensaje']}")
    if perfil is not None:
        perfil.update(r)
    return r["segundos"], archivo, r["etapas"]


def medir(t: Tobby, nombre: str, desde: float, dura: float, fps: float, repeticiones: int) -> tuple[dict, Path]:
    tiempos, etapas = [], []
    for _ in range(repeticiones):
        segundos, archivo, detalle = exportar(t, nombre, desde, dura)
        etapas.append(detalle)
        tiempos.append(segundos)
        time.sleep(0.5)
    total = round(dura / 1000 * fps)
    return {**resumen([total / s for s in tiempos]), "segundos": resumen(tiempos)["mediana"],
            "cuadros": total, "etapas": etapas, "tiempos_s": tiempos}, archivo


def controles(archivo: Path, sec: dict, desde: float, dura: float, con_dibujos: bool, referencia: Path | None) -> dict[str, bool]:
    """Lo exportado frente al video original y, si hay dibujos, frente a la versión de referencia."""
    fps, total = sec["fps"], round(dura / 1000 * sec["fps"])
    r = cuadros.ritmo(archivo)
    muestra = min(total, 200)
    salida = cuadros.leer(archivo, 0, muestra, fps)
    original = cuadros.leer(sec["video"], (desde + sec["desfase"]) / 1000, muestra, fps)
    hechos = {"sin cuadros de más ni de menos": r["cuadros"] == total and r["parejo"], "a tiempo con el video": cuadros.desfase(salida, original) == 0}
    if not con_dibujos:
        hechos["igual que el original"] = float(cuadros.diferencia(salida, original).max()) < PARECIDO
        return hechos
    # Distribuir las muestras sobre los cuadros con anotaciones, incluso si
    # el primer dibujo empieza muy lejos del inicio. Evitar fundidos de borde.
    activos = [n for n in range(total) if any(i <= desde + n * 1000 / fps < f for i, f in sec["dibujos"])]
    indices = sorted({activos[int(len(activos) * p / 10)] for p in (1, 3, 5, 7, 9)}) if activos else []
    identico = bool(referencia and referencia.exists() and filecmp.cmp(archivo, referencia, shallow=False))
    for n in indices:
        actual = cuadros.color(archivo, n / fps, fps)
        fuente = cuadros.color(sec["video"], (desde + sec["desfase"]) / 1000 + n / fps, fps)
        hechos[f"trazo en cuadro {n}"] = cuadros.hay_trazo(actual, fuente)
        if referencia and referencia.exists() and not identico:
            anterior = cuadros.color(referencia, n / fps, fps)
            hechos[f"color de referencia en cuadro {n}"] = not cuadros.hay_trazo(actual, anterior) and float(abs(actual.astype("int16") - anterior).mean()) < PARECIDO
    hechos["hay muestras con dibujos"] = bool(indices)
    if identico:
        hechos["idéntico byte a byte a la referencia"] = True
    elif referencia and referencia.exists():
        previa = cuadros.leer(referencia, 0, muestra, fps)
        hechos["igual que la referencia"] = float(cuadros.diferencia(salida, previa).max()) < PARECIDO
    elif referencia:
        hechos["referencia disponible"] = False
    return hechos


def guardar_referencia(archivo: Path, destino: Path) -> None:
    destino.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(archivo, destino)
