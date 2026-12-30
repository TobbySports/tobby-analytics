"""Comparación emparejada de dos CSV de medir_desfase.py."""
import sys
import numpy as np


def compare(before, after):
    a,b = [np.loadtxt(path, delimiter=',', skiprows=1, ndmin=2) for path in (before, after)]
    times,i,j = np.intersect1d(a[:,0], b[:,0], return_indices=True)
    if not len(times):
        raise ValueError('Sin instantes comunes')
    print('Instantes antes, después y comunes',len(a),len(b),len(times))
    a,b = a[i],b[j]
    for label,mask in [('todos',np.ones(len(times),bool)),('movimiento original',a[:,1]>=2)]:
        metrics = [(-1,'círculo'),(-2,'central'),(8,'marcas generales')]
        if min(a.shape[1],b.shape[1])==18:
            metrics.append((-3,'peor arco'))
        for k,name in metrics:
            valid = mask & np.isfinite(a[:,k]) & np.isfinite(b[:,k])
            if not valid.any():
                continue
            x,y = abs(a[valid,k]),abs(b[valid,k])
            print(label,name,len(x),'mejor/igual/peor',sum(x>y),sum(x==y),sum(x<y))
            for data in [x,y]:
                print('  media, p50, p95, máximo', np.round([data.mean(),*np.percentile(data,[50,95,100])],3))
    # Variación del error respecto a la pintura, no del movimiento de cámara.
    if len(times)>1:
        nearby = np.diff(times) <= 1.1*np.median(np.diff(times))
        dx,dy = [abs(np.diff(data[:,-2])) for data in (a,b)]
        valid = nearby & np.isfinite(dx) & np.isfinite(dy)
        if valid.any():
            for delta in [dx[valid],dy[valid]]:
                print('Cambio de error central, media, p95, máximo',np.round([delta.mean(),*np.percentile(delta,[95,100])],3))


if __name__ == '__main__':
    compare(*sys.argv[1:])
