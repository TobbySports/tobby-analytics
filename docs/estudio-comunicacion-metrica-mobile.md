# Cómo se comunican Metrica Nexus y Nexus Mobile

Estudio del código reconstruido de Metrica (`metrica-nexus-research/reconstructed`), de la app Android extraída (`extraction/nexus-mobile-android`) y de las fuentes de la librería de escritorio, recuperadas del mapa de código (`app-source/app/main.*.js.map`). Es solo una referencia para diseñar lo de Tobby; no se copia código.

## Resumen

- **Un solo código, dos programas.** Nexus (escritorio, Electron) y Nexus Mobile (Android/iOS, Capacitor) salen del mismo proyecto Angular (`metrica-set`). Cada parte decide qué hacer según `Config.isDesktop` o `Config.isMobile`.
- **Solo red local, sin servidor en internet.** El escritorio anuncia una «sala» por UDP multicast; el celular la descubre, se conecta por TCP para negociar y abre una conexión **WebRTC** directa entre los dos.
- **Una librería propia**, `@metrica-sports/metrica-comm`, con dos versiones: `dist-electron` (Node: `dgram`, `net` y `@roamhq/wrtc`) y `dist-capacitor` (complementos nativos del celular).
- **Tres canales** dentro de la conexión: `auth` (autorización), `sharing` (clips) y `streaming` (análisis en vivo).
- **Papeles fijos:** el escritorio siempre es el anfitrión (*«for now, only desktop will can be the server»*); el celular siempre es el invitado.

```
 ESCRITORIO (anfitrión)                                CELULAR (invitado)
 ─────────────────────                                 ──────────────────
 1. Activar conexión → crea sala
    (id aleatorio, nombre del equipo,
     servidor TCP en un puerto 51153–52152)
 2. Cada 5 s, por cada interfaz IPv4:   ── UDP multicast ──▶  3. Escucha 239.255.255.250:63416
    {METRICA_SERVER_BROADCAST, sala,                            y arma la lista de salas.
     puerto TCP, organizaciones, versión}                       Si no cumple versión/organización,
                                                                pide actualizar y no se une.
                                         ◀── TCP (JSON + \x1E) ── 4. Se une sola: abre TCP, crea los
                                              {offer, deviceId,      3 canales, manda la oferta con
                                               metadata}             su id, nombre y lo pendiente.
 5. Crea la conexión WebRTC, responde  ── TCP ──▶ {answer}
    y se intercambian candidatos       ◀─ TCP ─▶ {candidate}
 6. Se abre WebRTC (cifrado DTLS) ══════════════════════════  7. Al abrirse un canal, cierra el TCP.
 8. Canal auth: compara versión y organizaciones
    ── {authentication-success | -failure} ─▶
 9. sharing: clips MP4 mientras se codifican ═════════════▶  10. Arma el archivo y crea la secuencia
 11. streaming: datos de codificación   ◀════════════════▶  12. Aplica cambios y devuelve los suyos
     + URL HLS del video en vivo ── (HTTP aparte) ──────▶      Reproduce el video desde esa URL
```

## 1. Descubrimiento: UDP multicast

| Dato | Valor |
|---|---|
| Dirección y puerto | `239.255.255.250:63416` (la dirección de SSDP, con otro puerto) |
| Quién envía | El escritorio, por **cada interfaz IPv4**: `setMulticastInterface`, `setBroadcast`, TTL 128 |
| Cada cuánto | 5 s (`ROOM_KEEP_ALIVE_INTERVAL`) |
| Mensaje | JSON `{messageType: "METRICA_SERVER_BROADCAST", roomId, roomName, signallingPort, creationDate, metadata}` |
| `metadata` de la sala | `{organizationIds, protocolVersion: "1.0.0"}` |
| Al cerrar | `{messageType: "METRICA_SERVER_DESTROY", roomId}` |
| Quién escucha | El celular, con un socket por interfaz unido al grupo (`addMembership`), en el puerto 63416 y con `reuseAddr` |
| Caducidad | Una sala que no se anuncia en 60 s se quita (`LOCAL_ROOM_EXPIRY_TIME_MS`), revisando cada 60 s |
| Dirección del anfitrión | La **IP de origen del paquete UDP**, que se guarda como `signallingServerIp` |

Detalles:

- El nombre de la sala es el nombre del equipo (`window.device.getDeviceName()`); el id es un `crypto.randomUUID()` nuevo **cada vez** que se activa la conexión.
- El celular **se une solo** a toda sala nueva que pase el filtro (`_onAvailableRoomsChange$`). No hay pantalla para elegir sala.
- Si a los 60 s de empezar a escuchar no apareció ninguna sala, se avisa (`roomDiscoveryTimeout$`) y se descartan datos pendientes de salas que no volvieron.

## 2. Señalización: TCP

- Cada sala tiene **su propio servidor TCP**, en el primer puerto libre de 51153 a 52152. Sin puertos libres, la sala no se crea (error 429).
- Formato: JSON en texto, cada mensaje terminado en `\x1E` (separador de registros ASCII). Hay una constante `\x04` (fin de transmisión) que no se usa.
- Los comandos de cada sala se atienden **en orden**, de a uno (cola por sala).
- Mensajes:

| Dirección | Mensaje |
|---|---|
| Celular → escritorio | `{type: "offer", deviceId, metadata, offer}` |
| Escritorio → celular | `{type: "answer", answer}` |
| Ambos | `{type: "candidate", candidate}` |

- Socket del lado del escritorio: tiempo de espera de 5 min y *keep-alive* cada 10 s.
- El `metadata` de la oferta (`clientMetadata`) es `{protocolVersion, organizationIds, nickName: nombre del celular, data: {sharing: {pendientes…}}}`.
- Cuando se abre el primer canal WebRTC, el celular **cierra el TCP** (`guest.endSignalling()`): la señalización solo sirve para arrancar.

## 3. La conexión WebRTC

- **Quién ofrece:** el celular crea la conexión, los tres canales de datos (`auth`, `sharing`, `streaming`; configuración por defecto, es decir, ordenados y confiables) y la oferta.
- **Quién responde:** el escritorio crea su conexión al recibir la oferta (`createWebRTCConnection`), arma la respuesta y la manda por TCP.
- **Sin STUN ni TURN:** `new RTCPeerConnection()` sin servidores ICE. Solo funciona dentro de la misma red local.
- **Cifrado:** el de WebRTC (DTLS). Es lo único cifrado del sistema.
- **Tiempo límite:** si a los 60 s no se abrió ningún canal, el escritorio cierra la conexión.
- **Un dispositivo, una conexión:** si llega otra conexión del mismo `deviceId`, al quedar `connected` el escritorio descarta las anteriores y no repite el aviso de «usuario conectado».
- **Al caerse** (`disconnected`, `closed`, `failed`): el escritorio cierra la conexión y **espera 60 s** antes de quitarla de la lista y avisar «usuario desconectado», para seguir aceptando envíos si vuelve enseguida.
- **Control de flujo:** antes de cada envío, si hay más de **10 MB** en cola (`bufferedAmountLowThreshold = 262144 × 40`), espera el evento `bufferedamountlow`.
- **Formato de mensajes:** texto JSON `{command, metadata}`, o binario (`ArrayBuffer`) para los pedazos de archivo.

## 4. Autorización (canal `auth`)

1. El escritorio recibe el canal `auth` y compara su metadata con la que trajo la oferta.
2. `isAuthOk`: la versión del escritorio debe cumplir `^<versión del celular>` (semver) **y** compartir al menos una organización (`organizationIds` de la licencia).
3. Responde `{command: "authentication-success"}` o `"authentication-failure"`. Si falla, cierra la conexión.
4. El celular espera esa respuesta; si falla, borra la sala de su lista.
5. Antes, al descubrir la sala, el celular ya hace la misma comprobación con la metadata del anuncio UDP. Si no cumple, muestra «Mobile no compatible con el escritorio» (pedido de actualización).

No hay código de emparejamiento ni contraseña: alcanza con estar en la misma red y en la misma organización.

## 5. Compartir clips (canal `sharing`)

Solo va del escritorio al celular: el escritorio ignora lo que llega por este canal.

### Qué se manda

- Secuencias elegidas («Compartir a Nexus Mobile»). Las carpetas todavía no se admiten (*«Container elements are not supported for sharing yet»*).
- El **video exportado a MP4** con los ajustes de compartir (por defecto: video y dibujos, H.264, yuv420p, tamaño y cuadros del más repetido, calidad media, 20 Mb/s, **sin audio**, sin descripción del clip).
- Los **datos de la secuencia** (nombre, notas, etiquetas, tiempos). De los dibujos solo va el del video base: los demás ya están dibujados dentro del MP4.

### Cómo viaja el video: se envía mientras se codifica

El exportador no escribe directo al archivo final: cada operación del codificador sobre el MP4 (escribir, saltar a una posición, terminar) se **redirige** y se manda en el acto. Así el celular arma el mismo archivo, con los mismos saltos, sin esperar a que termine la exportación.

| Comando | Cuándo | Datos |
|---|---|---|
| `start-transfer` | Al empezar | `recordId`, lista de elementos |
| `progress` | Avance de la exportación | `progress`, elemento |
| `start-file-transfer` | Primer dato de cada secuencia | elemento |
| *(binario)* | Cada escritura | pedazo de archivo |
| `seek-file` | Cada salto del codificador | `offset`, `whence`, posición en la traza, número de operación |
| `end-file-transfer` | Fin de cada secuencia | elemento |
| `end-transfer` | Fin de todo | `recordId` |
| `error` / `cancel-transfer` | Falla o cancelación de la exportación | elemento |

Formato del binario (`pack`): `[4 bytes: largo del JSON, big-endian][JSON {recordId, elementId, accumulatedTraceFileOffset, operationCount}][pedazo del archivo]`.

### Del lado del celular

1. `start-transfer`: crea (o abre) un **proyecto por sala** en la carpeta `/<id de sala>`, con el nombre del equipo; agrega las secuencias con ids nuevos (`shared-timeline|…`), marcadas «sin video todavía».
2. `start-file-transfer`: abre un archivo `<carpeta>/<fecha>.mp4` (o retoma uno a medias).
3. Cada binario: lo escribe en la posición actual y avanza; `seek-file` cambia la posición.
4. `end-file-transfer`: cierra el archivo, lo lee como media nueva, actualiza la secuencia y agrega el dibujo del video; avisa «transferencia completada».
5. `end-transfer`: borra las secuencias que quedaron sin video y da por terminado el envío.
6. Guarda el estado de cada envío en sus preferencias (`recordTrackerDatasByRecordId`) para retomarlo después.

### Reenvío y retomar transferencias

- El escritorio guarda las operaciones en un **archivo de traza** temporal (`shared-timelines-trace.mp4`). Cada operación ocupa `[1 byte: operación (2 bits) + whence (2 bits)][1 byte: % de avance][4 bytes: largo][8 bytes: offset][datos]`, después de 8 bytes iniciales.
- Cada envío lleva un registro (`SendElementsRecord`) con los dispositivos pendientes y cuánto se escribió de cada archivo.
- **Si un celular estaba desconectado** al empezar el envío, queda «pendiente» y, al volver, se le reenvía todo desde la traza.
- **Si el celular se cortó a mitad**, al reconectarse manda en la oferta (`metadata.data.sharing`) qué elementos le faltan y en qué operación quedó; el escritorio relee la traza **desde esa operación** y sigue (`RedirectOutputFileReader`, en bloques de hasta 40 MB).

## 6. Análisis en vivo (canal `streaming`)

Es para seguir una captura en vivo desde el celular. Funciona en las dos direcciones.

### Cuándo arranca

En el escritorio, cuando hay una **captura en modo transmisión** (`isStreamingMode`) que empezó o está por empezar, y la conexión está activa. Por cada captura se crea un emisor y un receptor. En el celular se crean al llegar el primer mensaje de una secuencia.

### Qué datos viajan

| Comando | Qué hace |
|---|---|
| `start-data-streaming` | Sincronización inicial: códigos, eventos, grupos de etiquetas, etiquetas e importaciones de la secuencia |
| `update-data` | Cada cambio (agregar, modificar, borrar) de esas bases, solo con los elementos afectados; también el largo y el final de la secuencia mientras crece la captura |
| `start-video-streaming` / `stop-video-streaming` | Empieza o termina el video |
| `stop-data-streaming` | Fin: el celular borra la secuencia y sus datos |

- **Solo códigos marcados «transmitibles»** (`options.isStreamable`) y lo que cuelga de ellos.
- **Ambas direcciones:** el celular también tiene emisor, así que lo que se codifica en el celular vuelve al escritorio.
- **Sin eco:** cada lado guarda los ids de transacción de lo que aplicó desde afuera y no los reenvía. Lo aplicado desde afuera no entra en deshacer.
- **Conflictos:** gana el elemento con `dateUpdate` más nuevo.

### El video en vivo no viaja por WebRTC

- La captura del escritorio, en modo transmisión, sirve **HLS por HTTP** desde su propio servidor: `http://<IP>:<puerto libre>/streams/<id>.m3u8`.
- El escritorio manda esa URL; el celular **cambia la IP por la de la sala** (`signallingServerIp`) y la pone como archivo del video de la secuencia.

## 7. Estados, interfaz y ciclo de vida

| Estado (`CommunicationStatus`) | Significa |
|---|---|
| `inactive` | El anfitrión no está iniciado o no hay sala |
| `active` | Hay sala, sin celulares |
| `connected` | Al menos un celular conectado |
| `disconnected` | Previsto para «sin red», no implementado |

- **Escritorio:** icono de estado en la barra de estado (alterna la conexión) y menú «Bloquear / Activar conexión a Nexus Mobile», «Compartir a Nexus Mobile» y «Ajustes de compartir clips». Al desactivar con celulares conectados pide confirmación. Si la versión del protocolo quedó vieja, sugiere actualizar.
- **Celular:** activa la conexión según su ajuste «compartir habilitado» y empieza a escuchar al arrancar. Avisa «conexión fallida», «conexión perdida», «transferencia completada», «error» y «cancelada».
- **Celular en segundo plano:** deja todas las salas y deja de escuchar; al volver, escucha de nuevo y se reconecta a las mismas salas.
- **Una sola sala** por escritorio (varios TODO lo dicen); los envíos van a la primera.

## 8. Puntos débiles que vale la pena no copiar

| Punto | Por qué |
|---|---|
| Autorización débil | Los `organizationIds` viajan **en claro** en el anuncio UDP: cualquiera en la red puede copiarlos y pasar el filtro. No hay código ni confirmación |
| Señalización sin protección | TCP en texto plano, sin autenticar; acepta ofertas de cualquiera |
| Video en vivo abierto | El HLS se sirve por HTTP sin clave a toda la red |
| Unión automática | El celular se une a cualquier sala compatible sin preguntar |
| Sin STUN/TURN | No sirve fuera de la red local (puede ser una decisión correcta) |
| Una sala, un id nuevo por sesión | En el celular aparece un proyecto nuevo cada vez que se reactiva |
| Carpetas sin soporte; sin audio por defecto | Funciones incompletas |
| Dependencia nativa pesada | `@roamhq/wrtc` en el escritorio y complementos nativos en el celular |

## 9. Qué significa para Tobby

Hoy Tobby tiene un servidor WebSocket en Rust con un código de 12 caracteres que manda eventos de codificación, sin cliente propio. Comparado:

| | Metrica | Tobby hoy | Propuesta para Tobby |
|---|---|---|---|
| Descubrimiento | UDP multicast | No hay | **Copiar la idea**: anuncio multicast desde Rust (`socket2`/`tokio`), sin datos sensibles en el anuncio |
| Transporte | WebRTC | WebSocket | **Seguir con WebSocket** en la red local: más simple, sin dependencias nativas. Agregar TLS o cifrado con la clave del emparejamiento |
| Autorización | Organización en claro | Código | **Mantener el código** (o un QR) y confirmar el dispositivo la primera vez |
| Clips | MP4 mientras se codifica, con traza para retomar | No hay | Primero, mandar el MP4 ya terminado por partes con retomar por offset; la traza solo si hace falta enviar mientras se exporta |
| En vivo | Datos en ambas direcciones + HLS | Eventos solo de ida | Agregar sincronización de ida y vuelta (ids de transacción para evitar eco) y HLS con FFmpeg, con clave en la URL |
| Cliente | App móvil | No hay | Definir si será app móvil, web servida por Tobby o ambas |
