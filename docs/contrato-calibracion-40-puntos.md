# Contrato de calibración Tobby v2 · 40 puntos

**Identificador:** `tobby-football-landmarks-v2-40`

El contrato amplía las 32 referencias legacy sin renumerarlas. Los modelos
`small-v2-384` y `w18-512` de la app (refuerzo v2, 19 de diciembre de 2026) ya
declaran los 40 canales; los anteriores (legacy32) solo tenían 1–32.

## Puntos añadidos

| Número | Identidad | Coordenada en una cancha `largo × ancho` |
| ---: | --- | --- |
| 33 | Prolongación del frente del área izquierda sobre la banda superior | `(16,5, 0)` |
| 34 | Prolongación del extremo izquierdo del círculo sobre la banda superior | `(largo/2 − 9,15, 0)` |
| 35 | Prolongación del extremo derecho del círculo sobre la banda superior | `(largo/2 + 9,15, 0)` |
| 36 | Prolongación del frente del área derecha sobre la banda superior | `(largo − 16,5, 0)` |
| 37 | Prolongación del frente del área izquierda sobre la banda inferior | `(16,5, ancho)` |
| 38 | Prolongación del extremo izquierdo del círculo sobre la banda inferior | `(largo/2 − 9,15, ancho)` |
| 39 | Prolongación del extremo derecho del círculo sobre la banda inferior | `(largo/2 + 9,15, ancho)` |
| 40 | Prolongación del frente del área derecha sobre la banda inferior | `(largo − 16,5, ancho)` |

Los puntos son simétricos al girar 180°: `33↔40`, `34↔39`, `35↔38` y
`36↔37`. Son puntos virtuales derivados de líneas visibles: al corregirlos se
ubican sobre la banda proyectando el frente del área o el extremo del círculo.
El giro no depende del índice: se resuelve por coordenada métrica.

## Label Studio

Proyecto: **Puntos de la cancha Tobby (40)**.

- 74 cuadros migrados desde el proyecto legacy.
- 37 correcciones preservadas exactamente.
- 37 tareas pendientes al crear el contrato.
- Los puntos 33–40 se muestran en amarillo en `referencia-40-extensiones.png`.
- Se marca únicamente una referencia realmente visible. No se proyectan ni se
  inventan puntos fuera del cuadro.

La base se respaldó antes de migrar en
`label_studio.antes-v2-40-2026-12-17.sqlite3`. El script
`migrar_proyecto_40.py` es idempotente y permite incorporar tareas legacy
nuevas sin duplicarlas.

## Regla para entrenamiento

Las anotaciones de 40 puntos no convierten automáticamente los pesos actuales
en modelos de 40 canales. Antes de entrenar se debe:

1. exportar el proyecto corregido;
2. reservar partidos completos para examen;
3. generar mapas de calor de 40 canales con máscara para puntos no visibles;
4. entrenar small-v2 y W18 con el mismo orden;
5. exportar manifiestos y ONNX versionados;
6. comparar contra el modelo legacy32 sin usar el examen para entrenar.
