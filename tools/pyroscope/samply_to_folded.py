"""Convierte un perfil de samply (+ .syms.json) a stacks plegados para Pyroscope.

Uso: python -I samply_to_folded.py profile.json.gz profile.json.syms.json salida.folded

El peso de cada muestra es threadCPUDelta (microsegundos de CPU reales), de modo
que el tiempo bloqueado/esperando no cuenta como trabajo.
"""
import bisect, gzip, json, sys
from collections import Counter, defaultdict

def _ruta_segura(valor):
    """Acepta sólo rutas dentro de la carpeta que contiene el repositorio o de la temporal del sistema."""
    import tempfile
    from pathlib import Path as _P
    bases = (_P(__file__).resolve().parents[3], _P(tempfile.gettempdir()).resolve())
    ruta = _P(valor).resolve()
    if not any(ruta.is_relative_to(base) for base in bases):
        raise SystemExit(f"La ruta {valor} queda fuera de las carpetas permitidas: {', '.join(map(str, bases))}")
    return ruta


prof_path, syms_path, out_path = (str(_ruta_segura(v)) for v in sys.argv[1:4])
p = json.load(gzip.open(prof_path))
s = json.load(open(syms_path))
strs = s["string_table"]

# lib index -> (rvas, sizes, nombres)
by_key = {(d["debug_name"], d["code_id"]): d for d in s["data"]}
libs = []
for lib in p["libs"]:
    d = by_key.get((lib["debugName"], lib["codeId"]))
    if d and d["symbol_table"]:
        st = sorted(d["symbol_table"], key=lambda e: e["rva"])
        libs.append(([e["rva"] for e in st], [e["size"] for e in st], [strs[e["symbol"]] for e in st]))
    else:
        libs.append(None)


def short(name):
    return name.replace(";", ":").replace("\n", " ")[:180]


folded = Counter()
per_proc = Counter()
per_thread = Counter()
self_t = Counter()
incl_t = Counter()

for t in p["threads"]:
    sm = t["samples"]
    if not sm["length"]:
        continue
    ft, fn, st, rt, sa = t["frameTable"], t["funcTable"], t["stackTable"], t["resourceTable"], t["stringArray"]
    cache = {}

    def frame_name(fi):
        if fi in cache:
            return cache[fi]
        func = ft["func"][fi]
        raw = sa[fn["name"][func]]
        res = fn["resource"][func]
        lib = rt["lib"][res] if res is not None and res >= 0 else None
        mod = sa[rt["name"][res]] if res is not None and res >= 0 else "?"
        name = raw
        tab = libs[lib] if lib is not None and lib < len(libs) else None
        addr = ft["address"][fi]
        if tab and addr is not None and addr >= 0:
            i = bisect.bisect_right(tab[0], addr) - 1
            if i >= 0 and addr < tab[0][i] + max(tab[1][i], 1):
                name = tab[2][i]
        cache[fi] = short(f"{name} [{mod}]")
        return cache[fi]

    tname = t.get("name") or "thread"
    proc = t.get("processName") or "?"
    for stack, cpu in zip(sm["stack"], sm["threadCPUDelta"]):
        if stack is None or not cpu:
            continue
        frames = []
        cur = stack
        while cur is not None:
            frames.append(frame_name(st["frame"][cur]))
            cur = st["prefix"][cur]
        frames.reverse()  # raiz -> hoja
        key = ";".join([short(tname)] + frames)
        folded[key] += cpu
        per_proc[proc] += cpu
        per_thread[tname] += cpu
        self_t[frames[-1]] += cpu
        for f in set(frames):
            incl_t[f] += cpu

with open(out_path, "w", encoding="utf-8") as f:
    for k, v in folded.items():
        f.write(f"{k} {v}\n")

total = sum(per_proc.values()) or 1
print(f"CPU total: {total/1e6:.2f} s en {len(folded)} stacks")
print("\n== por hilo ==")
for k, v in per_thread.most_common(8):
    print(f"{v/1e6:7.2f}s {100*v/total:5.1f}%  {k}")
print("\n== top self ==")
for k, v in self_t.most_common(25):
    print(f"{v/1e6:7.2f}s {100*v/total:5.1f}%  {k}")
print("\n== top inclusivo ==")
for k, v in incl_t.most_common(30):
    print(f"{v/1e6:7.2f}s {100*v/total:5.1f}%  {k}")
