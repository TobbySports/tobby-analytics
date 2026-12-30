# Recording 9 · WebView2 y memoria compartida

Compilación release, en batería, sin ahorro. Dos pasadas por transporte en
orden WebSocket, compartida, compartida, WebSocket. El mismo clip de 1691
cuadros de 1280 × 720 a 50 fps. Cada MP4 coincidió byte a byte con la
referencia reintento-release. Los dos tramos cortos también coincidieron.

| Canal | Segundos | CPU media del equipo atribuida al árbol | Pico RSS agregado (MiB) |
|---|---|---|---|
| WebSocket | 42,48 / 41,25 | 43,10 % / 42,98 % | 1038 / 1004 |
| Compartida | 40,57 / 39,41 | 41,59 % / 39,56 % | 1030 / 1024 |

Tiempo medio 41,86 frente a 39,99 s. Reducción observada del 4,5 %.
La espera de lectura desde la GPU ocupó el 50–56 % con memoria compartida.
No se midió consumo eléctrico. El muestreo de psutil cada 0,5 s puede perder
procesos cortos y contar páginas compartidas varias veces al sumar RSS.
No se demuestra ahorro de RAM. No se activa por defecto.

Para repetir con la app optimizada de desarrollo en el puerto local del banco,
usar Python con psutil y las dependencias de rendimiento. Desde la raíz:

    python tools/rendimiento/comparar_memoria.py PID "CARPETA DEL PROYECTO" "Recording 9" reintento-release --corto
    python tools/rendimiento/comparar_memoria.py PID "CARPETA DEL PROYECTO" "Recording 9" reintento-release

Usar el PID de app.exe. Cerrar antes cualquier proyecto con cambios sin guardar.
El ensayo abre una copia temporal y restaura la preferencia de transporte.
Registros en resultados/memoria-20261228-022519.jsonl y memoria-20261228-022548.jsonl.
