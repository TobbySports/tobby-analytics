# Banco de rendimiento

Mide lo rápido que Tobby reproduce y exporta, comprueba que el resultado siga siendo correcto y dice
si un cambio se queda o se descarta. Trabaja con una copia desechable del proyecto: el original no se toca.

## La regla

Un cambio a la vez. Se queda solo si cumple todo:

1. Mejora al menos un **25 %** el caso principal.
2. Todos los controles salen `BIEN`: mismos dibujos, mismos cuadros, a tiempo con el video.
3. Nada más empeora más de un 8 %.
4. La mejora es mayor que lo que varían las repeticiones.

Si falla algo, el banco responde `DESCARTAR`, `REPETIR` o `NO COMPARABLE` (por ejemplo, una medida con
batería y otra enchufado). Los límites están en `metas.json`.

## Punto de partida y metas

Medido el 2026-12-24 con un Ryzen 5 3500U y 6 GB de memoria, enchufado, con la app optimizada
(`resultados/base-2026-12-24.json` y, con R1 programado, `resultados/base-2026-12-24-r1.json`).

| Reproducción, en cuadros por segundo | Antes | Con R1 |
|---|---:|---:|
| Sin agregar dibujos | 41 | 55 |
| 10 dibujos agregados | 41 | 51 |
| 20 dibujos agregados | 48 | 52 |
| **40 dibujos agregados** | **22** | **42** |

Los dibujos agregados están en otro momento del video: no se ven mientras se mide. Las tres primeras filas dependen
de lo caliente que esté el equipo (entre 41 y 57 el mismo día), así que su subida no es mérito de R1. La de 40 sí:
alternando las dos versiones también pasa de 22 a 42. El freno eran los cinco radares que entran entre 20 y 40.

Las fotos de referencia de `base-2026-12-24-r1` se repitieron ese mismo día, al cambiar los colores del radar: entre las
viejas y las nuevas solo cambian los puntos. Las velocidades son las de antes de ese cambio.

**Meta:** con 40, al menos el 90 % de la fluidez que hay sin agregar ninguno. **Todavía no se cumple:** 42 de 55 es
el 76 %, y harían falta 50.

| Exportación | Cuadros por segundo |
|---|---:|
| Tramo con dibujos (4 s) | 20 |
| **Tramo sin dibujos (12 s)** | **104** |
| Clip completo (34 s) | 47 |

A este ritmo, un partido de 97 minutos a 50 cuadros por segundo tarda entre 36 y 47 minutos.
**Meta:** 400 cuadros por segundo en un minuto seguido sin dibujos de un video en H.264. Con eso, el mismo partido
con 5 minutos de dibujos quedaría entre 10 y 15 minutos, casi todo por los dibujos; con 1 minuto, entre 3 y 5.
Es un cálculo: une lo medido en el ensayo de copia con lo que hoy tardan los tramos con dibujos.

## Plan: reproducción con muchos dibujos

| Orden | Cambio | Qué lo respalda | Dónde |
|---|---|---|---|
| **R1** | El radar solo toma prestados los dibujos 3D cuando está en pantalla | **Hecho:** de 22 a 42 cuadros por segundo (+89 %), con las mismas imágenes. Movía unos 200 objetos en cada cuadro aunque no se viera | `fields/field-radar.renderer.ts` |
| R2 + R3 | No recalcular ni pintar los dibujos que están fuera de su tiempo | Con 40 dibujos, actualizarlos se lleva el 17 % del procesador (7 % sin agregar ninguno) y pintar, el 12 % (9 %) | `render-engine.ts` (`update`, `_doRender`), `base-object.renderer.ts` |
| R4 | Mover la aguja y el reloj sin repasar toda la interfaz | Línea de tiempo, reproductor y Angular suman un 6 %, casi lo mismo que sin dibujos agregados (5 %): no acerca a la meta | `timeline.component.ts` |

Lo siguiente sería **ensayar R2 y R3 como un solo cambio**: atacan lo mismo, el trabajo que dan los dibujos que no se ven.
Si ese trabajo desapareciera del todo, la mejora sería de un 31 % como mucho, así que por separado no pasarían la regla.

Qué se comprobó de R1:

- Los dibujos «solo en el radar» no aparecen en el video cuando el radar no está en pantalla.
- El radar muestra los dibujos desde su primer cuadro, reproduciendo o al llegar de un salto.
- Con dos radares «solo en el radar», antes se reordenaban todas las capas en cada cuadro; ahora, solo cuando algo cambia.
- Un video exportado con radar es idéntico al de antes, byte a byte.
- Un cambio visible, a propósito: los dibujos de un radar «solo en el radar» aparecen y desaparecen a la vez que él.
  Antes se quedaban nítidos mientras el radar se desvanecía.

## Plan: exportar partidos completos

| Orden | Cambio | Qué lo respalda | Dónde |
|---|---|---|---|
| **E1** | Copiar sin convertir los tramos sin dibujos | Ensayado con un partido de 111 min en 1080p (3,4 GB) y 8 dibujos cortos: 1 min 49 s y los seis controles bien | `plain-frames.ts`, `export.rs`, `frame_source.rs` |
| E2 | Si el video no está en H.264 (por ejemplo, VP9), convertirlo una sola vez al importarlo | Convertir el partido entero con FFmpeg tarda entre 19 y 26 min; después valdría E1 | importación de videos |
| E3 | Tramos con dibujos | Sin una idea clara todavía: ver «Ya descartado» | `export-video.service.ts` |

E1 solo sirve si se exporta con el mismo tamaño y los mismos cuadros por segundo que el original.
En cualquier otro caso se sigue convirtiendo como hoy.

Qué puede romper E1:

- Las uniones: un cuadro de más, de menos o repetido. Lo vigila `banco.py copia`.
- Los reproductores: los tramos convertidos llevan ajustes internos distintos de los copiados. En el reproductor de Tobby
  se ve bien; falta probarlo en el celular, en PowerPoint y en el reproductor de Windows.
- El sonido, que debe durar lo mismo que la imagen.

Trampas que ya encontró el ensayo (están resueltas en `copia.py`, que pasa los controles en cinco partidos distintos):

- Las listas de FFmpeg con puntos de entrada y salida no sirven: cortan en cuanto *cualquiera* de las dos pistas llega al
  límite, y con 30 cuadros por segundo a veces se saltan un tramo entero. Mejor un solo FFmpeg que escribe el archivo y
  recibe los tramos por tubería, contados por cuadros. Así tampoco hacen falta archivos intermedios.
- Todos los tramos deben usar la misma escala de tiempo que el original, o el video se estira.
- Algunos videos traen datos auxiliares detrás del cuadro clave, y al copiarlos se descolocan los tiempos: hay que quitarlos.
- Solo se puede cortar en un cuadro clave que no dependa de los anteriores. En estos partidos hay uno cada 3 a 11 segundos,
  así que cada dibujo obliga a convertir algo más de lo que dura.

Para decidir sobre E1 hace falta una secuencia en H.264 con más de un minuto seguido sin dibujos: una en VP9 se seguiría convirtiendo.

### Ya descartado

Exportando 4 segundos con dibujos, con la app optimizada: enviar los cuadros en I420 ganó un 22 %, pedirlos
por adelantado un 3 % y las dos cosas juntas un 14 %. Ninguna llegó al 25 %.

## Cómo se hace cada mejora

1. **Ensayar** la idea en memoria, si se puede: un archivo en `ensayos/` y `banco.py enfrentar NOMBRE --ensayo ARCHIVO`.
2. **Programarla** con sus pruebas automáticas.
3. **Enfrentar** la versión de antes y la de después (reproducción), o **medir y comparar** (exportación).
4. `ACEPTAR` → se queda, se vuelve a medir la base y se actualiza este archivo. `DESCARTAR` → se quita y se anota aquí.

## Cómo se usa

Requisitos: Windows, Python 3.12 con `numpy`, `pillow` y `websocket-client`, y FFmpeg en `desktop/src-tauri/binaries`.
Hace falta un proyecto con una secuencia que tenga dibujos, cancha calibrada y 14 segundos seguidos sin dibujos.

Compilar la interfaz y la app. La app de desarrollo sin optimizar exagera lo que tarda en exportar:

```powershell
cd frontend; npx ng build --configuration development --output-path CARPETA_INTERFAZ
cd desktop/src-tauri; cargo build --no-default-features --config 'profile.dev.package.app.opt-level=2'
```

Servir la interfaz (con dos carpetas, «enfrentar» alterna entre ellas) y abrir Tobby con control local:

```powershell
python -I tools/rendimiento/banco.py servir CARPETA_INTERFAZ/browser [CARPETA_DESPUES/browser]
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333 --remote-allow-origins=http://127.0.0.1:9333'; app.exe
```

Medir, con el equipo enchufado y Tobby a la vista (si queda tapado, Windows lo frena):

```powershell
# Todo, unos 4 minutos
python -I banco.py medir base-AAAA-MM-DD --compilacion optimizada --proyecto CARPETA --secuencia "NOMBRE"
# Antes y después alternados, unos 5 minutos: para decidir sobre la reproducción
python -I banco.py enfrentar radar --compilacion optimizada --proyecto CARPETA --secuencia "NOMBRE"
# Dos medidas ya guardadas: para decidir sobre la exportación
python -I banco.py comparar base-AAAA-MM-DD copia-directa
# Copiar sin convertir, con cualquier video H.264 (--guardar deja el resultado para verlo)
python -I banco.py copia --video PARTIDO.mp4 --minutos 5 --dibujos 2x15
# Las pruebas del propio banco
python -m unittest test_banco
```

## Por qué se alternan

La misma versión, medida en dos momentos, dio 37 y 56 cuadros por segundo con 20 dibujos: la primera vez el equipo
venía caliente de exportar. Por eso «enfrentar» mide antes, después, después y antes, y calcula el ruido entre tandas.
Con «comparar», la reproducción es solo orientativa.

## Qué hay en cada archivo

| Archivo | Para qué |
|---|---|
| `banco.py` | Las órdenes |
| `veredicto.py`, `metas.json` | La regla y las metas |
| `reproduccion.py`, `reparto.py` | Fluidez, imágenes y en qué se va el procesador |
| `exportacion.py`, `cuadros.py` | Velocidad de exportación y control cuadro a cuadro |
| `copia.py` | Ensayo de copiar sin convertir |
| `ensayos/` | Cambios que se prueban en memoria antes de programarlos; el de los radares queda de ejemplo |
| `proyecto.py`, `tobby.py` | La copia desechable y el control de Tobby |
| `resultados/` | Solo se guardan en git las bases; las imágenes de referencia, no |
