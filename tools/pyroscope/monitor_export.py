import sys,time,json; sys.path.insert(0,'.')
from cdp import C
c=C(); c.call("Profiler.enable"); c.call("Profiler.setSamplingInterval",interval=500); c.call("Performance.enable")
def m():
    return {x['name']:x['value'] for x in c.call("Performance.getMetrics")["result"]["metrics"]}
m0=m(); c.call("Profiler.start"); t0=time.time(); last=''
js=r"""(()=>{const t=document.body.innerText; const i=t.indexOf('Cola\n'); return t.slice(i+5,i+80).split('\n').slice(0,2).join(' | ')})()"""
while time.time()-t0<420:
    s=c.ev(js)
    if s!=last: print(round(time.time()-t0,1),s,flush=True); last=s
    if s.startswith('Recording 6 | Listo') or 'Listo' in s.split('|')[1:2][0] if '|' in s else False: break
    time.sleep(1)
prof=c.call("Profiler.stop")["result"]["profile"]; m1=m()
json.dump(prof,open('run2/js_export.cpuprofile','w'))
print(json.dumps({k:round(m1[k]-m0[k],2) for k in ['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration']}), 'segundos', round(time.time()-t0,1))
