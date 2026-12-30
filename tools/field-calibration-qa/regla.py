"""Mide en décimas de píxel cuánto se separa la cancha que dibuja Tobby de la pintura del video.

Es independiente del motor y de `medir_desfase.py`. Para cada imagen original del video calcula
dónde dibujaría Tobby cada línea (con el mismo reloj por imágenes) y busca el centro de la pintura
en perfiles perpendiculares: los dos bordes a media altura y el punto medio entre ellos.

    python regla.py calibracion.json [--cada 3] [--csv salida.csv] [--borde] [--alcance 4]
    python regla.py --prueba            comprueba la propia regla con pintura dibujada

Se compara contra el centro de la línea según el reglamento: las áreas, bandas y círculos se miden
por fuera, así que su centro está 5,5 cm más adentro. Con `--borde` se compara contra la medida
nominal. Cada línea se parte en tramos y cada tramo aporta su mediana con signo.

La pintura se busca hasta `--alcance` px a cada lado (en 720p). Si una calibración está peor que
eso, sus tramos salen como «sin pintura»: hay que mirar las dos cifras juntas.
"""
import argparse
import csv
import json
import subprocess
from pathlib import Path

import cv2
import numpy as np

from medir_v4 import aplanar, curvar

LINEA = .055
PASO = .25


def marcas(largo, ancho, borde=False):
    """Cada marca: nombre, si es curva, puntos del eje de la pintura y su normal en la cancha (m)."""
    g, m = 0. if borde else LINEA, ancho/2
    out = []

    def recta(nombre, a, b):
        a, b = np.array(a, float), np.array(b, float)
        n = max(8, int(np.linalg.norm(b-a)/.4))
        t = (np.arange(n)+.5)/n
        d = (b-a)/np.linalg.norm(b-a)
        out.append((nombre, False, a+t[:, None]*(b-a), np.tile([-d[1], d[0]], (n, 1))))

    def arco(nombre, c, desde, hasta):
        r = 9.15-g
        t = np.linspace(desde, hasta, int(abs(hasta-desde)*r/.3))
        u = np.c_[np.cos(t), np.sin(t)]
        out.append((nombre, True, np.array(c)+r*u, u))

    recta('medio', [largo/2, 0], [largo/2, ancho])
    recta('banda lejana', [0, g], [largo, g])
    recta('banda cercana', [0, ancho-g], [largo, ancho-g])
    for lado, x in (('izq', lambda d: d), ('der', lambda d: largo-d)):
        recta(f'meta {lado}', [x(g), 0], [x(g), ancho])
        for nombre, d, w in (('area', 16.5, 40.32), ('chica', 5.5, 18.32)):
            recta(f'{nombre} {lado} frente', [x(d-g), m-w/2], [x(d-g), m+w/2])
            recta(f'{nombre} {lado} lejos', [x(0), m-w/2+g], [x(d), m-w/2+g])
            recta(f'{nombre} {lado} cerca', [x(0), m+w/2-g], [x(d), m+w/2-g])
    arco('circulo', [largo/2, m], 0, 2*np.pi)
    a = np.arccos(5.5/9.15)
    arco('luna izq', [11, m], -a, a)
    arco('luna der', [largo-11, m], np.pi-a, np.pi+a)
    return out


class Calibracion:
    """Dónde dibuja Tobby la cancha en cada imagen original del video."""

    def __init__(self, cfg):
        self.cfg, self.w, self.h = cfg, cfg['videoWidth'], cfg['videoHeight']
        self.largo, self.ancho = cfg.get('fieldLengthM', 105.), cfg.get('fieldWidthM', 68.)
        self.inicio = cfg['startMs']
        r = cfg.get('sourceRate')
        self.cps = r[0]/r[1] if r else cfg['fps']
        self.paso = round(self.cps/cfg['fps'])
        self.imagenes = cfg.get('images', '')
        self.planos = cfg.get('shots') or []
        self.H, self.escena = {}, {}
        for f in cfg['frames']:
            if not f.get('field_to_video_homography'):
                continue
            i, H = f['frame_index'], np.array(f['field_to_video_homography']).reshape(3, 3)
            self.H[i] = H/(H[2]@[self.largo/2, self.ancho/2, 1])
            self.escena[i] = f['scene_id']

    def plano(self, i):
        k = self.cfg.get('lensCurvature') or 0.
        suelto = {'center': [0, 0, -1.], 'crown': [0, 0], 'curvature': [k, 0.]}
        return next((p for p in self.planos if p['firstFrame'] <= i <= p['lastFrame']), suelto)

    def _nueva(self, k):
        return self.imagenes[k:k+1] != '1'

    def _cuenta(self, a, b):
        return sum(self._nueva(k) for k in range(a+1, b+1))

    def _juntos(self, a, b):
        return a in self.H and b in self.H and self.escena[a] == self.escena[b]

    def en(self, k):
        """(matriz, plano) para la imagen `k` del video, como `field-calibration-player.ts`."""
        i = k//self.paso
        a = i*self.paso
        corte = next((c for c in range(a+1, a+self.paso) if self.imagenes[c:c+1] == '2'), None)
        mezcla = lambda p, q, t: self.H[p]*(1-t)+self.H[q]*t
        if corte is not None and k >= corte:
            i += 1
            if i not in self.H:
                return None
            if not self._juntos(i, i+1):
                return self.H[i], self.plano(i)
            n = self._cuenta(i*self.paso, (i+1)*self.paso)
            return mezcla(i, i+1, -self._cuenta(k, i*self.paso)/n if n else 0), self.plano(i)
        if i not in self.H:
            return None
        if k == a:
            return self.H[i], self.plano(i)
        if self._juntos(i, i+1) and corte is None:
            n = self._cuenta(a, a+self.paso)
            return mezcla(i, i+1, self._cuenta(a, k)/n if n else 0), self.plano(i)
        if self._juntos(i-1, i):
            n = self._cuenta(a-self.paso, a)
            return mezcla(i-1, i, self._cuenta(a-self.paso, k)/n if n else 0), self.plano(i)
        return self.H[i], self.plano(i)

    def ver(self, xy, H, plano):
        p = np.c_[aplanar(xy, plano, self.largo, self.ancho), np.ones(len(xy))]@H.T
        delante = p[:, 2] > 1e-6
        p = np.where(delante[:, None], p, 1)
        return curvar(p[:, :2]/p[:, 2:], plano, self.w, self.h), delante


def bordes(perfil, medio, alcance):
    """Centro y ancho (px) de la raya de cada perfil, entre los dos bordes a media altura."""
    n, largo = perfil.shape
    centro = largo//2
    suave = cv2.blur(perfil, (3, 1))
    lado = int(round(alcance/PASO))
    pico = centro-lado+np.argmax(suave[:, centro-lado:centro+lado+1], 1)
    fila = np.arange(n)
    alto = suave[fila, pico]
    extremos, bases = [], []
    for s in (-1, 1):
        # El césped de ese lado: lo más oscuro entre el borde esperado y un poco más allá.
        cerca, lejos = np.ceil((medio+.8)/PASO).astype(int), np.ceil((medio+3.2)/PASO).astype(int)
        j = np.arange(int(lejos.max())+1)
        columnas = np.clip(pico[:, None]+s*j, 0, largo-1)
        v = perfil[fila[:, None], columnas]
        fuera = (j >= cerca[:, None]) & (j <= lejos[:, None])
        base = np.where(fuera, v, np.inf).min(1)
        mitad = (alto+base)/2
        bajo = v < mitad[:, None]
        q = np.argmax(bajo, 1)
        ok = bajo.any(1) & (q > 0)
        q = np.maximum(q, 1)
        a, b = v[fila, q-1], v[fila, q]
        cruce = q-1+(a-mitad)/np.maximum(a-b, 1e-6)
        extremos.append(np.where(ok, pico+s*cruce, np.nan))
        bases.append(base)
    izquierda, derecha = extremos
    contraste = alto-np.maximum(*bases)
    return ((izquierda+derecha)/2-centro)*PASO, (derecha-izquierda)*PASO, contraste


def en_tramos(nombre, curva, n):
    """A qué tramo de la marca pertenece cada uno de sus puntos: ocho en el círculo, 7 m en el resto."""
    partes = 8 if nombre == 'circulo' else max(1, round(n*(.3 if curva else .4)/7.2))
    return np.arange(n)*partes//n


def medir(img, cal, H, plano, lista, unidad, alcance=4.):
    """Por cada tramo a la vista: (nombre, tramo, separación con signo en px, muestras).

    La separación es NaN si ahí no se encontró pintura.
    """
    bgr = img.astype(np.float32)
    luz = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    alcance, radio = alcance*unidad, (alcance+7)*unidad
    u = np.arange(-radio, radio+PASO/2, PASO)
    out = []
    for nombre, curva, eje, normal in lista:
        p, ok = cal.ver(eje, H, plano)
        q, ok2 = cal.ver(eje+normal*LINEA, H, plano)
        lado = np.array([normal[:, 1], -normal[:, 0]]).T
        t, ok3 = cal.ver(eje+lado*.2, H, plano)
        tangente = t-p
        largo = np.linalg.norm(tangente, axis=1, keepdims=True)
        tangente = tangente/np.maximum(largo, 1e-6)
        n = np.c_[-tangente[:, 1], tangente[:, 0]]
        hacia = np.sum(n*(q-p), 1)
        n *= np.sign(hacia)[:, None]
        medio = np.abs(hacia)
        dentro = ok & ok2 & ok3 & (p > radio+2).all(1) & (p[:, 0] < cal.w-radio-2) & (p[:, 1] < cal.h-radio-2)
        # Casi de canto o más fina que media línea de píxeles, no hay nada que medir.
        dentro &= medio > .16
        if dentro.sum() < 6:
            continue
        # Cada perfil es el promedio de cinco vecinos a lo largo de la línea.
        s = np.arange(-2, 3)*1.5*unidad
        xy = p[:, None, None]+n[:, None, None]*u[None, None, :, None]+tangente[:, None, None]*s[None, :, None, None]
        mapa = xy.reshape(len(p)*len(s), len(u), 2).astype(np.float32)
        leer = lambda canal: cv2.remap(canal, mapa, None, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE).reshape(len(p), len(s), len(u)).mean(1)
        corte = leer(luz)
        fuera, ancho, contraste = bordes(corte, medio, alcance)
        # Césped a los dos lados: verde por encima de rojo y azul.
        verde = np.ones(len(p), bool)
        for lejos in (-1, 1):
            c = np.clip(np.round((fuera+lejos*(medio+2.5))/PASO+len(u)//2), 0, len(u)-1)
            pos = p+n*((np.nan_to_num(c)-len(u)//2)*PASO)[:, None]
            v = cv2.remap(bgr, pos[None].astype(np.float32), None, cv2.INTER_LINEAR)[0]
            verde &= (v[:, 1] > v[:, 0]*1.05) & (v[:, 1] > v[:, 2]*1.02)
        bien = dentro & verde & (contraste > 14) & np.isfinite(fuera) & (ancho > medio) & (ancho < 2*medio+3.2*unidad)
        tramo = en_tramos(nombre, curva, len(p))
        for i in range(tramo[-1]+1):
            en = tramo == i
            hay = bien[en].sum()
            if hay >= max(6, .5*(dentro & en).sum()):
                out.append((nombre, i, float(np.median(fuera[en & bien])), int(hay)))
            elif (dentro & en).sum() >= 6:
                out.append((nombre, i, float('nan'), int(hay)))
    return out


def leer_video(cfg, cal, total=None, indices=None):
    """Las imágenes originales, con el mismo primer cuadro que midió el motor."""
    inicio = cal.inicio/1000
    entrada = max(0, inicio-.5)
    filtro = f'setpts=PTS-{inicio-entrada+.0008:.6f}/TB'
    if cfg.get('sourceRate'):
        filtro += ',fps={}/{}:start_time=0:round=up'.format(*cfg['sourceRate'])
    else:
        filtro += f",fps={cfg['fps']}:start_time=0:round=up"
    if total is None:
        total = max(cal.H)*cal.paso+1
    if indices is not None:
        if not indices or indices != sorted(set(indices)) or indices[0]<0 or indices[-1]>=total:
            raise ValueError('Índices de vídeo fuera de orden o de rango')
        # Reducir el tráfico de píxeles sin cambiar el reloj del filtro fps.
        filtro += ',select=' + '+'.join(f'eq(n\\,{i})' for i in indices)
    else:
        indices = range(total)
    orden = ['ffmpeg', '-v', 'error', '-nostdin', '-ss', f'{entrada:.4f}', '-i', cfg['videoPath'], '-an', '-sn',
             '-vf', filtro, '-fps_mode','passthrough', '-frames:v', str(len(indices)), '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-']
    p = subprocess.Popen(orden, stdout=subprocess.PIPE, bufsize=cal.w*cal.h*6)
    for k in indices:
        b = p.stdout.read(cal.w*cal.h*3)
        if len(b) < cal.w*cal.h*3:
            break
        yield k, np.frombuffer(b, np.uint8).reshape(cal.h, cal.w, 3)
    p.stdout.close()
    if p.wait():
        raise RuntimeError("FFmpeg no terminó la lectura del vídeo")


def resumen(filas):
    """`filas`: (imagen, marca, tramo, separación, muestras)."""
    a_la_vista = len(filas)
    filas = [f for f in filas if np.isfinite(f[3])]
    if not filas:
        raise SystemExit('No se encontró pintura que medir.')
    d = np.array([f[3] for f in filas])
    r = lambda v: f'media {np.mean(v):.3f}  p95 {np.percentile(v, 95):.3f}  máx {np.max(v):.2f}'
    print(f'{len({f[0] for f in filas})} imágenes, {len(filas)} tramos medidos, {len(filas)/a_la_vista:.0%} de los que están a la vista (px, sin signo salvo «sesgo»)')
    print(f'  todos los tramos     {r(np.abs(d))}')
    def peor(filtro):
        por = {}
        for k, nombre, _, v, _ in filas:
            if filtro(nombre):
                por[k] = max(por.get(k, 0), abs(v))
        return np.array(list(por.values()))
    for titulo, filtro in (('peor arco', lambda n: n[:4] in ('circ', 'luna')), ('medio campo, peor', lambda n: n == 'medio'), ('peor tramo', lambda n: True)):
        v = peor(filtro)
        if len(v):
            print(f'  {titulo:20} {r(v)}   ({len(v)} imágenes)')
    print('  por marca:')
    for nombre in dict.fromkeys(f[1] for f in filas):
        v = np.array([f[3] for f in filas if f[1] == nombre])
        print(f'    {nombre:18} sesgo {v.mean():+.3f}  {r(np.abs(v))}  ({len(v)})')


def dibujar(cal, H, plano, lista, ruido, rng, x=8):
    """Un césped con las líneas pintadas donde dice la calibración, visto como por una cámara."""
    fondo = np.zeros((cal.h, cal.w, 3), np.float32)
    fondo[:] = (45, 105, 70)
    fondo += cv2.resize(rng.normal(0, 7, (cal.h//24, cal.w//24, 1)).astype(np.float32), (cal.w, cal.h), interpolation=cv2.INTER_CUBIC)[..., None]
    pintura = np.zeros((cal.h*4, cal.w*4), np.uint8)
    for _, _, eje, normal in lista:
        lados = []
        paso = eje[1]-eje[0]
        completa = np.r_[[eje[0]-paso/2], eje, [eje[-1]+(eje[-1]-eje[-2])/2]]
        n = np.r_[normal[:1], normal, normal[-1:]]
        for s in (-1, 1):
            q, ok = cal.ver(completa+s*n*LINEA, H, plano)
            lados.append((q, ok))
        (a, oa), (b, ob) = lados
        for i in range(len(a)-1):
            if not (oa[i] and oa[i+1]) or np.abs(np.r_[a[i], a[i+1]]).max() > 6000:
                continue
            quad = np.array([a[i], a[i+1], b[i+1], b[i]])
            # El centro del píxel (0, 0) está en 0: con 4 subpíxeles, en 1,5.
            cv2.fillPoly(pintura, [np.round((quad*4+1.5)*2**8).astype(np.int32)], 255, cv2.LINE_8, 8)
    alfa = cv2.GaussianBlur(cv2.resize(pintura, (cal.w, cal.h), interpolation=cv2.INTER_AREA).astype(np.float32)/255, (0, 0), .7)[..., None]
    img = fondo*(1-alfa)+np.array([225, 232, 228], np.float32)*alfa
    return np.clip(img+rng.normal(0, ruido, img.shape), 0, 255).astype(np.uint8)


def prueba():
    """Pintura dibujada en un sitio conocido: la regla tiene que devolver ese sitio."""
    rng = np.random.default_rng(7)
    plano = {'center': [51., 109.6, -20.3], 'crown': [.075, .104], 'curvature': [-.0412, .0035], 'firstFrame': 0, 'lastFrame': 0}
    H = np.array([15.66, -17.40, 500., .55, 3.9, 200., .0004, -.0105, 1.4]).reshape(3, 3)
    fps = {'videoWidth': 1280, 'videoHeight': 720, 'startMs': 0, 'fps': 12.5, 'shots': [plano], 'frames': []}
    cal = Calibracion(fps)
    lista = marcas(105., 68.)
    peor = 0
    for mirada in (0., -18., 24.):
        T = np.eye(3)
        T[0, 2] = -mirada*22
        M = T@H
        img = dibujar(cal, M, plano, lista, 2.5, rng)
        for dx, dy in ((0, 0), (.3, 0), (0, .3), (1.2, -.7)):
            # Se corre la calibración: la pintura queda a -(dx, dy) de lo dibujado.
            D = np.eye(3)
            D[:2, 2] = -dx, -dy
            corrida = cv2.warpAffine(img, D[:2].astype(np.float64), (1280, 720), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
            filas = [(0, *f) for f in medir(corrida, cal, M, plano, lista, 1.) if np.isfinite(f[2])]
            medido = {(f[1], f[2]): f[3] for f in filas}
            esperado = {}
            for nombre, curva, eje, normal in lista:
                p, _ = cal.ver(eje, M, plano)
                q, _ = cal.ver(eje+normal*LINEA, M, plano)
                t, _ = cal.ver(eje+np.c_[normal[:, 1], -normal[:, 0]]*.2, M, plano)
                g = t-p
                n = np.c_[-g[:, 1], g[:, 0]]/np.linalg.norm(g, axis=1, keepdims=True)
                n *= np.sign(np.sum(n*(q-p), 1))[:, None]
                visible = (p > 13).all(1) & (p[:, 0] < cal.w-13) & (p[:, 1] < cal.h-13)
                tramo = en_tramos(nombre, curva, len(p))
                for i in {i for (m, i) in medido if m == nombre}:
                    esperado[nombre, i] = np.median((n@[-dx, -dy])[visible & (tramo == i)])
            error = np.array([v-esperado[donde] for donde, v in medido.items()])
            peor = max(peor, np.abs(error).max())
            print(f'corrida {dx:+.1f},{dy:+.1f}: {len(error)} tramos, sesgo {error.mean():+.3f}, error medio {np.abs(error).mean():.3f}, máximo {np.abs(error).max():.3f} px')
    return peor


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('calibracion', type=Path, nargs='?')
    parser.add_argument('--cada', type=int, default=3, help='mide una de cada N imágenes del video')
    parser.add_argument('--csv', type=Path)
    parser.add_argument('--borde', action='store_true')
    parser.add_argument('--alcance', type=float, default=4, help='hasta cuántos px se busca la pintura')
    parser.add_argument('--prueba', action='store_true')
    args = parser.parse_args()
    if args.prueba:
        raise SystemExit(0 if prueba() < .25 else 'la regla no pasa su propia prueba')
    if not args.calibracion:
        parser.error('falta la calibración')
    cfg = json.loads(args.calibracion.read_text(encoding='utf8'))
    cal = Calibracion(cfg)
    lista = marcas(cal.largo, cal.ancho, args.borde)
    unidad = max(cal.h/720, 1)
    filas = []
    for k, img in leer_video(cfg, cal):
        if k % args.cada or not cal._nueva(k):
            continue
        donde = cal.en(k)
        if donde:
            filas += [(k, *f) for f in medir(img, cal, *donde, lista, unidad, args.alcance)]
    if not filas:
        raise SystemExit('No se encontró pintura que medir.')
    print(f'{args.calibracion.name}: {cal.w}x{cal.h}; 1 px de esta regla = {unidad:g} px del video' if unidad > 1 else f'{args.calibracion.name}: {cal.w}x{cal.h}')
    resumen([(k, n, t, v/unidad, m) for k, n, t, v, m in filas])
    if args.csv:
        with args.csv.open('w', newline='', encoding='utf8') as salida:
            tabla = csv.writer(salida)
            tabla.writerow(['imagen', 'marca', 'tramo', 'separacion_px', 'muestras'])
            tabla.writerows(filas)
