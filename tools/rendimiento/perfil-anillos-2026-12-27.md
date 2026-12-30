# Recording 9 · 27 de diciembre de 2026

Prueba Beta, copia temporal, Ryzen 5 3500U enchufado, aplicación optimizada.
Vídeo de 33,813 s, 1280 × 720 a 50 fps, 1691 cuadros. FFmpeg usó h264_amf
en modo speed a 7 488 000 bits/s, sin pista de audio. El dibujo cubre el clip.

Tres repeticiones por escenario. El tramo de 4 s dio 5,5 s de mediana
(36 cuadros/s, dispersión 7,6 %). El clip completo dio 29,4 s de mediana
(57 cuadros/s, dispersión 6,6 %). El valor anterior de 28,47 s cae dentro
de esa variación. No se cambió el motor entre ambas mediciones.

| Clip completo | Esperar vídeo | Dibujar | Leer GPU | Enviar y esperar al codificador |
|---|---:|---:|---:|---:|
| 1 | 30 % | 26 % | 16 % | 29 % |
| 2 | 32 % | 25 % | 16 % | 27 % |
| 3 | 47 % | 25 % | 16 % | 13 % |

Los porcentajes están redondeados y corresponden a esperas del frontend.
Las tareas nativas se solapan. No equivalen a utilización de CPU o GPU.
La siguiente prueba debería separar la espera de decodificación del transporte
desde Rust antes de cambiar el tamaño de los búferes.

La última salida completa coincidió con la referencia reintento-release.
SHA-256 de ambos MP4

    19363B681831C0A8645ED3C6554FB54CD1DEDF44292FC18F87C945230726756E

Se vieron anillos y enlaces en seis muestras de la referencia. El banco
detectó trazos en los cuadros 169, 507, 845, 1183 y 1521 y coincidencia
en color. La detección de cambios locales por sí sola no identifica formas
ni garantiza que la geometría del seguimiento sea correcta.

Resumen recuperado de la consola. El primer guardado JSON falló al serializar
un booleano NumPy. La ejecución de verificación posterior es independiente.
