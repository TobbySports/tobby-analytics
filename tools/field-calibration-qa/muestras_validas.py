"""Genera hojas de revisión con las tomas incluidas en el informe."""
import argparse
import json
from pathlib import Path
import cv2
import numpy as np
import regla


def sheet(file, intervals, out):
    cfg = json.loads(file.read_text(encoding='utf8'))
    cal = regla.Calibracion(cfg)
    total = round((cfg['endMs']-cfg['startMs'])*cal.cps/1000)
    indices = [k for k in range(total) if k == round(round(k/cal.cps)*cal.cps)
               and any(a <= k/cal.cps < b for a,b in intervals)]
    tiles = []
    for k,img in regla.leer_video(cfg,cal,total,indices):
        tile = cv2.resize(img,(224,126),interpolation=cv2.INTER_AREA)
        cv2.rectangle(tile,(0,0),(30,17),(0,0,0),-1)
        cv2.putText(tile,str(round(k/cal.cps)),(3,13),cv2.FONT_HERSHEY_SIMPLEX,.46,(255,255,255),1,cv2.LINE_AA)
        tiles.append(tile)
    if not tiles or len(tiles)!=len(indices):
        raise RuntimeError(file)
    while len(tiles)%5:
        tiles.append(np.zeros_like(tiles[0]))
    grid = np.vstack([np.hstack(tiles[i:i+5]) for i in range(0,len(tiles),5)])
    if not cv2.imwrite(str(out/(file.stem+'.jpg')),grid):
        raise OSError(out)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('out',type=Path)
    p.add_argument('intervals',type=Path)
    p.add_argument('files',nargs='+',type=Path)
    args = p.parse_args()
    args.out.mkdir(parents=True,exist_ok=True)
    clips = json.loads(args.intervals.read_text(encoding='utf8'))
    for file in args.files:
        sheet(file, clips[file.stem], args.out)
