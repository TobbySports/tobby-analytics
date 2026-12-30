"""Muestreo visual y geométrico de calibraciones de Tobby. Una muestra cada medio segundo."""
import argparse
import csv
import json
from pathlib import Path

import cv2
import numpy as np
import regla


def run(file, out):
    cfg = json.loads(file.read_text(encoding='utf8'))
    cfg['frames'] = [f for f in cfg['frames'] if f['state'] in ('confirmed', 'propagated')]
    cal = regla.Calibracion(cfg)
    if not cfg.get('sourceRate'):
        raise ValueError('Se requiere la frecuencia original de una calibración v4')
    # No recortar el examen al último acierto del detector.
    total = round(cal.cps*(cfg['endMs']-cfg['startMs'])/1000)
    indices = []
    while (index := round(len(indices)*cal.cps/2)) < total:
        indices.append(index)
    stream = regla.leer_video(cfg, cal, total, indices)
    marks = regla.marcas(cal.largo,cal.ancho)
    unit = max(1,cal.h/720)
    tiles, rows = [], []
    goal = 0
    decoded = 0
    for k,img in stream:
        decoded += 1
        if k != round(goal*cal.cps/2):
            continue
        if goal%2 == 0:
            tile = cv2.resize(img,(192,108),interpolation=cv2.INTER_AREA)
            cv2.rectangle(tile,(0,0),(30,16),(0,0,0),-1)
            cv2.putText(tile,str(goal//2),(2,13),cv2.FONT_HERSHEY_SIMPLEX,.46,(255,255,255),1,cv2.LINE_AA)
            tiles.append(tile)
        goal += 1
        pos = cal.en(k)
        parts = regla.medir(img,cal,*pos,marks,unit,4.) if pos else []
        for name,idx,v,n in parts or [('',-1,np.nan,0)]:
            rows.append((k,round(k/cal.cps,3),int(pos is not None),name,idx,v/unit,n))
    if decoded != len(indices):
        raise ValueError(f'{file}: lectura incompleta, {decoded} de {len(indices)} imágenes')
    while len(tiles)%6:
        tiles.append(np.zeros_like(tiles[0]))
    grid = np.vstack([np.hstack(tiles[i:i+6]) for i in range(0,len(tiles),6)])
    if not cv2.imwrite(str(out/(file.stem+'.jpg')),grid):
        raise OSError(out)
    with (out/(file.stem+'.csv')).open('x',newline='',encoding='utf8') as f:
        writer = csv.writer(f)
        writer.writerow(['frame','seconds','calibrated','mark','segment','error720','points'])
        writer.writerows(rows)
    print(file.stem,goal,flush=True)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('out',type=Path)
    p.add_argument('files',nargs='+',type=Path)
    args = p.parse_args()
    args.out.mkdir(parents=True,exist_ok=True)
    cv2.setNumThreads(2)
    for file in args.files:
        run(file,args.out)
