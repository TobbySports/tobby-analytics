"""Diagnóstico sin modificar el proyecto. Requiere numpy y opencv-python."""
import argparse
import csv
import json
from pathlib import Path
import cv2
import numpy as np


def markings(length, width):
    points = []
    def line(x, y, u, v):
        points.extend(np.linspace([x, y], [u, v], max(2, int(np.hypot(u-x, v-y)*3))))
    for y in (0, width):
        line(0, y, length, y)
    for x in (0, length/2, length):
        line(x, 0, x, width)
    for x, sign in ((0, 1), (length, -1)):
        for depth, half in ((16.5, 20.16), (5.5, 9.16)):
            front = x + sign*depth
            for y in (width/2-half, width/2+half):
                line(x, y, front, y)
            line(front, width/2-half, front, width/2+half)
    for a in np.linspace(0, 2*np.pi, 180):
        points.append([length/2+9.15*np.cos(a), width/2+9.15*np.sin(a)])
    return np.c_[points, np.ones(len(points))]


def distort(xy, cfg):
    """Píxeles ideales a vídeo, con la misma convención radial del reproductor."""
    k = cfg.get('lensCurvature',0)
    if not k:
        return xy
    center = np.array([cfg['videoWidth'],cfg['videoHeight']]) / 2
    delta = xy-center
    target = np.linalg.norm(delta,axis=-1)/center[0]
    if k<0:
        turn = .95*np.sqrt(-1/(3*k))
        target = np.minimum(target,turn*(1+k*turn**2))
    r = target.copy()
    for _ in range(20):
        step = (r*(1+k*r*r)-target)/(1+3*k*r*r)
        r -= step
        if np.max(abs(step))<1e-12:
            break
    return center + delta*np.divide(r,target,out=np.ones_like(r),where=target>1e-12)[...,None]


def center_error(img, matrix, cfg):
    # Buscar una cresta blanca continua sobre la línea de medio campo.
    y = np.linspace(2, cfg['fieldWidthM']-2, 96)
    p = matrix @ np.array([np.full_like(y,cfg['fieldLengthM']/2), y, np.ones_like(y)])
    x,y = distort((p[:2]/p[2]).T,cfg).T
    h,w = img.shape[:2]
    ok = (x>32)&(x<w-33)&(y>=0)&(y<h)&(p[2]>0)
    if ok.sum()<50:
        return np.nan
    dx = np.arange(-32,33)
    strip = img[np.rint(y[ok]).astype(int)[:,None],np.rint(x[ok]).astype(int)[:,None]+dx]
    white = np.minimum(strip[:,:,0],strip[:,:,2]).astype(float)
    ridge = white[:,5:-5] - np.maximum(white[:,:-10],white[:,10:])
    support = (ridge>10).mean(axis=0)
    peak = support.argmax()
    if support[peak]<.38 or peak in (0,len(support)-1):
        return np.nan
    return dx[peak+5]


def circle_error(img, matrix, cfg, fine=False):
    # Distancia a la pintura en normales de la elipse, con el vídeo a tamaño original.
    a = (np.arange(144)+.5)*np.pi/72
    p = matrix @ np.array([cfg['fieldLengthM']/2+9.15*np.cos(a),
                           cfg['fieldWidthM']/2+9.15*np.sin(a), np.ones_like(a)])
    xy = distort((p[:2]/p[2]).T,cfg).T
    tangent = np.roll(xy,-1,axis=1)-np.roll(xy,1,axis=1)
    normal = np.array([-tangent[1],tangent[0]]) / np.maximum(np.linalg.norm(tangent,axis=0),1e-8)
    x,y = (xy[:,:,None]+normal[:,:,None]*np.arange(-17,18)).astype(np.float32)
    strip = cv2.remap(img,x,y,cv2.INTER_LINEAR).astype(float)
    white = np.minimum(strip[:,:,0],strip[:,:,2])
    ridge = white[:,5:-5]-np.maximum(white[:,:-10],white[:,10:])
    peak = ridge.argmax(axis=1)
    rows = np.arange(len(a))
    valid = (ridge[rows,peak]>12)&(p[2]>0)
    for i in (0,10):
        b,g,r = strip[rows,peak+i].T
        valid &= (g>r)&(g>b)
    if valid.sum()<48:
        return np.nan,np.nan
    errors = abs(peak-12)
    if fine:
        # Centroide local de la cresta blanca, independiente del ajuste de bordes en Rust.
        d = np.arange(-3,4)
        profile = white[rows[:,None],peak[:,None]+5+d]
        signal = np.maximum(profile-np.maximum(profile[:,0],profile[:,-1])[:,None],0)
        total = signal.sum(axis=1)
        valid &= total>10
        if valid.sum()<48:
            return np.nan,np.nan
        errors = abs(peak-12+(signal@d)/np.maximum(total,1))
    # Evitar que un arco bien alineado oculte otro desplazado.
    sectors = [np.median(errors[s][valid[s]]) for s in np.array_split(rows,8) if valid[s].sum()>=9]
    return np.median(errors[valid]),max(sectors,default=np.nan)


def measure(file, output, delay=0, fine=False):
    cfg = json.loads(file.read_text(encoding='utf8'))
    cap = cv2.VideoCapture(cfg['videoPath'])
    fps = cap.get(cv2.CAP_PROP_FPS)
    if not cap.isOpened() or fps <= 0:
        raise ValueError('No se pudo abrir el vídeo')
    pitch = markings(cfg['fieldLengthM'], cfg['fieldWidthM'])
    frames = cfg['frames']
    times = np.array([f['timestamp_ms'] for f in frames])
    def matrix(f):
        h = f['field_to_video_homography']
        if not h:
            return None
        m = np.array(h).reshape(3, 3)
        return m / (m[2] @ [cfg['fieldLengthM']/2, cfg['fieldWidthM']/2, 1])
    matrices = list(map(matrix, frames))
    offsets = np.arange(-6, 7)
    cap.set(cv2.CAP_PROP_POS_MSEC, float(times[0]))
    rows = []
    for _ in range(int((times[-1]-times[0])*fps/1000)+2):
        ok, img = cap.read()
        if not ok:
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC)
        if t > times[-1]:
            break
        if img.shape[:2] != (cfg['videoHeight'], cfg['videoWidth']):
            raise ValueError('Resolución incompatible')
        # Muestrear también los cuadros entre mediciones. Comparar los mismos instantes.
        if _ % 3:
            continue
        ts = t + (offsets-delay) * 1000/fps
        idx = np.searchsorted(times, ts, side='right')-1
        if idx.min()<0 or idx.max()+1>=len(times):
            continue
        if len({f['scene_id'] for f in frames[idx.min():idx.max()+2]}) != 1:
            continue
        if any(m is None for m in matrices[idx.min():idx.max()+2]) or np.any(times[idx+1]-times[idx]>1100/cfg['fps']):
            continue
        h = np.stack([matrices[i]+(matrices[i+1]-matrices[i])*((s-times[i])/(times[i+1]-times[i])) for i,s in zip(idx,ts)])
        p = pitch @ h.transpose(0,2,1)
        xy = distort(p[:,:,:2]/p[:,:,2:],cfg)
        x,y = np.rint(xy).astype(int).transpose(2,0,1)
        valid = ((x>=0)&(y>=0)&(x<img.shape[1])&(y<img.shape[0])&(p[:,:,2]>0)).all(axis=0)
        if valid.sum()<100:
            continue
        # Líneas claras, finas, poco saturadas. El público y jugadores pueden contaminar la medida.
        small = cv2.resize(img, None, fx=.5, fy=.5, interpolation=cv2.INTER_AREA)
        blue,green,red = cv2.split(small)
        white = cv2.min(blue,red)
        ridge = cv2.morphologyEx(white, cv2.MORPH_TOPHAT, np.ones((7,7),np.uint8))
        mask = (ridge>13)&(white.astype(float)>green*.68)
        dist = cv2.distanceTransform((~mask).astype('uint8'), cv2.DIST_L2, 3)*2
        errors = np.minimum(dist[y[:,valid]//2,x[:,valid]//2],16).mean(axis=1)
        speed = np.median(np.linalg.norm(xy[7,valid]-xy[5,valid],axis=1))/2
        circle,worst = circle_error(img,h[6],cfg,fine)
        rows.append([round(t), round(speed,3), *errors.round(3), worst, center_error(img,h[6],cfg),circle])
    cap.release()
    if not rows:
        raise ValueError('Sin cuadros comparables')
    with output.open('x',newline='') as out:
        writer = csv.writer(out)
        writer.writerow(['ms','px_per_frame',*[f'error_px_{k:+}' for k in offsets], 'circle_worst_sector_px','midfield_dx_px','circle_median_px'])
        writer.writerows(rows)
    data = np.array(rows)
    for name, group in [('todos',data),('movimiento',data[data[:,1]>=2]),('lento',data[data[:,1]<2])]:
        if len(group):
            score = group[:,2:15].mean(axis=0)
            dx = group[np.isfinite(group[:,-2]),-2]
            circle = group[np.isfinite(group[:,-1]),-1]
            if len(circle):
                print(name,'circulo n, media, p95',len(circle),circle.mean(),np.percentile(circle,95))
            if len(dx):
                print(name,'centro n, mediana absoluta, p95, máximo px',len(dx),np.percentile(abs(dx),[50,95,100]))
            print(name,len(group),'desfase candidato (cuadros)', offsets[score.argmin()], 'errores -6..6 px',score.round(2))
    print('Peores tiempos (ms)',data[np.argsort(data[:,8])[-8:],0])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('calibracion',type=Path)
    parser.add_argument('csv',type=Path)
    parser.add_argument('--delay',type=int,default=0,help='Retraso simulado en cuadros para validar la medición')
    parser.add_argument('--fino',action='store_true',help='Medir círculo y sectores con centroide subpíxel')
    args = parser.parse_args()
    measure(args.calibracion,args.csv,args.delay,args.fino)
