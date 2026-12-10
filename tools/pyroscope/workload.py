"""Conduce Tobby por CDP: reproducción, reproducción con dibujos, 4x y exportación.
Por fase guarda: métricas de Chromium, tareas largas, cuadros perdidos y perfil JS.
Uso: python -I workload.py carpeta_salida
"""
import json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import C

def _ruta_segura(valor):
    """Acepta sólo rutas dentro de la carpeta que contiene el repositorio o de la temporal del sistema."""
    import tempfile
    from pathlib import Path as _P
    bases = (_P(__file__).resolve().parents[3], _P(tempfile.gettempdir()).resolve())
    ruta = _P(valor).resolve()
    if not any(ruta.is_relative_to(base) for base in bases):
        raise SystemExit(f"La ruta {valor} queda fuera de las carpetas permitidas: {', '.join(map(str, bases))}")
    return ruta


out = str(_ruta_segura(sys.argv[1]))
os.makedirs(out, exist_ok=True)
c = C()
c.call("Runtime.enable")
c.call("Performance.enable")
c.call("Profiler.enable")
c.call("Profiler.setSamplingInterval", interval=500)

JS_HELPERS = """
window.__lt = window.__lt || {n:0, ms:0, max:0};
if(!window.__ltObs){ window.__ltObs=new PerformanceObserver(l=>{for(const e of l.getEntries()){__lt.n++;__lt.ms+=e.duration;__lt.max=Math.max(__lt.max,e.duration)}}); try{__ltObs.observe({entryTypes:['longtask']})}catch(e){} }
window.__click = t => { const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()===t); if(b){b.click();return true} return false };
window.__sel = (i,txt) => { const s=document.querySelectorAll('select')[i]; const o=[...s.options].find(o=>o.text.trim()===txt); if(!o) return false; s.value=o.value; s.dispatchEvent(new Event('change',{bubbles:true})); return true };
window.__seek = t => { const v=document.querySelector('video'); v.currentTime=t; return v.currentTime };
true
"""
c.ev(JS_HELPERS)


def metrics():
    m = c.call("Performance.getMetrics")["result"]["metrics"]
    d = {x["name"]: x["value"] for x in m}
    keep = ["TaskDuration", "ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "JSHeapUsedSize", "Nodes"]
    return {k: d.get(k, 0) for k in keep}


def vq():
    return c.ev("(()=>{const v=document.querySelector('video');const q=v.getVideoPlaybackQuality();return {total:q.totalVideoFrames,dropped:q.droppedVideoFrames,t:v.currentTime}})()")


phases = []


def phase(name, action, secs=None, until=None, timeout=600):
    print(f"== {name}", flush=True)
    c.ev("window.__lt={n:0,ms:0,max:0}; true")
    m0, q0, t0 = metrics(), vq(), time.time()
    c.call("Profiler.start")
    start_wall = time.time()
    action()
    if secs:
        time.sleep(secs)
    if until:
        while time.time() - start_wall < timeout and not until():
            time.sleep(0.5)
    wall = time.time() - start_wall
    prof = c.call("Profiler.stop")["result"]["profile"]
    m1, q1 = metrics(), vq()
    lt = c.ev("JSON.stringify(window.__lt)")
    rec = {
        "fase": name, "seg": round(wall, 1),
        "tarea_s": round(m1["TaskDuration"] - m0["TaskDuration"], 2),
        "script_s": round(m1["ScriptDuration"] - m0["ScriptDuration"], 2),
        "layout_s": round(m1["LayoutDuration"] - m0["LayoutDuration"], 2),
        "estilo_s": round(m1["RecalcStyleDuration"] - m0["RecalcStyleDuration"], 2),
        "heap_mb": round(m1["JSHeapUsedSize"] / 1048576, 1),
        "longtasks": json.loads(lt),
        "frames": q1["total"] - q0["total"], "perdidos": q1["dropped"] - q0["dropped"],
        "t_ini_rel": round(start_wall - T0, 2), "t_fin_rel": round(time.time() - T0, 2),
    }
    phases.append(rec)
    json.dump(prof, open(os.path.join(out, f"js_{len(phases):02d}_{name}.cpuprofile"), "w"))
    json.dump(phases, open(os.path.join(out, "fases.json"), "w"), indent=1, ensure_ascii=False)
    print(json.dumps(rec, ensure_ascii=False), flush=True)


def pause():
    c.ev("(()=>{const v=document.querySelector('video'); if(!v.paused) __click('❚❚')})()")


def play():
    c.ev("(()=>{const v=document.querySelector('video'); if(v.paused) __click('▶')})()")


T0 = time.time()
ONLY = len(sys.argv) > 2 and sys.argv[2] == "export"
c.ev("__sel(0,'3. Vídeo y dibujos')")
pause()
time.sleep(1)

ONLY = len(sys.argv) > 2 and sys.argv[2] == "export"
if not ONLY:
    phase("reposo", lambda: None, secs=6)

    c.ev("__sel(1,'1x')")
    phase("reproduccion_1x_sin_dibujos", lambda: (c.ev("__seek(120)"), play()), secs=25)
    pause()

    phase("reproduccion_1x_con_dibujos", lambda: (c.ev("__seek(2436)"), play()), secs=30)
    pause()

    c.ev("__sel(1,'4x')")
    phase("reproduccion_4x_con_dibujos", lambda: (c.ev("__seek(2436)"), play()), secs=15)
    pause()
    c.ev("__sel(1,'1x')")

# --- exportación ---
def start_export():
    pause()
    c.ev("__sel(0,'7. Exportación')")
    time.sleep(2)
    BASE["n"] = count_listo()
    r = c.ev(r"""(()=>{const ul=document.querySelector('ul.timelines'); const out=[];
      for(const li of ul.querySelectorAll('li')){const i=li.querySelector('input'); if(!i) continue;
        const want=li.innerText.trim().startsWith('Recording 6'); if(i.checked!==want) i.click(); out.push(i.checked)}
      return JSON.stringify(out)})()""")
    print("secuencia:", r, flush=True)
    time.sleep(1)
    print("exportar:", c.ev("__click('Exportar')"), flush=True)


BASE = {"n": 0}


def count_listo():
    return c.ev("(document.body.innerText.match(/Listo/g)||[]).length")


def export_done():
    return count_listo() > BASE["n"]


if not (len(sys.argv) > 2 and sys.argv[2] == "play"):
    phase("exportacion_recording6", start_export, until=lambda: export_done(), timeout=420)
print(c.ev("(()=>{const q=document.body.innerText;const i=q.indexOf('Cola\\n');return q.slice(i,i+400)})()"))
print("FIN", flush=True)
