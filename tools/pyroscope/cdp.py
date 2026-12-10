import json,sys,urllib.request,websocket
sys.stdout.reconfigure(encoding="utf-8")
def target():
    for t in json.load(urllib.request.urlopen('http://127.0.0.1:9222/json')):
        if t['type']=='page': return t['webSocketDebuggerUrl']
class C:
    def __init__(s):
        s.ws=websocket.create_connection(target(),max_size=None,timeout=120); s.i=0
    def call(s,m,**p):
        s.i+=1; s.ws.send(json.dumps({'id':s.i,'method':m,'params':p}))
        while True:
            r=json.loads(s.ws.recv())
            if r.get('id')==s.i: return r
    def ev(s,js):
        r=s.call('Runtime.evaluate',expression=js,returnByValue=True,awaitPromise=True)
        x=r.get('result',{}); return x.get('result',{}).get('value', x)
if __name__=='__main__':
    c=C(); print(c.ev(sys.argv[1]))
