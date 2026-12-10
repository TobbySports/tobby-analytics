# Comunicación: ¿le faltan a Tobby las salas remotas de Nexus? · 26 de noviembre de 2026

Revisión hecha para comprobar la frase «faltan cuentas y salas remotas» de [cobertura-frente-a-metrica-2026-11-16.md](cobertura-frente-a-metrica-2026-11-16.md). Fuentes: el código reconstruido de Nexus de escritorio (`metrica-nexus-research/reconstructed`), la librería `@metrica-sports/metrica-comm` (`dist-electron`), la app Android 1.2.0 (`extraction/nexus-mobile-android`), el `app.asar` instalado y el código actual de Tobby. Complementa a [estudio-comunicacion-metrica-mobile.md](estudio-comunicacion-metrica-mobile.md) y [nexus-mobile-estudio-2026-11-12.md](nexus-mobile-estudio-2026-11-12.md).

## Conclusión

**Nexus no tiene salas remotas.** La frase del documento de cobertura era incorrecta, y yo la repetí. Lo comprobado hoy:

| Comprobación | Resultado |
|---|---|
| Clases de `metrica-comm` | Solo `lib/local/*`: `LocalHost`, `LocalGuest`, `LocalRoomListing` y su señalización. `Host`, `Guest`, `Room` y `RoomMember` son clases base (`RoomMember` = nombre + conexión). No hay ninguna implementación remota ni en la versión de escritorio ni en la móvil |
| Servidores STUN/TURN | Ninguna dirección `stun:` o `turn:` ni `iceServers` en el escritorio, en la app móvil ni en la librería |
| WebSocket remoto | La única URL `ws://` es `ws://localhost` (reproductor interno) |
| Llamadas a la nube de Metrica | Solo tres, iguales en el escritorio, en el móvil y en el `app.asar` instalado (que es el mismo archivo que el extraído: 150.648.298 bytes, 8 de septiembre): `POST /auth/metrica-play-3/login`, `POST /auth/metrica-play-3/refresh` y `POST /computers` |
| Otros dominios | `cloud.`, `getplay.`, `downloads.`, `cdn.` y `www.metrica-sports.com` son enlaces web (cuenta, planes, descargas, ayuda) o recursos; no transportan datos del análisis |

**Las «cuentas» sí existen, pero para la licencia, no para compartir:**

- `auth.service.ts` inicia sesión contra Metrica y renueva el token.
- `api-computers.utils.ts` registra el equipo (`computer_id`, `computer_info`, `version: 3`): es el control de equipos por licencia.
- `license.service.ts` saca de la cuenta las **organizaciones** y las funciones pagas (`ProtectedFeature`: tracking de jugadores y de campo, keyframes de campo, datos automáticos, presets propios y grabación) con fecha de vencimiento; si no hay acceso, abre la ventana de mejora de plan.
- En la comunicación, la cuenta solo aporta `organizationIds`: el celular y la PC tienen que compartir una organización (y versión de protocolo compatible). Esos ids viajan **en claro** en el anuncio UDP.

Es decir: dos personas con Nexus solo comparten si están **en la misma red local**. Desde lugares distintos no hay forma integrada.

## Qué le falta de verdad a Tobby frente a Nexus (todo dentro de la red local)

| Función de Nexus | Nexus | Tobby hoy (`communication.rs`, 638 líneas) | Falta |
|---|---|---|---|
| **Cliente en el celular** | App Nexus Mobile (Android/iOS) | **No existe.** El protocolo dice «pensada para las apps propias de iOS y Android», pero no hay app ni página | **Es la falta principal:** sin cliente, la sala no la usa nadie |
| Encontrar la PC | Anuncio UDP multicast cada 5 s; el celular se une solo | Dirección y código a mano | Anuncio automático (sin datos sensibles) o QR con dirección + código |
| Acceso | Misma organización + versión | Código aleatorio de 12 caracteres | Nada (Tobby es más seguro); faltaría recordar el dispositivo |
| Clips al celular | MP4 enviado **mientras se exporta**, con archivo de traza; reenvío a celulares que estaban desconectados | MP4 **ya terminado**, por partes de 256 KB, el cliente lo pide y retoma por offset | Envío a dispositivos «pendientes» al reconectar; enviar mientras se exporta es opcional |
| Datos de codificación en vivo | En los **dos sentidos**: envío inicial completo + cambios, sin eco (ids de transacción), gana el más nuevo; solo códigos «transmitibles» | Solo de ida: avisos `coding-event` | Sincronización de ida y vuelta, para codificar desde el celular |
| Video en vivo | HLS por HTTP desde la PC | JPEG de la vista previa por la sala (`TBBLIVE\0`) | HLS con FFmpeg, si se quiere video fluido con audio |
| Reconexión | Espera 60 s antes de dar por perdido al celular; un dispositivo = una conexión | La sala da por cerrada la conexión al cortarse | Ventana de gracia y conexión única por dispositivo |
| Control de flujo | Espera si hay más de 10 MB en cola | Canal de difusión de 64 plazas; los mensajes atrasados se descartan | Canal aparte para cuadros Live (hallazgo de la revisión de hoy) |

Problemas de la sala actual que salieron en la revisión de código de hoy (por confirmar): las conexiones sin emparejar en `0.0.0.0` aceptan mensajes de hasta 64 MiB; cada cuadro Live viaja como array JSON a un comando síncrono; un error pasajero de IPC da la sala por cerrada.

## Si se quiere compartir por internet (algo que Nexus no tiene)

Sería una ventaja de Tobby, no una paridad. Opciones, de menos a más trabajo:

| Opción | Cómo | Pros | Contras |
|---|---|---|---|
| **Red virtual** (Tailscale, ZeroTier) | El usuario une la PC y el celular a una red privada; la sala de Tobby funciona igual | Sin código nuevo; cifrado de extremo a extremo | Cada usuario instala y configura otra app; el multicast solo pasa con ZeroTier |
| **Relevo propio** (`backend/`, hoy un `axum` con solo `/health`) | La PC y el celular se conectan por WebSocket con TLS a un servidor; el código de sala une a los dos y el servidor reenvía | Reutiliza el protocolo actual casi entero; funciona con datos móviles | Servidor que mantener y pagar; el tráfico de clips pasa por él (ancho de banda) |
| **WebRTC con STUN/TURN** | Conexión directa entre PC y celular, con el servidor solo para presentarse; TURN cuando no hay camino directo | Menos tráfico por el servidor | Mucho más complejo; dependencia nativa en Rust; TURN igual cuesta ancho de banda |

Cualquiera de las tres necesita primero el **cliente**. Si el objetivo es igualar a Nexus, nada de esto hace falta.

## Recomendación

1. Corregir en el documento de cobertura «faltan cuentas/salas remotas»: Nexus solo tiene red local; las cuentas son de licencia.
2. Lo que de verdad falta para igualar a Nexus es **el cliente del celular**. Lo más barato es una página web servida por la propia PC (el estudio del 12/11 ya lo proponía): el navegador del celular trae WebSocket y reproductor de video, y evita los ~100 MB de piezas nativas de Nexus Mobile.
3. Después: descubrimiento o QR, sincronización de codificación en los dos sentidos y reenvío a dispositivos pendientes.
4. Lo remoto solo si los usuarios lo piden; empezar probando con Tailscale antes de escribir un relevo.

## Implementado · 26 de noviembre (sin la app del celular, que viene después)

Código propio de Tobby; no usa ni copia las librerías de Metrica (`metrica-comm`, `metrica-media`). El protocolo completo (versión 2) está al principio de `desktop/src-tauri/src/services/communication.rs`.

| Qué | Cómo quedó | Dónde |
|---|---|---|
| Encontrar la PC sola | Anuncio UDP multicast `239.255.84.66:47684` cada 5 s por cada IPv4 de la PC (TTL 1), con id de sala, nombre del equipo y puerto; **sin el código**. Al cerrar, `tobby-room-closed` | `communication.rs` (`announce`) |
| Emparejar | La primera vez con el código; la sala da una ficha que se guarda en `celulares-de-confianza.json` (datos de la app) y las siguientes veces el celular entra solo. «Olvidar celulares» en el panel. 5 intentos fallidos por dirección = un minuto rechazada. Mensajes de más de 1 MB cortan la conexión, también antes de emparejar | `communication.rs` (`pair`), panel |
| Reconexión | Un dispositivo, una conexión (la nueva reemplaza a la vieja sin avisar «desconectado»). Un corte espera 60 s; recién entonces «usuario desconectado». Al volver recibe el vivo en curso y los clips que no confirmó (`clips-received`) | `communication.rs`, `communication.service.ts` |
| Clips | Igual que antes (MP4 terminado, por partes, retomando por offset), ahora sin frenar los demás mensajes durante la descarga, con reenvío al reconectar, y «Compartir al móvil» habilitado también si el celular está esperando volver | `communication.rs`, `share-clips.service.ts` |
| Codificación en los dos sentidos | Mientras hay una captura con la sala abierta: envío inicial (`start-data-streaming`) a todos y a cada celular que entra, después solo lo que cambia (`update-data`), la duración cada segundo (`update-timeline`) y `stop-data-streaming` al terminar. Solo los códigos con la casilla nueva «Compartir código con el celular» (el `isStreamable` de la referencia) y lo que cuelga de ellos. Del celular se aceptan solo eventos válidos de esos códigos, gana el `dateUpdate` más nuevo, no entra en Deshacer y no se le devuelve el eco | `coding-stream.service.ts`, `code-settings.component.ts` |
| Video en vivo con sonido | Con «Compartir Live» activo, la grabación sale con el mismo codificado al MP4 y a una lista HLS fMP4 (muxer `tee`, sin codificar dos veces), servida por un HTTP propio en `/live/<ficha aleatoria>/live.m3u8`; la carpeta se borra al terminar y al arrancar la app | `live_recorder.rs`, `communication.rs` (`serve_http`) |
| Vista previa | Rust toma el JPEG del grabador directamente (ya no viaja como array JSON por la app) y cada celular recibe siempre el último cuadro | `communication.rs` (`live_start`) |

Errores de la revisión de código que quedaron corregidos: cuadros Live como array JSON a un comando síncrono; cuadros y control en el mismo canal de 64 plazas; un error pasajero de IPC daba la sala por cerrada; `_waitFor` de compartir podía colgarse; ffprobe sin `CREATE_NO_WINDOW`; mensajes de 64 MiB aceptados sin emparejar; MP4 temporales de compartir que no se borraban (se borran al cerrar la sala).

Pruebas: `cargo test -p app --lib` 83 aprobadas, 6 ignoradas (hardware); 10 de la sala con conexiones reales (emparejar y ficha, bloqueo por intentos, mensaje enorme, relevo sin eco, reconexión con pendientes y plazo de 60 s, archivo por partes intercalado, último cuadro, HLS con ficha y nombres válidos, anuncio multicast real) y 2 del codificador (una con FFmpeg real que escribe MP4 + HLS). `ng test` 884 aprobadas; `ng build` compila con los avisos de tamaño de siempre.

**Sin probar:** con un celular real (no hay app todavía), en la ventana de la app, la reproducción del HLS en Safari/hls.js, y la captura compartida con cámara, URL o RTMP reales (esas pruebas de Rust siguen ignoradas por necesitar hardware).

### Arreglos tras la revisión con open-code-review (26 de noviembre, más tarde)

- Sala (Rust): cada envío y la respuesta HTTP tienen 20 s de tiempo límite; latido con Ping cada 15 s y corte a los 45 s sin respuesta (un celular que perdió el wifi deja de figurar conectado y empieza la espera de 60 s); a lo sumo 32 conexiones de celulares y 16 de video; 3 intentos de emparejar a la vez por dirección y el bloqueo se vuelve a mirar antes de comparar el código; `video_start` y la lista de direcciones (que resuelve el nombre del equipo) corren fuera del hilo de la app; un error al leer un archivo manda `file-error` en vez de `file-end`; «Olvidar celulares» también corta a los conectados; los clientes sin `deviceId` ya no se guardan como de confianza (ficha vacía); el hilo de vista previa termina solo si la fuente lleva 5 s cerrada.
- Grabador: la lista HLS ahora es deslizante (últimos 10 min, 300 segmentos de 2 s, `delete_segments`): ya no ocupa en `%TEMP%` lo mismo que el MP4; la ruta absoluta se resuelve antes de crear la carpeta y un candado envenenado ya no deja el codificador suelto.
- Codificación en vivo (Angular): todo cambio de este equipo lleva `dateUpdate` de ahora (`CodingElementsService.save`), así «gana el más nuevo» protege lo editado en la PC; del celular se exige una fecha válida y no más de 5 min en el futuro, y tiempos dentro de la captura (+60 s); solo etiquetas de los grupos transmitidos e ids de evento con forma válida; se conservan las demás claves de las notas; envío inicial y cambios en lotes de 500 y, si uno falla, al segundo siguiente se manda todo de nuevo; a lo sumo 20 mensajes por segundo por celular; al parar sale lo pendiente antes de `stop-data-streaming`; `stop()` de la captura espera el anuncio del video antes de retirarlo.

Pruebas: Rust 86 aprobadas (6 ignoradas por hardware), entre ellas las nuevas de latido, intentos en paralelo, olvidar y anónimos; Angular 888 aprobadas (una prueba de animación GSAP falló una vez por tiempo y pasó al repetirla, como ya estaba documentado); `ng build` compila.

### Video compartido: captura entera (decisión del 26 de noviembre)

Se volvió atrás la ventana de 10 min: en fútbol el uso principal es el descanso, cuando el cuerpo técnico revisa en el celular las jugadas de todo el primer tiempo (los eventos llegan desde el minuto 0 y sin video detrás parecería un fallo). Como la referencia (que deja su HLS junto a la captura y lo borra al terminar):

- La lista HLS guarda la captura entera (`hls_list_size=0`, `hls_playlist_type=event`).
- La carpeta va **junto al MP4**, con nombre `.tobby-hls-<aleatorio>`, en el disco que eligió el usuario. Se anota en `%TEMP%\tobby-live-hls\en-uso.txt`; se borra al terminar la captura y, si la app se cerró a mitad, al arrancar (solo carpetas anotadas con ese prefijo).
- Al empezar a grabar se mira el espacio libre de ese disco (`live_disk_free`, Windows) y, si no alcanza para 2 h (MP4, y el doble con el video compartido), se avisa sin impedir grabar.

Pruebas: Rust 87 aprobadas (6 ignoradas); Angular 887 de 889 en la corrida completa: fallaron las 2 pruebas de animación GSAP por tiempo, que pasan aisladas (ya conocido). `ng build` compila.
