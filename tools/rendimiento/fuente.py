"""Compara entrega de un cuadro ya leído y lectura secuencial en la misma fuente Rust."""
import argparse
from pathlib import Path

from proyecto import secuencia
from tobby import Tobby

ENSAYO = """
const info = await window.__TAURI_INTERNALS__.invoke('export_frames_open', {
  request: {videoPath:d.video, fps:d.fps, maxWidth:1280, maxHeight:720, format:'yuv420p'}
});
const ws = new WebSocket('ws://127.0.0.1:' + info.port);
ws.binaryType = 'arraybuffer';
try {
  return await new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(Error('Fuente sin respuesta')), 30000);
    let enviados=0, recibidos=0, inicio;
    const pedir = () => ws.send((d.inicio + (d.fijo ? 0 : enviados++) / d.fps).toFixed(4));
    ws.onerror = ws.onclose = () => reject(Error('Fuente cerrada'));
    ws.onopen = () => { ws.send(info.token); pedir(); };
    ws.onmessage = ({data}) => {
      if (data.byteLength !== info.width*info.height*1.5) return reject(Error('Respuesta inválida'));
      if (++recibidos < 12) return pedir();
      if (recibidos === 12) {
        inicio = performance.now();
        for(let i=0;i<d.cola;i++) pedir();
      } else if (recibidos === 12+d.n) {
        clearTimeout(timer);
        resolve((performance.now()-inicio)/d.n);
      } else if (recibidos + d.cola <= 12+d.n) pedir();
    };
  });
} finally { ws.close(); }
"""

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("proyecto", type=Path)
    parser.add_argument("nombre")
    args = parser.parse_args()
    sec = secuencia(next(args.proyecto.glob("*.tobbyworkspace")), args.nombre)
    t = Tobby()
    try:
        casos = [(True, 1), (False, 1), (False, 2), (True, 2)]
        for fijo, cola in casos + casos[::-1]:
            ms = t.funcion(ENSAYO, inicio=(sec["inicio"] + sec["desfase"]) / 1000,
                           fps=sec["fps"], video=sec["video"], n=150, fijo=fijo, cola=cola)
            print("repetido" if fijo else "secuencial", cola, round(ms, 2), "ms/cuadro", flush=True)
    finally:
        t.llamar("Emulation.clearDeviceMetricsOverride")
