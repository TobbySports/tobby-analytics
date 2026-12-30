"""Resume las muestras de auditar_planos.py. Los intervalos válidos se expresan en segundos del clip."""
import argparse
import csv
from pathlib import Path
import json
import math
import numpy as np


def summary(path, intervals):
    frames = {}
    with path.open(encoding='utf8') as f:
        for row in csv.DictReader(f):
            t = float(row['seconds'])
            if not any(a <= t < b for a, b in intervals):
                continue
            active, marks = frames.setdefault(t, (int(row['calibrated']), []))
            if row['mark']:
                marks.append((row['mark'], abs(float(row['error720']))))
    gaps = [t for t,(ok,_) in frames.items() if not ok]
    visible = [(t,m,x) for t,(_,marks) in frames.items() for m,x in marks]
    measured = [(t,m,x) for t,m,x in visible if math.isfinite(x)]
    covered = {t for t,m,x in measured}
    errors = [x for t,m,x in measured]
    worst = max(measured,key=lambda p:p[2],default=(None,None,None))
    return dict(clip=path.stem, samples=len(frames), projected=len(frames)-len(gaps),
                verified=len(covered), measured=len(measured), visible=len(visible),
                mean=round(float(np.mean(errors)),3) if errors else None,
                p95=round(float(np.percentile(errors,95)),3) if errors else None,
                peak=round(worst[2],3) if errors else None, mark=worst[1], sec=worst[0],
                missing=gaps)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('folder',type=Path)
    p.add_argument('intervals',type=Path,help='JSON con nombre de CSV sin extensión y pares [inicio, fin)')
    args = p.parse_args()
    clips = json.loads(args.intervals.read_text(encoding='utf8'))
    result = [summary(args.folder/(key+'.csv'), ranges) for key,ranges in clips.items()]
    print(json.dumps(result,ensure_ascii=False,indent=2))
