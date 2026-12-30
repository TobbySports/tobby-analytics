"""Comprueba la disponibilidad de proyección por fotograma en los intervalos revisados."""
import argparse
import json
from pathlib import Path
from itertools import groupby
import regla


def coverage(file, ranges):
    data = json.loads(file.read_text(encoding='utf8'))
    if data['version'] != 4 or not data.get('sourceRate'):
        raise ValueError(f'Falta el reloj de vídeo de la versión 4 en {file}')
    data['frames'] = [f for f in data['frames'] if f['state'] in ('confirmed', 'propagated')]
    cal = regla.Calibracion(data)
    total = round((data['endMs']-data['startMs'])*cal.cps/1000)
    n = 0
    gaps = []
    for k in range(total):
        t = k/cal.cps
        if any(a <= t < b for a, b in ranges):
            n += 1
            if cal.en(k) is None:
                gaps.append(k)
    holes = []
    for _, part in groupby(enumerate(gaps), lambda pair: pair[1]-pair[0]):
        group = [v for _, v in part]
        holes.append([round(group[0]/cal.cps,3),round((group[-1]+1)/cal.cps,3)])
    return {'frames':n, 'projected':n-len(gaps), 'gaps_s':holes}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('intervals',type=Path)
    parser.add_argument('files',nargs='+',type=Path)
    args = parser.parse_args()
    clips = json.loads(args.intervals.read_text(encoding='utf8'))
    for file in args.files:
        print(file.stem, json.dumps(coverage(file,clips[file.stem])))
