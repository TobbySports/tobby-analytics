"""Ensayo local sobre una copia. Tobby de desarrollo, 720p, una fuente sin pausas."""
import argparse
import base64
import json
import subprocess
import tempfile
import time
from pathlib import Path

import banco
import exportacion
from tobby import Tobby

START = """
const x = b.exportador(), wt = b.lienzo()._bridge.workspaceTimeline;
if (!x.encodeCanvasClip || wt.timeline._id !== d.id) throw Error('Revisar versión o selección');
const c = window.__canvasTrial = {queue: [], abort: new AbortController()};
const start = performance.now();
x.encodeCanvasClip(wt, bytes => {
  if(c.queue.length >= 120) throw Error('Cola saturada');
  c.queue.push(bytes);
}, c.abort.signal).then(n => {c.n=n; c.ms=performance.now()-start}, e=>c.error=String(e.stack||e));
return true;
"""

DRAIN = """
const c = window.__canvasTrial;
if(!c.queue.length && !c.error && !c.n) await b.espera(50);
const parts = [];
for (const chunk of c.queue.splice(0,24)) {
  for(let i=0;i<chunk.length;i+=16384) parts.push(String.fromCharCode(...chunk.subarray(i,i+16384)));
}
return {data:btoa(parts.join('')), error:c.error, n:c.queue.length ? 0 : c.n, ms:c.ms};
"""


def main():
    p = argparse.ArgumentParser()
    p.add_argument('proyecto')
    p.add_argument('secuencia')
    p.add_argument('destino', type=Path)
    p.add_argument('--ffmpeg', default='ffmpeg')
    args = p.parse_args()
    if args.destino.exists():
        raise FileExistsError(args.destino)
    args.solo = 'exportacion'
    t = Tobby()
    with tempfile.TemporaryDirectory() as work:
        stream = Path(work) / 'canvas.h264'
        try:
            _, sec, _ = banco.abrir_copia(t, args)
            exportacion.preparar(t)
            fps = sec['fps']
            n = round((sec['fin'] - sec['inicio']) * fps / 1000)
            inicio = (sec['inicio'] + sec['desfase']) / 1000
            start = time.monotonic()
            t.funcion(START, id=sec['id'])
            with stream.open('wb') as f:
                while True:
                    r = t.funcion(DRAIN)
                    if r.get('error'):
                        raise RuntimeError(r['error'])
                    f.write(base64.b64decode(r['data']))
                    if r.get('n'):
                        break
                    if time.monotonic() - start > 240:
                        raise TimeoutError('Render incompleto')
            if r['n'] != n or t.errores():
                raise RuntimeError((n, r, t.errores()))
            print('Cuadros', n, 'render y codificación', r['ms']/1000, flush=True)
            subprocess.run([args.ffmpeg, '-hide_banner', '-v', 'error', '-xerror', '-n',
                '-framerate', str(fps), '-i', str(stream), '-ss', str(inicio), '-t', str(n/fps),
                '-i', sec['video'], '-map', '0:v', '-map', '1:a:0?', '-c:v', 'copy',
                '-c:a', 'aac', '-b:a', '192k', '-t', str(n/fps), str(args.destino)], check=True)
            print('Total', time.monotonic()-start)
            print(subprocess.check_output([str(Path(args.ffmpeg).with_name('ffprobe.exe')), '-v','error',
                '-show_entries','stream=codec_name,start_time,duration,nb_frames,color_space,bit_rate',
                '-of','compact',str(args.destino)],text=True))
        finally:
            t.js('window.__canvasTrial?.abort.abort(); delete window.__canvasTrial')
            banco.limpiar(t)
            t.llamar('Emulation.clearDeviceMetricsOverride')


if __name__ == '__main__':
    main()
