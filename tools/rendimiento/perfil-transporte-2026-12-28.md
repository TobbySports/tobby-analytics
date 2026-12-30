# Transporte de exportación · Recording 9

Medidas en el WebView de Tobby con la imagen del segundo 3 del MP4 de referencia.
I420 de 1280 × 720, ocho cuadros en vuelo, 20 de calentamiento y 180 medidos
por tanda. El receptor de ensayo usa tungstenite 0.24 síncrono y el codificador
H.264 AMF de FFmpeg con salida nula. El receptor real usa Tokio. Los tiempos
incluyen el envío del navegador y la confirmación, sin dibujar ni leer la GPU.

| Recepción + FFmpeg | Tanda 1 | Tanda 2 | Tanda 3 | Tanda 4 | Mediana ms/cuadro |
|---|---:|---:|---:|---:|---:|
| Sistema | 8,923 | 9,050 | 10,043 | 9,006 | 9,028 |
| Búfer de 2 764 800 bytes | 7,143 | 7,381 | 7,111 | 7,326 | 7,235 |

La reducción aislada es del 19,9 %. La espera al escribir en la tubería de FFmpeg
en esas tandas fue de 0,317 a 0,369 ms/cuadro. No equivale al coste total del
codificador, que trabaja en paralelo. El ensayo repite una sola imagen y no mide
la ganancia que daría la memoria compartida. Para el resultado final se usa banco.py.

## Repetir

Compilar transporte.rs en modo optimizado con rustc 2021 y las dependencias
tungstenite 0.24 y socket2 0.6 de la compilación release (con -C lto=thin y
-C panic=abort si se reutilizan sus rlib). Con el banco de Tobby disponible
en el puerto local 9333, ejecutar desde la raíz del proyecto

    python tools/rendimiento/transporte.py RUTA_AL_EJECUTABLE_DEL_ENSAYO

Las columnas son el modo, los milisegundos por cuadro y el tiempo dentro
de la escritura a FFmpeg. Los modos canal y local aíslan, respectivamente,
la recepción sin FFmpeg y la escritura sin WebSocket.

## Aplicación optimizada · clip completo

| Recepción | Intentos (s) | Mediana | Dispersión | RAM libre al inicio |
|---|---|---:|---:|---:|
| Ampliada | 44,05 · 42,73 · 42,39 | 42,73 s | 3,8 % | 1,23 GB |
| Original | 48,46 · 49,33 · 46,24 | 48,46 s | 6,6 % | 0,94 GB |

Se midió primero el cambio y después el control, sin alternarlos. Se ahorraron
5,73 s (11,8 %) en estas tandas. La mediana histórica de 29,4 s no se reprodujo.
El estado del equipo varió y no se aisló el efecto térmico. No se puede atribuir
toda la diferencia al búfer. No se alcanzó el criterio del banco del 25 %.
Se restauró y recompiló el canal original. Esta prueba no usa memoria compartida.

En las dos tandas el último MP4 de cada escenario coincidió byte a byte con
reintento-release. Se validaron los 1691 cuadros del clip completo y la
sincronización de la muestra. Detalles en resultados/perfil-recepcion-01.json
y resultados/perfil-recepcion-control.json.
