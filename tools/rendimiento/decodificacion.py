"""Compara FFmpeg por CPU y D3D11 con los tiempos de la fuente de Tobby."""
import argparse
import hashlib
import json
import statistics
import subprocess
import time
import tempfile
from pathlib import Path

from proyecto import secuencia


def medir(ffmpeg, sec, modo, verificar, destino=None):
    inicio = max(0, (sec['inicio'] + sec['desfase']) / 1000)
    entrada = max(0, inicio - 0.5)
    fps = sec['fps']
    n = int((sec['fin'] - sec['inicio']) * fps / 1000 + 0.5)
    filtros = [f"setpts=PTS-{inicio - entrada + 0.0008:.4f}/TB", f"fps={fps}:start_time=0:round=up"]
    cmd = [ffmpeg, '-v', 'error', '-xerror', '-nostdin']
    # Conservar las superficies AMF desde el decodificador hasta el encoder.
    # La entrega directa de texturas de D3D11VA a AMF produjo bloques en Vega 8.
    if modo in ('amf', 'amf_descarga'):
        cmd += ['-hwaccel', 'amf', '-hwaccel_output_format', 'amf']
    elif modo != 'cpu':
        cmd += ['-hwaccel', 'd3d11va', '-hwaccel_output_format', 'd3d11']
    cmd += ['-noautorotate', '-ss', f'{entrada:.4f}', '-i', sec['video'], '-an', '-sn']
    if modo in ('descarga', 'amf_descarga'):
        filtros += ['hwdownload', 'format=nv12']
    if modo not in ('textura', 'amf'):
        filtros += ['scale=flags=bilinear:out_color_matrix=bt709:out_range=tv', 'format=yuv420p']
    cmd += ['-vf', ','.join(filtros), '-frames:v', str(n)]
    if destino:
        # Ensayo de vídeo solo a calidad alta. Mantiene las texturas en GPU
        # hasta AMF y usa el mismo bitrate que export.rs para las dos rutas.
        ancho, alto = sec['dimensiones']
        bitrate = max(100000, round(ancho * alto * fps * 6.5 * 0.025))
        cmd += ['-progress', 'pipe:1', '-nostats', '-c:v', 'h264_amf', '-quality', 'speed',
                '-pix_fmt', {'textura': 'd3d11', 'amf': 'amf'}.get(modo, 'yuv420p'),
                '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709',
                '-color_trc', 'bt709', '-b:v', str(bitrate), '-maxrate', str(bitrate),
                '-bufsize', str(2 * bitrate), '-n', str(destino)]
    elif verificar:
        cmd += ['-f', 'framehash', '-hash', 'sha256', '-']
    else:
        cmd += ['-progress', 'pipe:1', '-nostats', '-f', 'null', '-']
    t = time.perf_counter()
    salida = subprocess.check_output(cmd, text=True)
    dt = time.perf_counter() - t
    if verificar:
        frames = [s for s in salida.splitlines() if s and not s.startswith('#')]
        if len(frames) != n:
            raise RuntimeError(f'{len(frames)} cuadros en vez de {n}')
        return frames
    if f'frame={n}' not in salida.splitlines():
        raise RuntimeError(salida[-300:])
    return round(dt, 4)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('proyecto', type=Path, help='Archivo .tobbyworkspace')
    p.add_argument('secuencia')
    p.add_argument('--ffmpeg', default='ffmpeg')
    p.add_argument('--amf', action='store_true', help='Ensayar también H.264 sin dibujos ni audio')
    p.add_argument('--reproducir-fallo', action='store_true',
                   help='Comparar el paso original de D3D11VA a AMF en vez del corregido')
    a = p.parse_args()
    sec = secuencia(a.proyecto.resolve(), a.secuencia)
    probe = str(Path(a.ffmpeg).with_name('ffprobe.exe'))
    stream = json.loads(subprocess.check_output([probe, '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,pix_fmt,color_space,color_range', '-of', 'json',
        sec['video']]))['streams'][0]
    if stream.get('pix_fmt') != 'yuv420p' or stream.get('color_space') != 'bt709' or stream.get('color_range') != 'tv':
        raise SystemExit('Este ensayo requiere vídeo I420 BT.709 de rango limitado')
    sec['dimensiones'] = stream['width'], stream['height']
    nativo = a.amf and not a.reproducir_fallo
    textura, descarga = ('amf', 'amf_descarga') if nativo else ('textura', 'descarga')
    cpu, gpu = [medir(a.ffmpeg, sec, modo, True) for modo in ('cpu', descarga)]
    distintos = [i for i, (x, y) in enumerate(zip(cpu, gpu)) if x != y]
    print(json.dumps(dict(cuadros=len(cpu), diferentes=len(distintos), primeros=distintos[:5],
                          referencia=hashlib.sha256('\n'.join(cpu).encode()).hexdigest())), flush=True)
    tiempos = {k: [] for k in ('cpu', descarga, textura)}
    for modo in [*tiempos, *reversed(tiempos)]:
        tiempos[modo].append(medir(a.ffmpeg, sec, modo, False))
        print(modo, tiempos[modo], flush=True)
    print(json.dumps({k: statistics.mean(v) for k, v in tiempos.items()}))
    if distintos:
        raise SystemExit('Descartar la variante D3D11 por diferencias de tiempo o imagen')
    if a.amf or a.reproducir_fallo:
        with tempfile.TemporaryDirectory() as carpeta:
            firmas = []
            for i, modo in enumerate(('cpu', textura, textura, 'cpu')):
                destino = Path(carpeta) / f'{i}.mp4'
                dt = medir(a.ffmpeg, sec, modo, False, destino)
                firma = hashlib.sha256(destino.read_bytes()).hexdigest()
                firmas.append(firma)
                print('AMF', modo, dt, firma, flush=True)
            if len(set(firmas)) != 1:
                cuadros = []
                for i in range(2):
                    archivo = str(Path(carpeta) / f'{i}.mp4')
                    print(subprocess.check_output([probe, '-v', 'error', '-select_streams', 'v:0',
                        '-show_entries', 'stream=width,height,profile,pix_fmt,color_space,color_range,nb_frames,duration,bit_rate,sample_aspect_ratio',
                        '-of', 'compact', archivo], text=True))
                    hashes = subprocess.check_output([a.ffmpeg, '-v', 'error', '-xerror', '-i', archivo,
                        '-fps_mode', 'passthrough', '-pix_fmt', 'yuv420p', '-f', 'framehash', '-'], text=True)
                    cuadros.append([s for s in hashes.splitlines() if s and not s.startswith('#')])
                print('Imágenes distintas tras AMF', sum(x.split(',')[-1] != y.split(',')[-1] for x, y in zip(*cuadros)),
                      'tiempos distintos', sum(x.split(',')[1:4] != y.split(',')[1:4] for x, y in zip(*cuadros)),
                      'longitudes', list(map(len, cuadros)))
                subprocess.run([a.ffmpeg, '-hide_banner', '-nostats', '-i', str(Path(carpeta) / '0.mp4'),
                    '-i', str(Path(carpeta) / '1.mp4'), '-lavfi', 'ssim', '-f', 'null', '-'], check=True)
                raise SystemExit('Los MP4 de AMF no son idénticos. Revisar antes de integrar.')
            print('Los cuatro MP4 son idénticos.')


if __name__ == '__main__':
    main()
