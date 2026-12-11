import csv,json,sys,collections

def _ruta_segura(valor):
    """Acepta sólo rutas dentro de la carpeta que contiene el repositorio o de la temporal del sistema."""
    import tempfile
    from pathlib import Path as _P
    bases = (_P(__file__).resolve().parents[3], _P(tempfile.gettempdir()).resolve())
    ruta = _P(valor).resolve()
    if not any(ruta.is_relative_to(base) for base in bases):
        raise SystemExit(f"La ruta {valor} queda fuera de las carpetas permitidas: {', '.join(map(str, bases))}")
    return ruta

d=str(_ruta_segura(sys.argv[1]))
rows=list(csv.DictReader(open(d+'/procesos.csv')))
T=sorted({float(r['t']) for r in rows}); dur=(T[-1]-T[0]) or 1
g=collections.defaultdict(lambda:{'cpu':[], 'rss':[]})
for r in rows:
    g[r['grupo']]['cpu'].append(float(r['cpu_pct'])); g[r['grupo']]['rss'].append(float(r['rss_mb']))
# totales: suma por instante
tot=collections.defaultdict(lambda:[0,0])
for r in rows: tot[r['t']][0]+=float(r['cpu_pct']); tot[r['t']][1]+=float(r['rss_mb'])
print(f"duración muestreada {dur:.0f}s, muestras {len(T)}")
print(f"{'grupo':34}{'CPU prom %':>11}{'CPU máx %':>10}{'CPU-seg':>9}{'RSS máx MB':>11}")
for k,v in sorted(g.items(),key=lambda kv:-sum(kv[1]['cpu'])):
    n=len(v['cpu']); print(f"{k:34}{sum(v['cpu'])/len(T):11.1f}{max(v['cpu']):10.1f}{sum(v['cpu'])*0.5/100:9.1f}{max(v['rss']):11.0f}")
print("TOTAL cpu medio %.0f%% (de 800%% con 8 hilos), pico RAM total %.0f MB"%(sum(t[0] for t in tot.values())/len(tot), max(t[1] for t in tot.values())))
