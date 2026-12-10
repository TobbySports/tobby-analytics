# Informe objetivo de calibración de cancha

**Fecha:** 29 de noviembre de 2026  
**Proyecto:** Tobby Analytics  
**Objetivo:** sustituir la comparación interna con Metrica por un banco propio,
medible y repetible contra geometría conocida.

## Veredicto ejecutivo

La calibración de Tobby **ya es sólida para cámaras tácticas amplias**, pero
**todavía no tiene paridad funcional demostrada en cámaras TV ni en cámara
propia**.

De diez puertas de aprobación, pasan cinco y fallan cinco. El error geométrico
es bueno cuando el sistema encuentra una solución: mediana de **0,373 m** y P95
de **1,084 m**. Sin embargo:

- existe **un falso aceptado** con 2,224 m de error que el sistema marcó como
  confiable;
- solo **14 de 40** cuadros TV aleatorios fueron aceptados;
- solo **5 de 8** cuadros de cámara propia fueron aceptados;
- no se conserva el video original de cámara propia para medir continuidad;
- el ensayo 4K usa un clip reescalado, no una fuente 4K nativa;
- 210,7 MiB es el pico del motor aislado, no el consumo de la aplicación
  completa en un equipo de 4 GB.

Por tanto, el estado correcto es:

| Escenario | Estado |
| --- | --- |
| Táctica amplia | Apta para beta y corrección manual |
| TV con vista amplia seleccionada | Funciona, pero no generaliza de forma suficiente |
| TV aleatoria, zoom o primeros planos | Requiere mejora del modelo y rechazo por incertidumbre |
| Cámara propia | Parcial; falta video temporal y más entrenamiento |
| 1080p DirectML | Verificado |
| 4K reescalado DirectML | Verificado para resolución/memoria, no para detalle 4K nativo |
| Equipo completo de 4 GB | No certificado |

## Banco utilizado

El banco combina tres niveles que miden cosas diferentes.

### 1. Verdad geométrica por cuadro

- 84 cuadros anotados.
- 64 cuadros de validación/prueba COCO separados por fuente.
- 20 cuadros propios con corrección manual.
- Error calculado en metros después de obtener la homografía.
- Se considera geométricamente bueno un resultado con error ≤ 1,5 m.

### 2. Cobertura en videos no seleccionados cuadro por cuadro

- 40 cuadros de cámara táctica.
- 40 cuadros de realización TV.
- 8 cuadros de cámara propia.
- Ocho instantes repartidos en cada video, no solamente tomas favorables.
- La clasificación se hizo por contenido. `mancity-chelsea-tactica` se trata
  como TV porque contiene realización televisiva, primeros planos y tomas
  detrás del arco.

### 3. Clips temporales `release`

- Inferencia small-v2, refinamiento W18, anclas, flujo óptico, redetección,
  reconciliación y suavizado reales.
- Muestreo de 12,5 fps.
- DirectML GPU 0.
- Conteo de anclas, candidatos, propagados y huecos.
- Un negativo deliberado donde no debe dibujarse una cancha.

## Resultados contra verdad

| Conjunto | Cuadros | Medidos | Confiables | Media | P50 | P95 | Máximo | Sin solución |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Total | 84 | 79 | 75 | 0,453 m | 0,373 m | 1,084 m | 2,224 m | 5 |
| COCO test | 32 | 32 | 31 | 0,500 m | 0,430 m | 0,709 m | 1,663 m | 0 |
| COCO valid | 32 | 32 | 31 | 0,445 m | 0,316 m | 0,623 m | 2,224 m | 0 |
| Propios train | 14 | 10 | 9 | 0,410 m | 0,278 m | 0,959 m | 1,084 m | 4 |
| Propios valid | 6 | 5 | 4 | 0,293 m | 0,298 m | 0,322 m | 0,385 m | 1 |

De las 79 soluciones medibles, 77 quedaron dentro de 1,5 m. Hubo:

- **1 falso aceptado**: error > 1,5 m declarado confiable;
- **3 falsos rechazados**: error ≤ 1,5 m ocultado por prudencia;
- **5 cuadros sin homografía**, todos rechazados en vez de dibujar una cancha
  inventada.

El falso aceptado es
`0bfacc_1_7_png.rf.e72282eea84931af40c89e6bf5d2f55e.jpg`. Presenta una vista
amplia del centro, 11 correspondencias, coherencia 1,0 y cobertura 0,977, pero
termina con 2,224 m de error. Esto demuestra que coherencia y cobertura por sí
solas no calibran correctamente la confianza.

## Cobertura por tipo de cámara

| Tipo | Cuadros | Aceptados | Tasa | Puntos consistentes medios | Coherencia | Cobertura |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Táctica | 40 | 39 | **97,5 %** | 13,225 | 0,899 | 0,934 |
| TV | 40 | 14 | **35,0 %** | 3,700 | 0,532 | 0,432 |
| Cámara propia | 8 | 5 | **62,5 %** | 6,250 | 0,713 | 0,670 |

Cobertura por video:

| Video | Aceptados |
| --- | ---: |
| Bayern–Arsenal táctica | 8/8 |
| Fenerbahce–Slavia táctica | 8/8 |
| Napoli–Como táctica | 8/8 |
| España–Argentina táctica | 8/8 |
| Tottenham–Watford táctica | 7/8 |
| Real Madrid–Villarreal TV | 6/8 |
| Colombia Sub-17 | 3/8 |
| Nacional–Rosario TV | 3/8 |
| Real Madrid–América TV | 2/8 |
| Manchester City–Chelsea TV | 0/8 |
| M5 cámara propia | 5/8 |

La diferencia entre táctica y TV es demasiado grande para atribuirla a azar.
El modelo actual aprendió principalmente vistas amplias y completas. Zooms,
geometría parcial, cambios de realización y tomas detrás del arco necesitan
más ejemplos y una mejor estimación de incertidumbre.

## Pruebas temporales reales

| Clip | Resolución | Duración | Anclas | Propagados | Huecos | Tiempo |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| PSG–Barcelona táctica | 1080p | 20 s | 10 | 240 | 0 | 17,3 s |
| Bayern–Arsenal táctica | 1080p | 10 s | 5 | 120 | 0 | 6,7 s |
| Real Madrid–Villarreal TV | 1080p | 10 s | 5 | 119 | 0 | 7,8 s |
| Bayern–Arsenal reescalado | 4K | 5 s | 3 | 60 | 0 | 6,7 s |
| Manchester City–Chelsea, detrás del arco | 1080p | 10 s | 0 | 0 | 62 | 42,0 s |

Los cuatro clips que debían calibrarse terminaron sin huecos. El negativo
produjo 63 candidatos, pero cero anclas confirmadas: el rechazo visual es
correcto. Su tiempo de 42 s revela, no obstante, trabajo de inferencia
desperdiciado en un tramo que finalmente no tiene solución.

El clip 4K alcanzó 210,7 MiB de memoria residente en el proceso de prueba. La
fuente fue reescalada desde 1080p; por tanto, comprueba el camino de
decodificación y el consumo, no la precisión con detalle 4K nativo.

## Puertas de aprobación

| Puerta | Umbral | Resultado | Estado |
| --- | --- | ---: | --- |
| Error estático P95 | ≤ 1,5 m | 1,084 m | **PASS** |
| Falsos aceptados | 0 | 1 | **FAIL** |
| Cobertura estática | ≥ 90 % | 89,3 % | **FAIL** |
| Cobertura táctica aleatoria | ≥ 95 % | 97,5 % | **PASS** |
| Cobertura TV aleatoria | ≥ 80 % | 35,0 % | **FAIL** |
| Cobertura cámara propia | ≥ 75 % | 62,5 % | **FAIL** |
| Huecos en clips aceptados | 0 | 0 en 4/4 | **PASS** |
| Rechazo del negativo | Sin anclas | 0 anclas | **PASS** |
| Memoria del motor 4K | ≤ 512 MiB | 210,7 MiB | **PASS** |
| Clip temporal de cámara propia | Obligatorio | No disponible | **FAIL** |

## Prioridades derivadas

### P0 — impedir el falso aceptado

No conviene simplemente aumentar el umbral de coherencia: el caso problemático
tiene coherencia 1,0. La puerta debe incorporar evidencia independiente:

1. medir acuerdo entre small-v2 y W18 sobre puntos proyectados;
2. comprobar alineación con segmentos blancos no usados para estimar la
   homografía;
3. rechazar o enviar a corrección manual cuando ambos modelos sean coherentes
   internamente pero difieran en metros;
4. mantener las anclas manuales por encima de cualquier nueva detección.

### P0 — mejorar generalización TV

Incorporar al entrenamiento y a un examen reservado:

- tomas con solo media cancha;
- paneos y zooms televisivos;
- tiros de esquina y vistas detrás del arco;
- repeticiones y cortes;
- marcadores, publicidad y oclusiones;
- vistas donde solo hay entre cuatro y ocho referencias visibles.

El objetivo mínimo antes de declarar cobertura TV es 32/40 cuadros aceptados
sin aumentar falsos positivos.

### P1 — cámara propia

Recuperar o volver a obtener el video M5 original, reservar segmentos sin usar
para entrenamiento y ejecutar al menos:

- tres clips de 30 s;
- paneo lento, paneo rápido y zoom;
- una corrección manual propagada hacia delante y atrás;
- un corte o pérdida que obligue a redetectar.

### P1 — rendimiento negativo

El negativo tardó 42 s para 10 s. Conviene abortar antes el refinamiento W18
cuando small-v2 no reúne una distribución mínima de referencias, y espaciar las
redetecciones mientras la toma siga siendo claramente no calibrable.

### P2 — banco de hardware

Falta medir la aplicación completa, no solo el motor:

- PC real de 4 GB;
- CPU sin DirectML;
- 4K nativo;
- reproducción, calibración y visualizaciones 3D simultáneas;
- exportación y lienzo usando exactamente la misma proyección.

## Reproducción del informe

El resumidor permanente está en
`tools/field-calibration-qa/summarize.py`. No entrena ni modifica etiquetas.

Desde la raíz de `tobby-analytics`:

```powershell
python tools\field-calibration-qa\summarize.py `
  --truth "C:\Users\eyner\Documents\Pruebas detectores Tobby\cancha\prueba-calibracion\con-verdad.json" `
  --videos "C:\Users\eyner\Documents\Pruebas detectores Tobby\cancha\prueba-calibracion\resultados.json" `
  --temporal tools\field-calibration-qa\temporal-results-2026-11-29.json `
  --output tools\field-calibration-qa\benchmark-summary-2026-11-29.json
```

Archivos producidos o conservados:

- `tools/field-calibration-qa/benchmark-summary-2026-11-29.json`: resumen
  calculado y puertas de aprobación;
- `tools/field-calibration-qa/temporal-results-2026-11-29.json`: evidencia de
  clips `release`;
- este documento: interpretación, limitaciones y prioridades.

## Conclusión

El banco propio es una alternativa más rigurosa que intentar igualar a Metrica
visualmente: mide Tobby contra la cancha real y puede detectar también errores
que otra aplicación pudiera compartir.

Hoy demuestra que el núcleo matemático, la propagación, la cámara 3D, 1080p y
el camino 4K funcionan. También demuestra que la cobertura automática TV y de
cámara propia todavía no alcanza el nivel exigido. Hasta corregir el falso
aceptado y superar las puertas TV/propia, Tobby debe conservar la corrección
manual como parte normal del flujo y no declarar paridad total.
