# Lectura de GPU · Recording 9

Tobby optimizado, batería, 720p50, transporte por memoria compartida en todas
las pruebas. Orden A, B, B, A por tanda. Se verificó el canal y el número de
búferes. Los ocho MP4 completos (1691 cuadros) y los cuatro cortos coincidieron
byte por byte con las referencias de reintento-release.

| Tanda | Variante | Segundos | Promedio | Espera de GPU por clip (s) |
|---|---|---|---:|---|
| 1 | Dos PBO | 26,44 y 39,25 | 32,85 | 0,36 y 12,13 |
| 1 | Tres PBO | 27,29 y 32,92 | 30,11 | 0,038 y 0,041 |
| 2 | Dos PBO con copia | 40,93 y 40,35 | 40,64 | 13,15 y 14,29 |
| 2 | Dos PBO directos | 39,31 y 39,48 | 39,40 | 16,08 y 16,28 |

PBO es el búfer de WebGL que recibe los píxeles. La espera mide el tiempo
transcurrido hasta que la interfaz ve la señal de finalización, incluida la
planificación de JavaScript. No mide directamente la utilización del hardware.
Los tres búferes redujeron esa espera en la primera tanda. La diferencia media
del 8,3 % en duración queda dentro de la variación del control. En la segunda
tanda escribir en la memoria compartida sin copia intermedia ahorró un 3,1 %.
No se suman estos porcentajes. Ninguna variante se activó por defecto.

Repetir con el banco y el PID actual de Tobby en modo de desarrollo optimizado.
El programa abre una copia del proyecto. Cerrar los proyectos antes de medir.

    python tools/rendimiento/comparar_memoria.py PID "CARPETA DEL PROYECTO" "Recording 9" reintento-release --gpu shared
    python tools/rendimiento/comparar_memoria.py PID "CARPETA DEL PROYECTO" "Recording 9" reintento-release --gpu direct

Registros completos en resultados/memoria-20261228-023104.jsonl y
resultados/memoria-20261228-023359.jsonl. Agregar --corto para probar 200 cuadros.
