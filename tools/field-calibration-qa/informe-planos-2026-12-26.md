# Tobby · Calibración de campo v4 en planos abiertos

Se evaluaron 15 clips de 13 partidos o fuentes. Se volvieron a medir 12 archivos v4 guardados contra sus vídeos y se procesaron desde cero tres clips de 20 segundos con la compilación release y DirectML GPU 0. Las tres ejecuciones nuevas usaron 105 × 68 m. La medida física de M5 no se ha verificado.

## Cómo leer las cifras

Cobertura indica si se pudo proyectar la cancha en cada imagen del reloj del vídeo dentro de los intervalos admitidos. La prueba lee la calibración y reproduce su interpolación. No mide el retraso del compositor de Tauri. Para el error se tomó una imagen cada medio segundo. De 665 imágenes examinadas, 656 permitieron medir al menos un tramo. Se localizaron 24 307 de 26 211 tramos buscados. Los tramos sin pintura detectable no cuentan como error cero.

Las distancias son magnitudes absolutas en píxeles equivalentes a 720p. En 1080p, multiplicar por 1,5 para obtener píxeles del original. Se evalúa la mediana del desplazamiento de cada tramo. P95 expresa el valor bajo el que quedaron el 95 % de las mediciones. La búsqueda del pico se limita a ±4 px y estima el centro entre sus bordes. Los fallos grandes pueden quedar sin medir. La regla utiliza pintura como el propio motor y no sustituye un examen con puntos independientes.

| Clip | Proyección / imágenes | Pintura medible | Media | P95 | Máximo |
|---|---:|---:|---:|---:|---:|
| Bayern–Arsenal | 480/480 | 98,1 % | 0,224 | 0,721 | 4,010 |
| España–Argentina | 720/720 | 100,0 % | 0,209 | 0,594 | 1,445 |
| Colombia–Portugal | 720/720 | 92,6 % | 0,168 | 0,586 | 0,898 |
| Manchester City–Tottenham | 1200/1200 | 99,8 % | 0,245 | 0,689 | 1,539 |
| Tottenham–Watford | 600/600 | 98,9 % | 0,188 | 0,530 | 2,165 |
| PSG–Barcelona, corte 10 | 1001/1001 | 99,4 % | 0,196 | 0,521 | 1,233 |
| PSG–Barcelona, grabación 6 | 1149/1149 | 96,6 % | 0,139 | 0,432 | 0,590 |
| Fenerbahçe–Slavia, nuevo | 600/600 | 98,7 % | 0,225 | 0,625 | 3,235 |
| Napoli–Como, nuevo | 500/500 | 96,4 % | 0,197 | 0,715 | 1,517 |
| Real Madrid–Villarreal, clip largo | 1671/1671 | 92,3 % | 0,236 | 0,720 | 1,953 |
| Real Madrid–Villarreal, clip corto | 587/587 | 94,1 % | 0,318 | 1,364 | 2,309 |
| Real Madrid–América | 556/600 | 72,0 % | 0,800 | 3,208 | 6,075 |
| Nacional–Rosario, toma abierta | 666/720 | 81,5 % | 0,612 | 2,374 | 4,987 |
| Colombia Sub-17 | 649/649 | 67,6 % | 0,564 | 2,155 | 4,268 |
| M5, cámara propia, nuevo | 600/600 | 46,3 % | 0,705 | 2,651 | 4,262 |

## Selección

Se omitieron Chelsea, el primer clip de Rosario y el primer clip de América con primeros planos. De Sub-17 se conservó el intervalo anterior a 21,63 s. Del clip largo de Villarreal se excluyó desde 7,42 s hasta 22 s por el primer plano del número 24. El corto solo se contó desde 0,5 s hasta antes de 12,24 s para evitar transiciones. Se mantuvieron paneos y sombras en las tomas abiertas. La selección se fijó en planos-2026-12-26.json, en segundos relativos, inicio incluido y fin excluido.

## Casos para corregir y volver a medir

1. Nacional–Rosario pierde proyección de 7,80 a 9,60 s. Real Madrid–América suma ocho huecos y 1,76 s, el mayor entre 12,88 y 13,60 s. Revisar el movimiento del fondo, las anclas antes y después y la recuperación, sin prolongar matrices a través de cortes ni aceptar una cancha sin soporte.
2. Revisar con anotaciones manuales el centro en América a 20,48 s, el frente del área izquierda en Rosario a 23 s y el centro en Sub-17 a 12,50 s. El peor tramo de Bayern fue la medialuna izquierda a 13 s. Verificar si cada máximo corresponde a la pintura o a una falsa coincidencia.
3. M5 tiene cobertura completa y poca evidencia de pintura. En las 28 mediciones de la medialuna derecha, el error absoluto medio fue 2,10 px. Verificar dimensiones, óptica y marcas manuales antes de ajustar el modelo. La mayor separación se midió a 10,01 s del clip, cerca de 898 s del vídeo.
4. Verificar con puntos reservados en metros, estabilidad temporal, ida y vuelta campo–vídeo, anclas manuales, proyección 3D y paridad entre reproducción y exportación. Repetir en partidos completos, 4K y equipos de 4 GB. Las pruebas nuevas duraron 13,8 s en M5, 19,0 s en Fenerbahçe y 10,4 s en Napoli. Son mediciones de una máquina y muestras breves.

## Repetición

En la carpeta de estas herramientas, usar Python con NumPy, OpenCV y FFmpeg en PATH. Conservar el nombre base de los JSON según la lista de intervalos. Usar una carpeta de salida nueva. El primer comando genera hojas de revisión sin filtrar. El último genera solo las tomas admitidas.

```powershell
python auditar_planos.py salida @files
python resumen_planos.py salida planos-2026-12-26.json
python cobertura_planos.py planos-2026-12-26.json @files
python muestras_validas.py salida/validas planos-2026-12-26.json @files
```

En PowerShell, $files contiene las rutas de los 15 JSON v4. Para repetir la medición en este equipo, los archivos .app.json están en D:/tobby-build/cal, los .nuevo.json en la subcarpeta val y los tres *v4.json en auditoria-26. Los otros archivos de ensayo en esa carpeta con versión 3 no se incluyeron.
