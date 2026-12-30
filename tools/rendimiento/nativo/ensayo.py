"""Prueba acotada a Recording 9 y su preset Enlace + Anillo. No modifica el proyecto.

Formato anterior del compositor (24 valores por cuadro): no sirve con el ejecutable actual. Ver README.md.
"""
import argparse
import json
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from proyecto import secuencia


def poses(root, sec, n):
    with sqlite3.connect((root/'databases/documents.sqlite3').as_uri()+'?mode=ro', uri=True) as db:
        items = [json.loads(row[0]) for row in db.execute("select data from documents where db_type='annotation'")]
        timeline = next(t for row in db.execute("select data from documents where db_type='timeline'")
                        if (t := json.loads(row[0]))['_id'] == sec['id'])
    active = [a for a in items if a['timelineId'] == sec['id'] and a['startTime'] <= sec['fin'] and a['endTime'] >= sec['inicio']]
    if sorted(a['innerType'] for a in active) != ['group','group','line','ring']:
        raise ValueError('Solo se admite un enlace con anillos')
    ids, = [a['options']['trackIds']['values'] for a in active if a['options']['trackIds']['values']]
    if len(ids) != 3 or len(timeline['medias']) != 1:
        raise ValueError('Se esperan tres jugadores y una fuente')
    prefix = timeline['medias'][0]['id'].replace('|','-')
    def load(kind):
        return json.loads((root/'tracking'/f'{prefix}.{kind}.json').read_text(encoding='utf8'))
    tracking, field = load('jugadores'), load('cancha')
    tracks = tracking['tracks']
    frames = field['frames']
    times = sec['inicio'] + np.arange(n)*20
    data = np.zeros((n,24), dtype='<f4')
    ring = next(a for a in active if a['innerType']=='ring')
    opt = ring['options']
    r,g,b,alpha = map(float,re.findall(r'[0-9.]+',opt['color']['color']))
    y = .2126*r+.7152*g+.0722*b
    data[:,12:16] = [(16+219*y/255)/255,(128+224*(b-y)/(255*1.8556))/255,
                     (128+224*(r-y)/(255*1.5748))/255,alpha]
    # Aproximación local de la elipse en el plano del campo.
    line = next(a for a in active if a['innerType']=='line')
    data[:,16:19] = [.55*opt['width']['value'], min(1,line['options']['widthMultiplier']['value']*5.6),opt['glow']['value']]
    data[:,19] = np.clip((times-line['startTime'])/500,0,1)
    data[:,15] *= data[:,19]
    for j, track_id in enumerate(ids):
        samples = next(t['frames'] for t in tracks['tracks'] if str(t['id']) == track_id)
        ts = np.array([tracking['segmentStartMs']+s['frame']*1000/tracks['fps'] for s in samples])
        boxes = [s['bbox'] for s in samples]
        xs = np.interp(times,ts,[(p['x1']+p['x2'])/2 for p in boxes])
        ys = np.interp(times,ts,[p['y2'] for p in boxes])
        valid = (times >= ts[0]) & (times <= ts[-1])
        for i in np.flatnonzero(valid):
            k = round((times[i]-field['startMs'])*field['fps']/1000)
            if not 0 <= k < len(frames) or not frames[k]['field_to_video_homography']:
                continue
            h = np.array(frames[k]['field_to_video_homography']).reshape(3,3)
            x, y = xs[i], ys[i]
            derivative = (h[:2,:2]-np.outer([x,y],h[2,:2]))*np.linalg.solve(h,[x,y,1])[2]
            scale = np.clip((times[i]-ring['startTime'])/400,0,1)
            slope = (derivative[1]@derivative[0])/(derivative[0]@derivative[0])
            data[i,20+j] = slope
            derivative[1] -= slope*derivative[0]
            radii = np.linalg.norm(derivative,axis=1)*opt['radius']['value']*field['fieldLengthM']*scale
            if np.all(radii > 0):
                data[i,4*j:4*j+4] = [x,y,*radii]
    return data


def main():
    p=argparse.ArgumentParser()
    p.add_argument('project',type=Path)
    p.add_argument('output',type=Path)
    p.add_argument('--ffmpeg',default='ffmpeg')
    p.add_argument('--exe',type=Path,required=True)
    p.add_argument('--control',action='store_true',help='Sin marcas para medir el coste de la composición')
    a=p.parse_args()
    if a.output.exists():
        raise FileExistsError(a.output)
    start=time.perf_counter()
    sec=secuencia(a.project,'Recording 9')
    if sec['fps'] != 50 or sec['desfase'] != 0:
        raise ValueError('El banco espera 50 fps sin desfase')
    ms=round(sec['inicio'])
    n=round((sec['fin']-ms)/20)
    with tempfile.TemporaryDirectory() as tmp:
        folder=Path(tmp)
        packet,pose,video=[folder/name for name in ('input.ivf','poses.bin','video.h264')]
        data=poses(a.project.parent,sec,n)
        if a.control:
            data[:,15]=0
        data.tofile(pose)
        ff=[a.ffmpeg,'-nostdin','-v','error','-xerror','-n']
        subprocess.run(ff+['-ss',str(ms/1000),'-copyts','-i',sec['video'],'-an','-c:v','copy',
                           '-to',str((ms+20*n)/1000),'-f','ivf',packet],check=True)
        t=time.perf_counter()
        subprocess.run([a.exe,packet,pose,video,str(ms),str(n)],check=True,timeout=120)
        t2=time.perf_counter()
        subprocess.run(ff+['-framerate','50','-i',video,'-ss',str(ms/1000),'-t',str(n/50),
                           '-i',sec['video'],'-map','0:v','-map','1:a:0','-c:v','copy',
                           '-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
                           '-c:a','aac','-b:a','192k','-t',str(n/50),a.output],check=True)
        print(dict(preparar=t-start,gpu=t2-t,audio=time.perf_counter()-t2,total=time.perf_counter()-start))


if __name__ == '__main__':
    main()
