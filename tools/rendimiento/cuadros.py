"""Lee videos con FFmpeg para comprobar que lo exportado es correcto."""
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np

ANCHO, ALTO = 320, 180
BINARIOS = Path(__file__).resolve().parents[2] / "desktop" / "src-tauri" / "binaries"


def programa(nombre: str) -> str:
    propio = next(BINARIOS.glob(f"{nombre}-*"), None)
    encontrado = str(propio) if propio else shutil.which(nombre)
    if not encontrado:
        raise SystemExit(f"Falta {nombre}")
    return encontrado


def ffmpeg(*argumentos) -> bytes:
    r = subprocess.run([programa("ffmpeg"), "-v", "error", "-nostdin", "-y", *map(str, argumentos)], capture_output=True)
    if r.returncode:
        raise RuntimeError(r.stderr.decode("utf-8", "replace")[-600:])
    return r.stdout


def ffprobe(*argumentos) -> dict:
    r = subprocess.run([programa("ffprobe"), "-v", "error", "-of", "json", *map(str, argumentos)], capture_output=True, check=True)
    return json.loads(r.stdout)


def leer(video: Path | str, desde: float, cuantos: int, fps: float) -> np.ndarray:
    """`cuantos` cuadros en gris y pequeños, desde `desde` segundos, con el mismo criterio que Tobby."""
    entrada = max(0.0, desde - 0.5)
    filtro = f"fps={fps}:start_time={desde - entrada:.4f},setpts=PTS-STARTPTS,scale={ANCHO}:{ALTO}:flags=area,format=gray"
    datos = ffmpeg("-ss", f"{entrada:.4f}", "-i", video, "-an", "-sn", "-vf", filtro, "-frames:v", cuantos, "-f", "rawvideo", "-")
    return np.frombuffer(datos, np.uint8).reshape(-1, ALTO, ANCHO).astype(np.int16)


def color(video: Path | str, segundo: float, fps: float) -> np.ndarray:
    """Un cuadro RGB con el mismo redondeo temporal que leer, sin reducir a gris."""
    entrada = max(0.0, segundo - 0.5)
    filtro = f"fps={fps}:start_time={segundo - entrada:.6f},scale=1280:720:flags=area,format=rgb24"
    datos = ffmpeg("-ss", f"{entrada:.6f}", "-i", video, "-an", "-sn", "-vf", filtro,
                   "-frames:v", 1, "-f", "rawvideo", "-")
    return np.frombuffer(datos, np.uint8).reshape(720, 1280, 3)


def hay_trazo(salida: np.ndarray, original: np.ndarray) -> bool:
    """Busca cambios locales intensos y conectados. El ruido aislado no cuenta."""
    delta = np.abs(salida.astype(np.int16) - original).max(axis=2)
    fuertes = delta > 50
    vecinos = (fuertes[:, 1:] & fuertes[:, :-1]).sum() + (fuertes[1:] & fuertes[:-1]).sum()
    return bool(vecinos >= 80 and fuertes.mean() < 0.2)


def diferencia(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Diferencia media de cada cuadro, en niveles de 0 a 255."""
    n = min(len(a), len(b))
    return np.abs(a[:n] - b[:n]).mean(axis=(1, 2))


def desfase(a: np.ndarray, b: np.ndarray, margen: int = 3) -> int:
    """Cuántos cuadros va `a` por detrás de `b` (0 = a tiempo)."""
    n = min(len(a), len(b)) - 2 * margen
    centro = a[margen:margen + n]
    return min(range(-margen, margen + 1), key=lambda k: (float(diferencia(centro, b[margen + k:margen + k + n]).mean()), abs(k)))


def atraso_sonido(a: Path, desde_a: float, b: Path, desde_b: float, dura: float = 4) -> float | None:
    """Segundos que el sonido de `a` va por detrás del de `b` (positivo = llega tarde). None si hay silencio."""
    hz = 8000
    x, y = (np.frombuffer(ffmpeg("-ss", f"{desde:.6f}", "-t", dura, "-i", v, "-vn", "-ac", 1, "-ar", hz, "-f", "s16le", "-"), np.int16).astype(float) for v, desde in ((a, desde_a), (b, desde_b)))
    n = min(len(x), len(y))
    if not n or min(x.std(), y.std()) < 20:
        return None
    parecido = np.fft.irfft(np.fft.rfft(x[:n], 2 * n) * np.conj(np.fft.rfft(y[:n], 2 * n)))
    mejor = int(np.argmax(parecido))
    return (mejor - 2 * n if mejor > n else mejor) / hz


def ritmo(video: Path) -> dict:
    """Cuántos cuadros tiene y si están repartidos por igual, sin huecos ni repetidos."""
    paquetes = ffprobe("-select_streams", "v:0", "-show_entries", "packet=pts_time", video)["packets"]
    tiempos = np.sort(np.array([float(p["pts_time"]) for p in paquetes]))
    pasos = np.diff(tiempos)
    return {"cuadros": len(tiempos), "primero": float(tiempos[0]), "parejo": bool(len(pasos) and np.ptp(pasos) < 0.002)}
