"""La misma regla de `medir_desfase.py` para calibraciones con cámara por plano (versión 4).

No cambia qué se mide ni cómo se busca la pintura: reutiliza sus funciones. Solo cambia dónde
cae en el video un punto de la cancha, que es lo que ahora hace Tobby al dibujar:

    metros -> bombeo del césped -> matriz -> lente con dos términos

La regla compara el centro de la pintura con un círculo de 9,15 m, y así se queda por defecto.
El reglamento mide esos 9,15 m por fuera: el centro de la línea está unos 5,5 cm más adentro.
Con `--centro` se compara contra ese centro.

    python medir_v4.py calibracion.json salida.csv [--fino] [--delay N] [--centro]
"""
import argparse
import json
from pathlib import Path

import numpy as np

import medir_desfase as regla

MEDIO_ANCHO_LINEA = .055
_marcas, _circulo, _central = regla.markings, regla.circle_error, regla.center_error


def aplanar(xy, plano, largo, ancho):
    """Punto del plano que se ve igual que el césped de `xy`, más bajo que el centro."""
    c, medio = np.array(plano['center']), np.array([largo, ancho])/2
    v = np.clip((xy-medio)/medio, -1.3, 1.3)
    baja = (v**2)@np.array(plano['crown'])
    return xy-(xy-c[:2])*(baja/(baja-c[2]))[..., None]


def curvar(xy, plano, w, h):
    """Píxeles de una cámara perfecta a los del video, con los dos términos de la lente."""
    k, k2 = plano['curvature']
    centro = np.array([w, h])/2
    v = (xy-centro)/centro[0]
    ideal = np.linalg.norm(v, axis=-1)
    a, b = 5*k2, 3*k
    raices = np.roots([a, b, .9025]) if a else np.array([-.9025/b if b else np.inf])
    raices = [x.real for x in raices if abs(np.imag(x)) < 1e-9 and np.real(x) > 0]
    tope = np.sqrt(min(raices, default=np.inf))
    r = np.minimum(ideal, tope)
    for _ in range(25):
        q = r*r
        r = np.clip(r-(r*(1+q*(k+q*k2))-ideal)/np.maximum(1+q*(3*k+5*q*k2), .05), 0, tope)
    if np.isfinite(tope):
        lejos = tope*(1+tope**2*(k+tope**2*k2))
        r = np.where(ideal >= lejos, ideal*tope/lejos, r)
    return centro+v*centro[0]*np.divide(r, ideal, out=np.ones_like(r), where=ideal > 1e-12)[..., None]


def preparar(cfg, centro=False):
    """Una calibración puede tener varios planos; la regla mide el que toca en cada cuadro."""
    planos = cfg['shots']
    largo, ancho, w, h = (cfg[x] for x in ('fieldLengthM', 'fieldWidthM', 'videoWidth', 'videoHeight'))
    principal = max(planos, key=lambda p: p['lastFrame']-p['firstFrame'])

    def marcas(length, width):
        p = _marcas(length, width)
        return np.c_[aplanar(p[:, :2], principal, length, width), p[:, 2]]

    def distort(xy, c):
        H = c.get('_H')
        if H is None:  # ya vienen aplanadas de `marcas`
            return curvar(xy, principal, w, h)
        p = np.c_[xy, np.ones(len(xy))]@np.linalg.inv(H).T
        p = p[:, :2]/p[:, 2:]
        if centro and c.get('_circulo'):
            medio = np.array([largo, ancho])/2
            p = medio+(p-medio)*(9.15-MEDIO_ANCHO_LINEA)/9.15
        p = np.c_[aplanar(p, c['_plano'], largo, ancho), np.ones(len(p))]@H.T
        return curvar(p[:, :2]/p[:, 2:], c['_plano'], w, h)

    tiempos = np.array([f['timestamp_ms'] for f in cfg['frames']])
    def plano_de(matriz):
        # El plano cuya cámara explica mejor la matriz: basta con el principal si solo hay uno.
        if len(planos) == 1:
            return principal
        H = np.array(matriz)
        d = [min(np.abs(M/M[2, 2]-H/H[2, 2]).sum() for M in muestras[i]) for i in range(len(planos))]
        return planos[int(np.argmin(d))]
    muestras = [[np.array(f['field_to_video_homography']).reshape(3, 3) for f in cfg['frames']
                 if p['firstFrame'] <= f['frame_index'] <= p['lastFrame']] for p in planos]
    regla.markings, regla.distort = marcas, distort
    regla.circle_error = lambda img, H, c, fine=False: _circulo(img, H, {**c, '_H': H, '_circulo': 1, '_plano': plano_de(H)}, fine)
    regla.center_error = lambda img, H, c: _central(img, H, {**c, '_H': H, '_plano': plano_de(H)})
    return tiempos


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('calibracion', type=Path)
    parser.add_argument('csv', type=Path)
    parser.add_argument('--delay', type=int, default=0)
    parser.add_argument('--fino', action='store_true')
    parser.add_argument('--centro', action='store_true')
    args = parser.parse_args()
    cfg = json.loads(args.calibracion.read_text(encoding='utf8'))
    if not cfg.get('shots'):
        parser.error('Este archivo no tiene cámara por plano: se mide con medir_desfase.py')
    preparar(cfg, args.centro)
    regla.measure(args.calibracion, args.csv, args.delay, args.fino)
