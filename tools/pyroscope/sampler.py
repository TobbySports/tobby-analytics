"""Medidor por proceso: CPU (% de un núcleo) y RSS cada 0,5 s para app.exe, los
procesos de WebView2 (por tipo) y ffmpeg. Termina al aparecer el archivo STOP.

Uso: python -I sampler.py salida.csv STOP
"""
import csv, os, re, sys, time
import psutil

def _ruta_segura(valor):
    """Acepta sólo rutas dentro de la carpeta que contiene el repositorio o de la temporal del sistema."""
    import tempfile
    from pathlib import Path as _P
    bases = (_P(__file__).resolve().parents[3], _P(tempfile.gettempdir()).resolve())
    ruta = _P(valor).resolve()
    if not any(ruta.is_relative_to(base) for base in bases):
        raise SystemExit(f"La ruta {valor} queda fuera de las carpetas permitidas: {', '.join(map(str, bases))}")
    return ruta


out, stop = (str(_ruta_segura(v)) for v in sys.argv[1:3])


def group(p):
    try:
        name = p.name().lower()
        if name == "app.exe":
            return "app.exe(rust)"
        if "ffmpeg" in name or "ffprobe" in name:
            return "ffmpeg"
        if name == "msedgewebview2.exe":
            cl = " ".join(p.cmdline())
            m = re.search(r"--type=([\w-]+)", cl)
            t = m.group(1) if m else "browser"
            if t == "utility":
                m2 = re.search(r"--utility-sub-type=([\w.]+)", cl)
                t = "utility:" + (m2.group(1).split(".")[-1] if m2 else "?")
            return "webview:" + t
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        pass
    return None


def tree_roots():
    return [p for p in psutil.process_iter(["name"]) if (p.info["name"] or "").lower() == "app.exe"]


procs = {}
t0 = time.time()
with open(out, "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["t", "grupo", "cpu_pct", "rss_mb", "n"])
    while not os.path.exists(stop):
        roots = tree_roots()
        pool = {}
        for r in roots:
            try:
                for p in [r] + r.children(recursive=True):
                    pool[p.pid] = p
            except psutil.NoSuchProcess:
                pass
        for pid, p in pool.items():
            if pid not in procs:
                procs[pid] = p
                try:
                    p.cpu_percent(None)
                except psutil.Error:
                    pass
        time.sleep(0.5)
        agg = {}
        for pid, p in list(procs.items()):
            if pid not in pool:
                del procs[pid]
                continue
            g = group(p)
            if not g:
                continue
            try:
                c = p.cpu_percent(None)
                rss = p.memory_info().rss / 1048576
            except psutil.Error:
                continue
            a = agg.setdefault(g, [0.0, 0.0, 0])
            a[0] += c
            a[1] += rss
            a[2] += 1
        now = round(time.time() - t0, 2)
        for g, (c, r, n) in agg.items():
            w.writerow([now, g, round(c, 1), round(r, 1), n])
        f.flush()
