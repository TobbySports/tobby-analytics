"""Comparación ABBA de canales con la misma app y el mismo clip. Requiere psutil."""
import argparse
import filecmp
import json
import threading
import time
from contextlib import contextmanager
from datetime import datetime

import psutil

import banco
import cuadros
import exportacion
from tobby import Tobby


@contextmanager
def recursos(app, resultado):
    detener = threading.Event()
    acumulado = {}
    anterior = {}
    picos = []
    inicio = time.monotonic()

    def muestra():
        rss = 0
        for proceso in [app, *app.children(recursive=True)]:
            try:
                with proceso.oneshot():
                    cpu = proceso.cpu_times()
                    rss += proceso.memory_info().rss
                    valor = cpu.user + cpu.system
                    acumulado[proceso] = valor - anterior.setdefault(proceso, valor if not picos else 0)
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue
        picos.append(rss)

    def observar():
        while not detener.wait(0.5):
            muestra()

    muestra()
    hilo = threading.Thread(target=observar)
    hilo.start()
    try:
        yield
    finally:
        detener.set()
        hilo.join()
        muestra()
        segundos = time.monotonic() - inicio
        resultado.update(cpu_s=round(sum(acumulado.values()), 2),
                         cpu_pct=round(100 * sum(acumulado.values()) / segundos / psutil.cpu_count(), 2),
                         rss_pico_mib=round(max(picos) / 2**20), rss_inicio_mib=round(picos[0] / 2**20))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pid", type=int)
    parser.add_argument("proyecto")
    parser.add_argument("secuencia")
    parser.add_argument("referencia", type=banco.nombre_valido)
    parser.add_argument("--corto", action="store_true")
    parser.add_argument("--estable", action="store_true", help="Repetir tres veces el canal socket con dos PBO")
    parser.add_argument("--lectura", action="store_true", help="Comparar precarga, transporte y PBO en orden inverso al volver")
    parser.add_argument("--gpu", choices=("socket", "shared", "direct"), help="Comparar 2 y 3 PBO o la lectura directa a memoria compartida")
    args = parser.parse_args()
    args.solo = "exportacion"
    app = psutil.Process(args.pid)
    nombre = "con-dibujos" if args.corto else "clip-completo"
    ref = banco.RESULTADOS / "referencias" / args.referencia / (nombre + ".mp4")
    if not ref.is_file():
        raise FileNotFoundError(ref)
    salida = banco.RESULTADOS / datetime.now().strftime("memoria-%Y%m%d-%H%M%S.jsonl")
    print(salida, flush=True)
    t = Tobby()
    previo = t.js("sessionStorage.getItem('tobby.export.shared')")
    previo_gpu = t.js("sessionStorage.getItem('tobby.export.pbo')")
    previo_lectura = t.js("sessionStorage.getItem('tobby.export.prefetch')")
    try:
        _, sec, sitio = banco.abrir_copia(t, args)
        exportacion.preparar(t)
        desde = sitio["con"] if args.corto else sec["inicio"]
        duracion = 4000 if args.corto else sec["fin"] - desde
        casos = [(args.gpu, n) for n in ([3, 2] if args.corto else [2, 3, 3, 2])] if args.gpu else [
            (m, None) for m in (["shared", "socket"] if args.corto else ["socket", "shared", "shared", "socket"])]
        if args.gpu == "direct":
            casos = [("shared", n) for n in (["direct", 2] if args.corto else [2, "direct", "direct", 2])]
        if args.estable:
            casos = [("socket", 2)] * 3
        pruebas = [(modo, buffers, None) for modo, buffers in casos]
        if args.lectura:
            ida = [("socket", 2, 1), ("socket", 2, 2), ("shared", 2, 2), ("socket", 3, 2)]
            pruebas = ida + ida[::-1]
        for modo, buffers, profundidad in pruebas:
            if profundidad:
                t.funcion("sessionStorage.setItem('tobby.export.prefetch', d.valor)", valor=str(profundidad))
            t.funcion("d.n ? sessionStorage.setItem('tobby.export.pbo', d.n) : sessionStorage.removeItem('tobby.export.pbo')", n=buffers)
            t.funcion("sessionStorage.setItem('tobby.export.shared', d.valor)", valor="1" if modo == "shared" else "0")
            r = {"pedido": modo, "buffers": buffers, "condiciones": banco.condiciones("optimizada")}
            with recursos(app, r):
                _, archivo, _ = exportacion.exportar(t, nombre, desde, duracion, r)
            r["identico"] = filecmp.cmp(archivo, ref, shallow=False)
            r["cuadros"] = cuadros.ritmo(archivo)["cuadros"]
            r["errores"] = t.errores()
            print(r, flush=True)
            with salida.open("a", encoding="utf-8") as registro:
                registro.write(json.dumps(r, ensure_ascii=False) + "\n")
            if buffers and (not r["gpu"] or r["gpu"]["buffers"] != (2 if buffers == "direct" else buffers)
                            or bool(r["gpu"].get("direct")) != (buffers == "direct")):
                raise RuntimeError("No se activó la lectura GPU pedida")
            if r["transporte"] != modo or not r["identico"] or r["errores"]:
                raise RuntimeError("Revisar transporte, salida o errores antes de comparar")
            if profundidad and r["gpu"].get("sourceDepth") != profundidad:
                raise RuntimeError("No se activó la profundidad de lectura solicitada")
    finally:
        t.funcion("d.valor === null ? sessionStorage.removeItem('tobby.export.prefetch') : sessionStorage.setItem('tobby.export.prefetch',d.valor)", valor=previo_lectura)
        t.funcion("d.valor === null ? sessionStorage.removeItem('tobby.export.pbo') : sessionStorage.setItem('tobby.export.pbo',d.valor)", valor=previo_gpu)
        t.funcion("d.valor === null ? sessionStorage.removeItem('tobby.export.shared') : sessionStorage.setItem('tobby.export.shared',d.valor)", valor=previo)
        banco.limpiar(t)
        t.llamar("Emulation.clearDeviceMetricsOverride")


if __name__ == "__main__":
    main()
