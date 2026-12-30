# Banco nativo para Recording 9

> **Ya no lo usa la app** (28 de diciembre de 2026). El motor rápido pasó a `crates/frame-compose` y al canal local (`frame_socket.rs`): pinta en la CPU, codifica con cualquier tarjeta y no necesita un ejecutable aparte. Esto queda como banco de la vía AMF completa. `native_export.rs` es la orden de Tauri que lo lanzaba.


Prototipo externo al exportador de Tobby. Requiere Windows x64, Rust MSVC, Visual Studio 2022 con C++, controlador AMD AMF, Python con NumPy, FFmpeg y el [SDK AMF](https://github.com/GPUOpen-LibrariesAndSDKs/AMF/tree/57ee0cfb0e1a08d9041f77435653794c1b012be0/amf/public/include). El SDK se mantiene fuera del proyecto.

Desde una consola x64 de Visual Studio, con un directorio de salida propio y ajustando las rutas, ejecutar

```bat
set "BANCO=%USERPROFILE%\Documents\tobby-analytics\tools\rendimiento\nativo"
call "%BANCO%\compilar.cmd" "D:\tobby-build\amf-sdk-tobby\amf\public\include"
python "%BANCO%\ensayo.py" "%USERPROFILE%\Documents\Prueba Beta\Prueba Beta.tobbyworkspace" resultado.mp4 --exe "%CD%\compositor.exe" --ffmpeg D:\tobby-build\target\release\ffmpeg.exe
```

El banco lee las anotaciones y las dos pistas de seguimiento existentes. FFmpeg extrae VP9 sin recodificar y luego reúne el H.264 y el audio AAC. Rust valida tiempos y entrega paquetes comprimidos al adaptador C++ de AMF. Direct3D11 mezcla luminancia y crominancia sobre una copia en GPU para preservar los cuadros de referencia del decodificador. El shader se limita al rectángulo de los dibujos.

## Qué dibuja

La app (`frontend/src/app/core/services/export/native-clip.ts`) calcula por cuadro dónde va cada pieza con las mismas funciones que el lienzo y manda 144 valores (`Pose` en `amf.cpp`), más el recorte del césped del vídeo (`Grass`, 260 valores). El sombreador (`dibujo.hlsl`, que `compilar.cmd` deja compilado dentro del ejecutable) repite las fórmulas de los materiales del lienzo: aro y resplandor (`RingRenderer`), línea con su sombra, oscurecido, destello y bordes (`RibbonLineMaterial`) y máscara del césped (`ChromaKeyRenderer`). Si cambia una de esas fórmulas hay que cambiarla también aquí.

Admite un enlace abierto de dos o tres jugadores con anillos lisos, con cualquier color, grosor, curvatura, duración de entrada y recorte de césped. Fuente VP9 1280×720 a 50 fps constantes, sin pausas. El resto lo hace el exportador habitual.

Los argumentos del ejecutable son `entrada.ivf poses.bin salida.h264 inicio_ms cuadros cesped.bin`. Para usarlo se copia como `tobby-compositor.exe` junto a la aplicación, que tiene que ser de la misma versión.

`ensayo.py` corresponde al formato anterior (24 valores por cuadro, sin recorte) y no sirve con este ejecutable.

## Medidas del 28 de diciembre de 2026

Recording 9 completo, contra `clip-completo.mp4` de reintento-release. Diferencia media de luminancia (0 a 255) en la zona de los dibujos: 10,8 con la versión anterior y 3,9 con esta. El ancho del borde suave (1,7 px) salió de probar varios en los primeros 400 cuadros. La intensidad de la línea coincide entre un 0 y un 3 %. En los bordes más finos del aro queda hasta un 15 % menos de nitidez, porque el lienzo vuelve a muestrear la imagen al aplicar la lente y aquí se usa un ancho medio.

Solo el compositor, 1.691 cuadros en la Vega 8 y con batería, alternando las dos versiones: 10,3 / 10,6 / 10,4 s la anterior y 10,1 / 10,0 / 10,2 s esta. No incluye extraer el vídeo ni unir el audio.
