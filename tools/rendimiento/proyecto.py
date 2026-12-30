"""Copia desechable de un proyecto de Tobby: el banco nunca abre el original."""
import json
import os
import shutil
import sqlite3
import tempfile
from pathlib import Path

ID_COPIA = "workspace-ba5c0000000000000000ba5c"
NOMBRE_COPIA = "Banco de rendimiento"
EXTENSION = ".tobbyworkspace"


def carpeta_temporal() -> Path:
    carpeta = Path(tempfile.gettempdir()).resolve() / "tobby-banco"
    carpeta.mkdir(exist_ok=True)
    return carpeta


def crear_copia(origen: Path) -> Path:
    """Copia el proyecto con otro id, para que Tobby lo trate como uno aparte. Devuelve su archivo."""
    archivos = list(origen.glob(f"*{EXTENSION}"))
    if len(archivos) != 1:
        raise SystemExit("La carpeta no contiene un proyecto de Tobby")
    borrar_copias()
    # Carpeta nueva cada vez: si una medida se cortó, Tobby puede tener abierta la anterior.
    destino = Path(tempfile.mkdtemp(prefix="proyecto-", dir=carpeta_temporal()))
    shutil.copytree(origen, destino, dirs_exist_ok=True)
    datos = json.loads(archivos[0].read_text(encoding="utf-8"))
    anterior = datos["id"]
    datos.update(id=ID_COPIA, name=NOMBRE_COPIA)
    (destino / archivos[0].name).unlink()
    archivo = destino / f"{NOMBRE_COPIA}{EXTENSION}"
    archivo.write_text(json.dumps(datos, ensure_ascii=False), encoding="utf-8")
    base = sqlite3.connect(destino / "databases" / "documents.sqlite3")
    with base:
        base.execute("UPDATE documents SET id = replace(id, ?, ?), data = replace(data, ?, ?)", (anterior, ID_COPIA) * 2)
    base.close()
    return archivo


def borrar_copias() -> None:
    for vieja in carpeta_temporal().glob("proyecto*"):
        shutil.rmtree(vieja, ignore_errors=True)


def secuencia(archivo: Path, nombre: str) -> dict:
    """La secuencia con ese nombre y los tiempos (ms) de sus dibujos."""
    base = sqlite3.connect(archivo.parent / "databases" / "documents.sqlite3")
    filas = [(tipo, json.loads(datos)) for tipo, datos in base.execute("SELECT db_type, data FROM documents")]
    base.close()
    elegida = next((d for tipo, d in filas if tipo == "timeline" and d.get("name") == nombre), None)
    if elegida is None:
        raise SystemExit(f"El proyecto no tiene la secuencia «{nombre}»")
    propios = [d for tipo, d in filas if tipo == "annotation" and d.get("timelineId") == elegida["_id"]]
    tiempos = sorted((d["startTime"], d["endTime"]) for d in propios if isinstance(d.get("startTime"), (int, float)))
    media = elegida["medias"][0]
    video = media["video"]["filePath"]
    return {
        "id": elegida["_id"],
        "inicio": elegida["start"] + elegida["startOffset"],
        "fin": elegida["end"] - elegida["endOffset"],
        "fps": elegida["fps"],
        "desfase": media["video"].get("fromTime") or 0,
        "video": video if os.path.isabs(video) else str(archivo.parent / video),
        "dibujos": tiempos,
    }
