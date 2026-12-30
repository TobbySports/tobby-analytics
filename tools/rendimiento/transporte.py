"""Mide la entrega I420 desde el WebView de Tobby hasta Rust y FFmpeg."""
import secrets
import subprocess
import sys
from pathlib import Path

from cuadros import ffmpeg, programa
from tobby import Tobby

ENVIO = """
const ws = new WebSocket('ws://127.0.0.1:'+d.port);
ws.binaryType = 'arraybuffer';
try {
  await new Promise((resolve, reject) => {
    let buffer, sent=0, done=0;
    const timer=setTimeout(()=>reject(Error('Tiempo agotado')),30000);
    ws.onopen=()=>ws.send(d.key);
    ws.onerror=ws.onclose=()=>reject(Error('Se cerró el canal'));
    ws.onmessage=({data})=>{
      if(data instanceof ArrayBuffer) buffer=data;
      else if(data==='ok') done++;
      else return reject(Error('Respuesta inesperada'));
      if(done===200) {clearTimeout(timer); resolve(); return;}
      while(sent<200 && sent-done<8) {ws.send(buffer); sent++;}
    };
  });
} finally { ws.close(); }
"""

def medir(t, exe, modo, muestra):
    with subprocess.Popen([exe, programa("ffmpeg"), modo], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as p:
        try:
            p.stdin.write(muestra)
            key = secrets.token_hex(16)
            p.stdin.write((key + "\n").encode())
            p.stdin.flush()
            if modo != "local":
                t.funcion(ENVIO, port=int(p.stdout.readline()), key=key)
            salida = p.communicate(timeout=30)[0]
            if p.returncode:
                raise RuntimeError(f"Error del ensayo {modo}")
            print(modo, salida.decode().strip(), flush=True)
        finally:
            if p.poll() is None:
                p.kill()

if __name__ == "__main__":
    clip = Path(__file__).parent / "resultados/referencias/reintento-release/clip-completo.mp4"
    muestra = ffmpeg("-ss","3","-i",clip,"-frames:v",1,"-pix_fmt","yuv420p","-f","rawvideo","-")
    assert len(muestra) == 1280*720*3//2
    t = Tobby()
    try:
        print("Modo, ms/cuadro totales, ms/cuadro escribiendo en FFmpeg")
        for modo in ("canal","local","completo","amplio","amplio","completo","local","canal"):
            medir(t,sys.argv[1],modo,muestra)
    finally:
        t.llamar("Emulation.clearDeviceMetricsOverride")
