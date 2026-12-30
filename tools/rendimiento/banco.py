"""Banco de rendimiento de Tobby: mide, comprueba que nada se rompa y da un veredicto.

    python -I banco.py medir base-2026-12-24 --proyecto CARPETA --secuencia "Recording 9"
    python -I banco.py enfrentar radar --ensayo radar-solo-si-se-ve --proyecto CARPETA --secuencia "Recording 9"
    python -I banco.py comparar base-2026-12-24 copia-directa
    python -I banco.py copia --video PARTIDO.mp4 --minutos 5 --dibujos 2x15

Cómo preparar Tobby y qué significa cada medida: README.md.
"""
import argparse
import ctypes
import http.server
import json
import re
import shutil
import subprocess
import sys
import time
import urllib.request
import winreg
from datetime import datetime
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
sys.stdout.reconfigure(encoding="utf-8")

import copia  # noqa: E402
import exportacion  # noqa: E402
import reproduccion  # noqa: E402
from proyecto import ID_COPIA, borrar_copias, carpeta_temporal, crear_copia, secuencia  # noqa: E402
from reparto import Modulos  # noqa: E402
from tobby import Tobby  # noqa: E402
from veredicto import cumple_meta, decidir, resumen  # noqa: E402

RESULTADOS = AQUI / "resultados"
IMAGEN_IGUAL = 0.5  # % de píxeles que pueden cambiar entre dos versiones
PUERTO = 4200  # el que Tobby espera en desarrollo


def nombre_valido(texto: str) -> str:
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,60}", texto):
        raise argparse.ArgumentTypeError("usa solo minúsculas, números y guiones")
    return texto


def condiciones(compilacion: str) -> dict:
    class Energia(ctypes.Structure):
        _fields_ = [("corriente", ctypes.c_ubyte), ("estado", ctypes.c_ubyte), ("carga", ctypes.c_ubyte), ("ahorro", ctypes.c_ubyte), ("queda", ctypes.c_ulong), ("total", ctypes.c_ulong)]

    class Memoria(ctypes.Structure):
        _fields_ = [("tamano", ctypes.c_ulong), ("uso", ctypes.c_ulong), ("total", ctypes.c_ulonglong), ("libre", ctypes.c_ulonglong)] + [(f"_{n}", ctypes.c_ulonglong) for n in range(5)]

    energia, memoria = Energia(), Memoria()
    memoria.tamano = ctypes.sizeof(Memoria)
    ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(energia))
    ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(memoria))
    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as clave:
        procesador = winreg.QueryValueEx(clave, "ProcessorNameString")[0].strip()
    return {
        "equipo": f"{procesador}, {memoria.total / 2**30:.1f} GB",
        "corriente": "red" if energia.corriente == 1 else "batería",
        "ahorro": energia.ahorro == 1,
        "bateria": energia.carga,
        "memoria_libre_gb": round(memoria.libre / 2**30, 2),
        "compilacion": compilacion,
    }


def version() -> str:
    git = lambda *a: subprocess.run(["git", "-C", str(AQUI), *a], capture_output=True, text=True).stdout.strip()
    # Lo que solo cambia en los finales de línea no cuenta.
    cambios = git("-c", "core.safecrlf=false", "diff", "HEAD", "--ignore-cr-at-eol", "--numstat", "--", ":/frontend", ":/desktop", ":/crates")
    return git("rev-parse", "--short", "HEAD") + (" + cambios sin guardar" if cambios else "")


def lugares(sec: dict) -> dict:
    """Dónde medir: el tramo con más dibujos y el hueco más largo sin ninguno."""
    inicio, fin_clip = sec["inicio"], sec["fin"]
    dibujos = sorted((max(i, inicio), min(f, fin_clip)) for i, f in sec["dibujos"]
                      if max(i, inicio) < min(f, fin_clip))
    ultimo = max(inicio, fin_clip - 4000)
    pasos = [inicio + n for n in range(0, int(ultimo - inicio), 250)] + [ultimo]
    carga = lambda a: sum(max(0, min(f, a + 4000) - max(i, a)) for i, f in dibujos)
    con = max(pasos, key=carga)
    huecos, fin = [], sec["inicio"]
    for i, f in dibujos:
        huecos.append((i - fin, fin))
        fin = max(fin, f)
    huecos.append((sec["fin"] - fin, fin))
    largo, hueco = max(huecos)
    if not carga(con):
        raise SystemExit("La secuencia necesita al menos un dibujo")
    # Un clip puede estar cubierto por dibujos de principio a fin. Sigue siendo
    # válido para medir la ruta con dibujos; en ese caso no inventamos un tramo
    # «sin dibujos» y el banco lo omite explícitamente.
    if largo < 14_000:
        return {"con": con, "hueco": None, "libre": 0}
    return {"con": con, "hueco": hueco + 500, "libre": largo - 1000, "agregar": hueco + 2000, "lejos": hueco + 9000}


def momentos(sitio: dict) -> list[float]:
    """Antes, al entrar, durante, al salir y después de los agregados, y dos con los dibujos del proyecto."""
    a, con = sitio["agregar"], sitio["con"]
    return [a - 100, a + 20, a + 200, a + 500, a + 800, a + 980, a + 1040, a + 3000, con + 1000, con + 2500]


def medir_exportacion(t: Tobby, sec: dict, sitio: dict, args) -> dict:
    exportacion.preparar(t)
    referencias = RESULTADOS / "referencias"
    # En un partido hay sitio para medir un minuto entero sin dibujos: ahí se nota copiar sin convertir.
    seguido = 60_000 if sitio["libre"] > 60_000 else 12_000
    casos = [("con dibujos", sitio["con"], min(4000, sec["fin"] - sitio["con"]), True, args.repeticiones)]
    if sitio["hueco"] is not None:
        casos.append(("sin dibujos", sitio["hueco"], seguido, False, args.repeticiones))
    else:
        print("  sin dibujos: omitido (no hay 14 s libres)", flush=True)
    casos.append(("clip completo", sec["inicio"], min(sec["fin"] - sec["inicio"], 120_000), True, args.repeticiones))
    escenarios, controles = {}, {}
    for nombre, desde, dura, con, veces in casos:
        medida, archivo = exportacion.medir(t, nombre.replace(" ", "-"), desde, dura, sec["fps"], veces)
        escenarios[nombre] = medida
        print("  Etapas:", medida["etapas"], flush=True)
        print(f"  {nombre}: {medida['mediana']:.0f} cuadros/s ({medida['segundos']:.1f} s, varía {medida['dispersion']} %)", flush=True)
        guardado = lambda quien: referencias / quien / f"{nombre.replace(' ', '-')}.mp4"
        previo = guardado(args.referencia) if args.referencia else None
        controles.update({f"{nombre}: {k}": v for k, v in exportacion.controles(archivo, sec, desde, dura, con, previo).items()})
        if not args.referencia:
            exportacion.guardar_referencia(archivo, guardado(args.nombre))
    return {"escenarios": escenarios, "controles": controles}


def medir_reproduccion(t: Tobby, _sec: dict, sitio: dict, args) -> dict:
    modulos, escenarios, reparto, puestos = Modulos(), {}, {}, 0
    lista = reproduccion.presets(t)

    def apunta(nombre: str, desde: float) -> None:
        escenarios[nombre] = m = reproduccion.medir(t, desde, args.repeticiones)
        print(f"  {nombre}: {m['mediana']:.0f} cuadros/s (el 5 % peor, más de {m['p95_ms']:.0f} ms; interfaz ocupada {m['ocupacion']:.0f} %; varía {m['dispersion']} %)", flush=True)

    apunta("tramo con tus dibujos", sitio["con"])
    for cuantos in reproduccion.AGREGADOS:
        reproduccion.insertar(t, lista[puestos:cuantos], sitio["agregar"])
        puestos = max(puestos, cuantos)
        t.js("__banco.linea().clearSelection.emit()")
        time.sleep(0.8)
        apunta(f"{cuantos} dibujos", sitio["lejos"])
        if cuantos in (0, reproduccion.AGREGADOS[-1]):
            reparto[f"{cuantos} dibujos"] = reproduccion.perfilar(t, sitio["lejos"], modulos)

    fotos = reproduccion.retratos(t, momentos(sitio))
    carpeta = RESULTADOS / "referencias" / (args.referencia or args.nombre) / "fotos"
    controles = {"nada queda en pantalla al reproducir": reproduccion.quedan_restos(t, sitio["agregar"] - 700) < IMAGEN_IGUAL}
    if args.referencia:
        cambios = [reproduccion.distintos((carpeta / f"{n}.png").read_bytes(), f) for n, f in enumerate(fotos)]
        controles["se ve igual que la referencia"] = max(cambios) < IMAGEN_IGUAL
        print("  imagen distinta (%):", cambios)
    else:
        carpeta.mkdir(parents=True, exist_ok=True)
        for n, f in enumerate(fotos):
            (carpeta / f"{n}.png").write_bytes(f)
    return {"escenarios": escenarios, "controles": controles, "reparto": reparto, "agregados": [p["nombre"] for p in lista[:puestos]]}


def abrir_copia(t: Tobby, args) -> tuple[Path, dict, dict]:
    t.cerrar(ID_COPIA)
    t.recargar()
    archivo = crear_copia(Path(args.proyecto).resolve())
    sec = secuencia(archivo, args.secuencia)
    sitio = lugares(sec)
    if sitio["hueco"] is None and getattr(args, "solo", None) != "exportacion":
        raise SystemExit("Reproducción necesita 14 s libres. Usa medir con --solo exportacion para este clip.")
    t.abrir(str(archivo), sec["id"])
    return archivo, sec, sitio


def limpiar(t: Tobby) -> None:
    t.cerrar(ID_COPIA)
    time.sleep(1)
    borrar_copias()
    shutil.rmtree(carpeta_temporal() / "exportado", ignore_errors=True)


def mostrar(controles: dict) -> None:
    for control, bien in controles.items():
        print("  ", "BIEN" if bien else "MAL ", control)


def orden_medir(args) -> None:
    datos = {"nombre": args.nombre, "fecha": datetime.now().isoformat(timespec="minutes"), "version": version()}
    t = Tobby()
    try:
        # La reproducción va primero: exportar calienta el equipo y la frena.
        for parte, medidor in (("reproduccion", medir_reproduccion), ("exportacion", medir_exportacion)):
            if args.solo not in (None, parte):
                continue
            situacion = condiciones(args.compilacion)
            print(parte.upper(), situacion)
            archivo, sec, sitio = abrir_copia(t, args)
            datos[parte] = {"condiciones": situacion, **medidor(t, sec, sitio, args)}
            datos[parte]["controles"]["sin errores en la interfaz"] = not (errores := t.errores())
            print("  errores:", errores) if errores else None
            mostrar(datos[parte]["controles"])
    finally:
        limpiar(t)
    RESULTADOS.mkdir(exist_ok=True)
    (RESULTADOS / f"{args.nombre}.json").write_text(json.dumps(datos, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def orden_enfrentar(args) -> None:
    """Antes y después, alternados en la misma sesión: el calor o la batería afectan igual a los dos.

    El ruido se calcula entre tandas, cada una con la interfaz recién cargada: dentro de una
    misma tanda las repeticiones se parecen mucho y harían creer que una casualidad es una mejora.
    """
    ensayo = (AQUI / "ensayos" / f"{args.ensayo}.js").read_text(encoding="utf-8") if args.ensayo else None
    inicio, t, cuantos = condiciones(args.compilacion), Tobby(), reproduccion.AGREGADOS[-1]
    print(inicio)
    valores, fotos, controles, errores = {"antes": {}, "despues": {}}, {}, {}, []
    try:
        archivo, sec, sitio = abrir_copia(t, args)
        reproduccion.insertar(t, reproduccion.presets(t)[:cuantos], sitio["agregar"])
        t.cerrar(ID_COPIA)
        for lado in ("antes", "despues", "despues", "antes", "antes", "despues", "despues", "antes")[: args.tandas]:
            if not ensayo:
                urllib.request.urlopen(f"http://127.0.0.1:{PUERTO}/__version/{int(lado == 'despues')}").close()
            t.recargar()
            t.abrir(str(archivo), sec["id"])
            if ensayo and lado == "despues":
                t.js(ensayo)
            for escenario, desde in ((f"{cuantos} dibujos", sitio["lejos"]), ("tramo con tus dibujos", sitio["con"])):
                m = reproduccion.medir(t, desde, args.repeticiones)
                valores[lado].setdefault(escenario, []).append(m["mediana"])
                print(f"  {lado:8} {escenario}: {m['mediana']:.0f} cuadros/s", flush=True)
            if lado not in fotos:
                fotos[lado] = reproduccion.retratos(t, momentos(sitio))
                if lado == "despues":
                    controles["nada queda en pantalla al reproducir"] = reproduccion.quedan_restos(t, sitio["agregar"] - 700) < IMAGEN_IGUAL
            errores += t.errores()
    finally:
        limpiar(t)
    cambios = [reproduccion.distintos(a, b) for a, b in zip(fotos["antes"], fotos["despues"])]
    controles.update({"se ve igual que antes": max(cambios) < IMAGEN_IGUAL, "sin errores en la interfaz": not errores})
    print("  imagen distinta (%):", cambios, *errores)
    mostrar(controles)
    lados = {lado: {"condiciones": c, "escenarios": {n: resumen(v) for n, v in valores[lado].items()}, "controles": controles} for lado, c in (("antes", inicio), ("despues", condiciones(args.compilacion)))}
    imprimir_veredicto("REPRODUCCION", lados["antes"], lados["despues"], decidir(lados["antes"], lados["despues"], metas()["reproduccion"]))
    RESULTADOS.mkdir(exist_ok=True)
    (RESULTADOS / f"{args.nombre}.json").write_text(json.dumps({"nombre": args.nombre, "version": version(), "ensayo": args.ensayo, **lados}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def metas() -> dict:
    return json.loads((AQUI / "metas.json").read_text(encoding="utf-8"))


def imprimir_veredicto(parte: str, antes: dict, despues: dict, r: dict) -> None:
    print(f"{parte}: {r['decision']}" + (f" — {'; '.join(r['motivos'])}" if r["motivos"] else ""))
    for n, cambio in r["mejoras"].items():
        a, b = antes["escenarios"][n], despues["escenarios"][n]
        print(f"  {n}: {a['mediana']:.0f} → {b['mediana']:.0f} cuadros/s ({cambio:+} %; varían {a['dispersion']} y {b['dispersion']} %)")


def orden_comparar(args) -> None:
    base, nuevo = (json.loads((RESULTADOS / f"{n}.json").read_text(encoding="utf-8")) for n in (args.base, args.candidato))
    for parte, reglas in metas().items():
        if parte not in base or parte not in nuevo:
            continue
        r = decidir(base[parte], nuevo[parte], reglas)
        if parte == "reproduccion":
            # Entre dos sesiones la misma versión llega a variar un 50 %.
            r.update(decision="solo orientativo", motivos=["para decidir usa «enfrentar»"])
        imprimir_veredicto(parte.upper(), base[parte], nuevo[parte], r)
        print("  meta", "cumplida" if cumple_meta(nuevo[parte]["escenarios"], reglas["meta"]) else "sin cumplir")


def orden_copia(args) -> None:
    veces, segundos = (int(v) for v in args.dibujos.split("x"))
    desde, dura = args.desde * 60, args.minutos * 60
    dibujos = [(desde + dura * (n + 0.5) / veces, desde + dura * (n + 0.5) / veces + segundos) for n in range(veces)]
    try:
        print(json.dumps(copia.ensayar(Path(args.video).resolve(), desde, dura, dibujos), ensure_ascii=False, indent=1))
    finally:
        # Un partido entero ocupa varios GB.
        if not args.guardar:
            shutil.rmtree(carpeta_temporal() / "copia", ignore_errors=True)


def orden_servir(args) -> None:
    """Sirve compilaciones ya hechas en el puerto que Tobby espera, sin la memoria que gasta `ng serve`.

    Con dos carpetas, «enfrentar» pasa de una a otra pidiendo /__version/0 y /__version/1.
    """
    activa = [args.carpetas[0]]

    class Pagina(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=activa[0], **k)

        def do_GET(self):
            if self.path in ("/__version/0", "/__version/1"):
                activa[0] = args.carpetas[min(int(self.path[-1]), len(args.carpetas) - 1)]
                self.send_response(204)
                self.end_headers()
            else:
                super().do_GET()

        def end_headers(self):
            # Las dos versiones usan los mismos nombres de archivo.
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def log_message(self, *_):
            """Sin registro: cada recarga son decenas de archivos."""

    class Servidor(http.server.ThreadingHTTPServer):
        # La interfaz pide unos 50 archivos de golpe; con la cola normal, de 5, se rechazaba alguno y no arrancaba.
        request_queue_size = 256

    Servidor(("127.0.0.1", PUERTO), Pagina).serve_forever()


def main() -> None:
    raiz = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ordenes = raiz.add_subparsers(required=True)
    comunes = argparse.ArgumentParser(add_help=False)
    comunes.add_argument("nombre", type=nombre_valido)
    comunes.add_argument("--proyecto", required=True)
    comunes.add_argument("--secuencia", required=True)
    comunes.add_argument("--compilacion", choices=("desarrollo", "optimizada"), required=True)
    medir = ordenes.add_parser("medir", parents=[comunes])
    medir.add_argument("--referencia", type=nombre_valido, help="medida anterior con la que se comparan las imágenes")
    medir.add_argument("--solo", choices=("exportacion", "reproduccion"))
    medir.add_argument("--repeticiones", type=int, default=3)
    medir.set_defaults(orden=orden_medir)
    duelo = ordenes.add_parser("enfrentar", parents=[comunes])
    duelo.add_argument("--ensayo", type=nombre_valido, help="cambio en memoria (ensayos/NOMBRE.js), para probar una idea antes de programarla")
    duelo.add_argument("--tandas", type=int, choices=(4, 8), default=8)
    duelo.add_argument("--repeticiones", type=int, default=2)
    duelo.set_defaults(orden=orden_enfrentar)
    comparar = ordenes.add_parser("comparar")
    comparar.add_argument("base", type=nombre_valido)
    comparar.add_argument("candidato", type=nombre_valido)
    comparar.set_defaults(orden=orden_comparar)
    ensayo = ordenes.add_parser("copia")
    ensayo.add_argument("--video", required=True)
    ensayo.add_argument("--desde", type=float, default=10, help="minuto donde empieza")
    ensayo.add_argument("--minutos", type=float, default=5)
    ensayo.add_argument("--dibujos", default="2x15", help="tramos x segundos")
    ensayo.add_argument("--guardar", action="store_true", help="no borrar el video unido")
    ensayo.set_defaults(orden=orden_copia)
    servir = ordenes.add_parser("servir")
    servir.add_argument("carpetas", nargs="+")
    servir.set_defaults(orden=orden_servir)
    args = raiz.parse_args()
    args.orden(args)


if __name__ == "__main__":
    main()
