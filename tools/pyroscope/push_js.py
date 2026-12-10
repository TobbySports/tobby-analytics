import json,glob,os,sys,time,urllib.request,urllib.parse,collections
def folded(path):
    p=json.load(open(path)); nodes={n['id']:n for n in p['nodes']}; parent={}
    for n in p['nodes']:
        for ch in n.get('children',[]): parent[ch]=n['id']
    agg=collections.Counter()
    for sid,d in zip(p['samples'],p['timeDeltas']):
        fr=[]; cur=sid
        while cur is not None:
            cf=nodes[cur]['callFrame']; fr.append((cf['functionName'] or '(anon)')+' '+cf['url'].split('/')[-1][:30]); cur=parent.get(cur)
        fr.reverse()
        if fr[-1].startswith('(idle)'): continue
        agg[';'.join(x.replace(';',':') for x in fr)]+=max(d,1)
    return agg
F=int(time.time())
jobs=[(f,os.path.basename(f).split('_',2)[-1].replace('.cpuprofile','')) for f in sorted(glob.glob('run4/js_0[2-4]*.cpuprofile'))+['run3/js_01_exportacion_recording6.cpuprofile']]
for f,fase in jobs:
    body=''.join(f'{k} {v}\n' for k,v in folded(f).items()).encode()
    name=urllib.parse.quote(f'tobby.ui.cpu{{fase={fase}}}')
    url=f'http://localhost:4040/ingest?name={name}&format=folded&from={F-60}&until={F}&sampleRate=1000000'
    for i in range(0,len(body),1_500_000):
        chunk=body[i:body.rfind(b'\n',0,i+1_500_000)+1 if i+1_500_000<len(body) else len(body)]
        break
    # enviar en trozos por líneas
    lines=body.split(b'\n'); buf=[];size=0;codes=[]
    def flush():
        global buf,size
        if not buf: return
        for t in range(4):
            r=urllib.request.Request(url,data=b'\n'.join(buf)+b'\n',method='POST')
            try: code=urllib.request.urlopen(r).status
            except urllib.error.HTTPError as e: code=e.code
            if code==200: break
            time.sleep(3)
        codes.append(code); buf=[];size=0; time.sleep(1.5)
    for l in lines:
        if not l: continue
        buf.append(l); size+=len(l)
        if size>1_200_000: flush()
    flush(); print(fase,codes)
