# Alineación de campo en Recording 9

## Comparación reproducible del ajuste de pintura

En la raíz del repositorio, con FFmpeg en el PATH y archivos de salida nuevos, ejecutar

```powershell
$campo = '..\Prueba Beta\tracking\media-6b0e51da8224bafea3b25d21.cancha.json'
$qa = 'tools/field-calibration-qa'
python "$qa/medir_desfase.py" $campo antes.csv
cargo run -p tracking-engine --release --example reajustar_lineas -- $campo ensayo.json
python "$qa/medir_desfase.py" ensayo.json despues.csv
python "$qa/comparar.py" antes.csv despues.csv
```

El ejemplo conserva las anclas y vuelve a leer el vídeo para aislar el efecto de la corrección sobre las matrices ya guardadas. El JSON de ensayo es para medición. No recalcula los metadatos de calidad ni sustituye el archivo del proyecto. En el procesamiento normal se toman las muestras durante el seguimiento, antes de conciliar las anclas, y el resultado puede variar.

El círculo se evalúa con 144 normales a la elipse proyectada. En cada imagen se exige un mínimo de 48 crestas claras con césped a ambos lados y se resume su distancia absoluta con la mediana. La media del informe promedia esas medianas por instante. La prueba mide la correspondencia con la pintura visible y puede confundirse con otras marcas. Un buen valor global puede ocultar un arco local desplazado. Se usan las mismas imágenes para ajustar y medir con dos algoritmos distintos. No equivale a una evaluación con puntos manuales independientes.

La comparación empareja los tiempos comunes y fija la selección de movimiento con la velocidad del original. También calcula cuánto cambia el error firmado de la línea central entre muestras consecutivas. Esta última medida incluye el ruido del detector y el redondeo a píxeles.

## Resultados sobre los 33,81 segundos del clip

Se compararon 559 instantes a resolución de vídeo, 1280 × 720. El peor arco de cada imagen es el máximo de las medianas de ocho sectores del círculo, con al menos 9 de 18 muestras válidas por sector. Todos los errores se expresan en píxeles.

| Medición | Guardado | Solo ajuste sobre lo guardado | Reprocesado completo |
|---|---:|---:|---:|
| Círculo, media de medianas | 1,843 | 1,384 | 0,051 |
| Peor arco, media | 3,782 | 3,303 | 0,883 |
| Peor arco, máximo | 8,5 | 8,5 | 2,5 |
| Peor arco, media durante movimiento (29 muestras) | 3,638 | 2,655 | 1,069 |
| Línea central, máximo | 7 | 7 | 2 |

La calibración guardada usaba 1.0.0-legacy32 sin corrección radial. El ajuste aislado modificó 168 cuadros propagados. La ejecución completa usó 2.1.1-refuerzo-v2-40 y estimó k = −0,03476. No se puede atribuir toda la mejora al cambio de código. El desplazamiento del círculo se mide en pasos de un píxel. Una mediana cero no garantiza precisión subpíxel.

Al reprocesar, la medida del peor arco mejoró en 553 instantes y empató en 6. La línea central tuvo evidencia suficiente en 528 instantes comunes. En ellos el error absoluto medio pasó de 1,57 a 0,55, mejoró en 259 y empeoró en 80. El cambio medio del error firmado entre muestras contiguas pasó de 0,30 a 0,29. El máximo se mantuvo en 2. El desfase temporal global estimado fue cero en ambas calibraciones.

La prueba de Rust produjo 20 anclas y 403 cuadros propagados sin huecos en 67,9 s con DirectML GPU 0 durante otras compilaciones. Para repetir el procesamiento completo con el mismo vídeo, usar una ruta de salida nueva.

```powershell
$env:TOBBY_TEST_FIELD_VIDEO = (Get-Content -Raw $campo | ConvertFrom-Json).videoPath
$env:TOBBY_TEST_FIELD_DESDE_MS = '1666160'
$env:TOBBY_TEST_FIELD_DURACION_MS = '33812.8'
$env:TOBBY_TEST_FIELD_OUTPUT = Join-Path $env:TEMP ("campo-" + [guid]::NewGuid() + ".json")
cargo test -p app --release --lib calibra_un_tramo_real -- --ignored --nocapture
python "$qa/medir_desfase.py" $env:TOBBY_TEST_FIELD_OUTPUT completo.csv
python "$qa/comparar.py" antes.csv completo.csv
```

## Diagnóstico temporal inicial

Desde la raíz de tobby-analytics, con Python, NumPy y OpenCV, ejecutar en PowerShell

```powershell
$campo = '..\Prueba Beta\tracking\media-6b0e51da8224bafea3b25d21.cancha.json'
python tools/field-calibration-qa/medir_desfase.py $campo prueba.csv
python tools/field-calibration-qa/medir_desfase.py $campo control.csv --delay 4
```

Utilizar nombres de salida nuevos. El script abre el vídeo indicado en el JSON y proyecta con la curvatura de cada archivo. El ejemplo de ajuste aislado requiere una entrada sin corrección de lente. El original es de 1280 × 720 a 50 fps y las matrices se midieron a 12,5 Hz. Se interpola dentro del mismo plano y se compara cada tercer fotograma con 13 hipótesis temporales. Se excluyen extremos sin cobertura para comparar las mismas marcas.

Cada fila contiene tiempo absoluto en ms, velocidad aparente mediana en píxeles por fotograma y distancia media a posibles marcas claras para cada desplazamiento, limitada a 16 px. Estas distancias son indicativas, pueden incluir publicidad, jugadores y zonas sin pintura. Para la línea central se mide aparte el desplazamiento horizontal con signo en la imagen original. Un valor positivo en `midfield_dx_px` indica pintura a la derecha de la proyección. Sin suficiente evidencia se devuelve NaN.

En 559 instantes la mediana absoluta de la línea central fue 1 px, el percentil 95 fue 4 y el máximo 7. Las anclas de 27:58,64 y 28:00,72 tienen mediciones cercanas de 0 y +1 px. Entre ellas, en 27:59,84 se observan +7 px sobre una matriz propagada. El mejor ajuste temporal global fue 0 cuadros. El control artificial recuperó +4 cuadros y elevó la mediana absoluta durante movimiento de 1 a 8 px. Los grupos de movimiento se definen por velocidad proyectada de al menos 2 px por cuadro y pueden cambiar ligeramente entre pruebas.

Para validar la corrección, repetir con una calibración nueva y comparar los mismos tiempos. Revisar además el área y las bandas antes de aceptar un ajuste. En el reproductor comparar pausa y reproducción registrando el timestamp del vídeo presentado, el de la matriz utilizada y el instante del render. Este análisis del archivo no mide retrasos del compositor ni certifica todos los puntos de la cancha.
