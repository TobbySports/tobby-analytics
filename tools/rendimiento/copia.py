"""Ensayo: exportar copiando lo que no lleva dibujos y convirtiendo solo lo que sí.

Trabaja con FFmpeg, fuera de Tobby, para saber si la idea sirve antes de programarla. En los
tramos «con dibujos» se pinta un recuadro: basta para ver que son los convertidos.
"""
import bisect
import subprocess
import time
from fractions import Fraction
from pathlib import Path

import numpy as np

import cuadros
from proyecto import carpeta_temporal


# Para que el redondeo no deje el corte justo antes de su cuadro, lo que traería el tramo anterior entero.
APENAS = 2e-6
# Los cuadros se leen un poco antes de verse: con este margen ningún tiempo baja de cero por el camino.
MARGEN = 10
# Fuera los datos auxiliares (6) y el relleno (12) de H.264: no son imagen, y algunos videos los traen
# detrás del cuadro clave, donde FFmpeg los toma por el comienzo del siguiente y descoloca los tiempos.
SOLO_IMAGEN = ["-c", "copy", "-bsf:v", "filter_units=remove_types=6|12"]


def claves(video: Path, desde: float, hasta: float) -> tuple[list[float], np.ndarray]:
    """Momentos donde se puede cortar y momento de cada cuadro, en segundos.

    Se puede cortar en un cuadro clave si ninguno posterior en el archivo se ve antes que él.
    """
    paquetes = cuadros.ffprobe("-select_streams", "v:0", "-read_intervals", f"{max(0, desde - 15)}%{hasta + 15}", "-show_entries", "packet=pts_time,flags", video)["packets"]
    ve = np.array([float(p["pts_time"]) for p in paquetes])
    despues = np.minimum.accumulate(ve[::-1])[::-1]
    return [float(ve[i]) for i, p in enumerate(paquetes) if "K" in p["flags"] and despues[i] >= ve[i]], np.sort(ve)


def plan(cortes: list[float], desde: float, hasta: float, dibujos: list[tuple[float, float]]) -> list[tuple[str, float, float]]:
    """Reparte [desde, hasta) en tramos «copiar» y «convertir», cortando siempre en uno de los `cortes`."""
    antes = lambda t: cortes[max(0, bisect.bisect_right(cortes, t + 1e-4) - 1)]
    despues = lambda t: cortes[min(len(cortes) - 1, bisect.bisect_left(cortes, t - 1e-4))]
    inicio, fin = antes(desde), despues(hasta)
    convertir: list[list[float]] = []
    for a, b in sorted(dibujos):
        x, y = max(antes(a), inicio), min(despues(b), fin)
        if convertir and x <= convertir[-1][1]:
            convertir[-1][1] = max(convertir[-1][1], y)
        else:
            convertir.append([x, y])
    tramos, actual = [], inicio
    for x, y in convertir:
        if x > actual:
            tramos.append(("copiar", actual, x))
        tramos.append(("convertir", x, y))
        actual = y
    if fin > actual:
        tramos.append(("copiar", actual, fin))
    return tramos


def _codificador() -> list[str]:
    """El de la tarjeta gráfica si funciona; si no, el de siempre."""
    try:
        cuadros.ffmpeg("-f", "lavfi", "-i", "color=s=640x360:d=0.2", "-c:v", "h264_amf", "-f", "null", "-")
        return ["-c:v", "h264_amf", "-quality", "speed", "-rc", "cqp", "-qp_i", "20", "-qp_p", "22"]
    except RuntimeError:
        return ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-bf", "0"]


def ensayar(video: Path, desde: float, dura: float, dibujos: list[tuple[float, float]]) -> dict:
    """Un solo FFmpeg escribe el archivo y los tramos le llegan uno tras otro, ya puestos en su momento.

    No usa listas de FFmpeg con puntos de entrada y salida: cortan en cuanto cualquiera de las dos pistas
    llega al límite, y con 30 cuadros por segundo a veces se saltan un tramo entero.
    """
    carpeta = carpeta_temporal() / "copia"
    carpeta.mkdir(exist_ok=True)
    reloj = time.time()
    cortes, momentos = claves(video, desde, desde + dura)
    tramos = plan(cortes, desde, desde + dura, dibujos)
    segundos = {"buscar cortes": time.time() - reloj, "copiar": 0.0, "convertir": 0.0, "terminar": 0.0}
    inicio, fin, salida, registro = tramos[0][1], tramos[-1][2], carpeta / "unido.mp4", carpeta / "unir.log"
    pista = cuadros.ffprobe("-select_streams", "v:0", "-show_entries", "stream=time_base,avg_frame_rate", video)["streams"][0]
    escala, cuadro = pista["time_base"].split("/")[1], float(1 / Fraction(pista["avg_frame_rate"]))
    codificador, ff = _codificador(), [cuadros.programa("ffmpeg"), "-v", "error", "-y"]
    orden = lambda *partes: [*ff, *map(str, partes)]
    with registro.open("wb") as errores:
        unir = subprocess.Popen(orden(
            "-f", "mpegts", "-i", "pipe:0", "-ss", f"{inicio + APENAS:.6f}", "-t", f"{fin - inicio:.6f}", "-i", video,
            "-map", "0:v:0", "-map", "1:a:0?", "-c", "copy", "-video_track_timescale", escala, "-movflags", "+faststart", salida), stdin=subprocess.PIPE, stderr=errores)
        for que, a, b in tramos:
            # Se cuentan los de verdad: calcularlos falla por uno en tramos largos.
            total = int(np.searchsorted(momentos, b - 1e-4) - np.searchsorted(momentos, a - 1e-4))
            reloj, entrada, tratar = time.time(), a + APENAS, SOLO_IMAGEN
            if que == "convertir":
                entrada = max(0.0, a - 0.5)
                tratar = ["-vf", f"trim=start={a - entrada - cuadro / 4:.6f},setpts=PTS-STARTPTS,drawbox=x=iw/3:y=ih/3:w=iw/6:h=ih/6:color=yellow:t=8", *codificador, "-pix_fmt", "yuv420p"]
            subprocess.run(orden(
                "-nostdin", "-ss", f"{entrada:.6f}", "-i", video, "-map", "0:v:0", *tratar, "-frames:v", total,
                "-output_ts_offset", f"{MARGEN + a - inicio:.6f}", "-muxdelay", 0, "-muxpreload", 0, "-f", "mpegts", "-"), stdout=unir.stdin, check=True)
            segundos[que] += time.time() - reloj
        reloj = time.time()
        unir.stdin.close()
        if unir.wait():
            raise RuntimeError(registro.read_text(encoding="utf-8", errors="replace")[-600:])
        segundos["terminar"] = time.time() - reloj
    return {
        "segundos": {k: round(v, 1) for k, v in {**segundos, "total": sum(segundos.values())}.items()},
        "video_s": round(fin - inicio, 2), "convertido_s": round(sum(b - a for que, a, b in tramos if que == "convertir"), 2),
        "dibujado_s": round(sum(b - a for a, b in dibujos), 2), "codificador": codificador[1], "controles": comprobar(video, salida, tramos, cuadro), "salida": str(salida),
    }


def comprobar(video: Path, salida: Path, tramos: list, cuadro: float) -> dict[str, bool]:
    """En cada unión mira un segundo: lo copiado debe ser idéntico y lo convertido, muy parecido."""
    inicio, fps, medio = tramos[0][1], round(1 / cuadro, 3), round(0.5 / cuadro)
    r = cuadros.ritmo(salida)
    esperados = round((tramos[-1][2] - inicio) / cuadro)
    hechos = {"sin cuadros de más ni de menos": r["cuadros"] == esperados and r["parejo"]}
    copiado, convertido, a_tiempo = True, True, True
    for (que, _, union), (que2, _, _) in zip(tramos, tramos[1:]):
        nuevo = cuadros.leer(salida, union - inicio - medio * cuadro, 2 * medio, fps)
        viejo = cuadros.leer(video, union - medio * cuadro, 2 * medio, fps)
        d = cuadros.diferencia(nuevo, viejo)
        if len(d) < 2 * medio:
            copiado = convertido = a_tiempo = False
            break
        for tipo, lado in ((que, d[:medio - 1]), (que2, d[medio + 1:])):
            if tipo == "copiar":
                copiado &= bool(lado.max() == 0)
            else:
                # El recuadro del ensayo cambia una pequeña parte de la imagen.
                convertido &= bool(0 < lado.mean() < 12)
        a_tiempo &= cuadros.desfase(nuevo, viejo) == 0
    hechos.update({"lo copiado es idéntico": copiado, "lo convertido se parece": convertido, "a tiempo en cada unión": a_tiempo})
    fuente, unido = (cuadros.ffprobe("-select_streams", "a:0", "-show_entries", "stream=duration", v)["streams"] for v in (video, salida))
    if fuente:
        hechos["el audio dura lo mismo que el video"] = bool(unido) and abs(float(unido[0]["duration"]) - r["cuadros"] * cuadro) < 0.1
        medio_video = r["cuadros"] * cuadro / 2
        atraso = cuadros.atraso_sonido(salida, medio_video, video, inicio + medio_video)
        if atraso is not None:
            hechos["el audio va a tiempo"] = abs(atraso) < 0.01
    return hechos
