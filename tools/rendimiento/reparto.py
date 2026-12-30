"""Reparte un perfil de CPU de la interfaz entre las partes de Tobby.

La compilación de desarrollo conserva un comentario con el archivo de origen antes de cada
módulo, así que basta con la línea de cada función para saber de dónde sale.
"""
import bisect
import collections
import re
import urllib.request

MODULO = re.compile(r"^// ((?:src/app|node_modules)/\S+)")
MOTOR = "core/services/rendering/"


class Modulos:
    def __init__(self):
        self._guiones: dict[str, tuple[list[int], list[str]]] = {}

    def de(self, url: str, linea: int) -> str:
        if not url.startswith("http://localhost:4200/"):
            return ""
        if url not in self._guiones:
            lineas, nombres = [], []
            for n, texto in enumerate(urllib.request.urlopen(url, timeout=20).read().decode("utf-8").splitlines()):
                hallado = MODULO.match(texto)
                if hallado:
                    lineas.append(n)
                    nombres.append(hallado[1].removeprefix("src/app/"))
            self._guiones[url] = (lineas, nombres)
        lineas, nombres = self._guiones[url]
        k = bisect.bisect_right(lineas, linea) - 1
        return nombres[k] if k >= 0 else ""


def parte(pila: list[tuple[str, str]]) -> str:
    """A qué parte de Tobby se le carga una muestra. `pila`: (función, módulo), de la hoja a la raíz."""
    hoja = pila[0][0]
    if hoja == "(idle)":
        return "libre"
    if hoja == "(program)":
        return "navegador"
    if hoja == "(garbage collector)":
        return "limpieza de memoria"
    for funcion, modulo in pila:
        if modulo.endswith("rendering/render-engine.ts"):
            if funcion in ("update", "seek"):
                return "actualizar dibujos"
            if funcion in ("render", "_doRender", "_order", "renderToTarget"):
                return "pintar el lienzo"
        if modulo.startswith("core/components/timeline/") or modulo.startswith("features/timeline/"):
            return "línea de tiempo"
        if modulo.startswith("features/playback/"):
            return "panel del reproductor"
    if any(m.startswith(MOTOR) for _, m in pila):
        return "resto del lienzo"
    if any("@angular" in m for _, m in pila):
        return "interfaz (Angular)"
    return "otros"


def repartir(perfil: dict, modulos: Modulos) -> dict:
    nodos = {n["id"]: n for n in perfil["nodes"]}
    padre = {hijo: n["id"] for n in perfil["nodes"] for hijo in n.get("children", [])}

    def cadena(k):
        pila = []
        while k is not None:
            marco = nodos[k]["callFrame"]
            pila.append((marco["functionName"], modulos.de(marco["url"], marco["lineNumber"])))
            k = padre.get(k)
        return pila

    pilas = {k: cadena(k) for k in set(perfil["samples"])}
    total = sum(perfil["timeDeltas"]) or 1
    partes, dibujos = collections.Counter(), collections.Counter()
    for muestra, delta in zip(perfil["samples"], perfil["timeDeltas"]):
        pila = pilas[muestra]
        cual = parte(pila)
        partes[cual] += delta
        if cual == "actualizar dibujos":
            # La clase de dibujo que trabaja: el módulo más cercano a la raíz con su `onUpdate`.
            dueno = next((m for f, m in reversed(pila) if f in ("onUpdate", "onPlaced") and m.startswith(MOTOR)), "común a todos")
            dibujos[dueno.removeprefix(MOTOR)] += delta
    porcentaje = lambda c: {k: round(100 * v / total, 1) for k, v in c.most_common(12)}
    return {"partes": porcentaje(partes), "dibujos": porcentaje(dibujos)}
