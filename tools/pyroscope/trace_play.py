import sys,time,json,collections; sys.path.insert(0,'.')
from cdp import C
c=C()
c.ev("__sel(0,'3. Vídeo y dibujos')") if False else None
c.ev("""(()=>{const s=document.querySelectorAll('select')[0]; const o=[...s.options].find(o=>o.text.trim().startsWith('3.')); s.value=o.value; s.dispatchEvent(new Event('change',{bubbles:true}))})()""")
time.sleep(1.5)
c.ev("(()=>{const v=document.querySelector('video'); v.currentTime=2436})()"); time.sleep(1)
c.ws.settimeout(60)
c.call("Tracing.start",categories="devtools.timeline,disabled-by-default-devtools.timeline,v8.execute,cc,viz,gpu",transferMode="ReportEvents")
c.ev("(()=>{[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='▶')?.click()})()")
time.sleep(12)
c.ev("(()=>{[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='❚❚')?.click()})()")
events=[]
c.i+=1; c.ws.send(json.dumps({'id':c.i,'method':'Tracing.end'})); myid=c.i
while True:
    r=json.loads(c.ws.recv())
    if r.get('method')=='Tracing.dataCollected': events+=r['params']['value']
    elif r.get('method')=='Tracing.tracingComplete': break
print(len(events),'eventos')
json.dump(events,open('run4/trace_play.json','w'))
