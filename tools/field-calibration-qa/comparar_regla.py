"""Compara CSV de regla.py del mismo clip, resolución, reloj y configuración."""
import argparse
import csv
import math
from collections import defaultdict

import numpy as np


def leer(ruta):
    medidas = {}
    with open(ruta, encoding="utf8", newline="") as entrada:
        for fila in csv.DictReader(entrada):
            clave = int(fila["imagen"]), fila["marca"], int(fila["tramo"])
            if clave in medidas:
                raise ValueError(f"Medición duplicada en {ruta}: {clave}")
            medidas[clave] = abs(float(fila["separacion_px"]))
    return {k: v for k, v in medidas.items() if math.isfinite(v)}


def comparar(antes, despues):
    comunes = sorted(antes.keys() & despues.keys())
    if not comunes:
        raise ValueError("Sin tramos medidos en común")
    print(f"Medidos {len(antes)} y {len(despues)}, comunes {len(comunes)}")
    for nombre, incluir in [
        ("Total", lambda m: True),
        ("Medio", lambda m: m == "medio"),
        ("Círculo", lambda m: m == "circulo"),
        ("Medialunas", lambda m: m.startswith("luna")),
        ("Curvas", lambda m: m.startswith(("circulo", "luna"))),
    ]:
        grupos = defaultdict(list)
        for k in comunes:
            if incluir(k[1]):
                grupos[k[0]].append([antes[k], despues[k]])
        if not grupos:
            continue
        datos = np.concatenate(list(grupos.values()))
        peores = np.array([np.max(g, axis=0) for g in grupos.values()])
        print(nombre, len(datos), "tramos en", len(grupos), "imágenes")
        for etiqueta, par in [
            ("media", datos.mean(axis=0)), ("p95", np.percentile(datos, 95, axis=0)),
            ("peor por imagen (media)", peores.mean(axis=0)), ("máximo", peores.max(axis=0)),
        ]:
            print(f"  {etiqueta}: {par[0]:.3f} -> {par[1]:.3f} px")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("antes")
    parser.add_argument("despues")
    args = parser.parse_args()
    comparar(leer(args.antes), leer(args.despues))
