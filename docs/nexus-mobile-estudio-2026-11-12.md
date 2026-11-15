# Nexus Mobile: cómo funciona (estudio del 12/11/2026)

Estudio hecho sobre el código que ya teníamos de Metrica Nexus de escritorio (`metrica-nexus-research/reconstructed`). La app móvil es el mismo código Angular empaquetado con Capacitor (`appId: com.metrica-sports.metrica-set`), así que el escritorio trae los dos lados de la conexión y las pantallas móviles. **No** se analizó el APK ni el IPA: falta la parte nativa del celular (plugins de Capacitor, reproductor, escritura de archivos).

Archivos leídos:
- `node_modules/@metrica-sports/metrica-comm` (librería propia de Metrica, 1.830 líneas)
- `core/services/communication/communication.service.ts`
- `core/services/communication/sharing/*` (envío de clips)
- `core/services/communication/live-stream/*` (vivo)
- `core/models/communication/*`
- `features/home-mobile/*` (pantallas del celular)

## 1. Quién es quién

- **La PC crea la sala** al activar *Móvil → Activar conexión a Nexus Mobile*. El código lo dice: «for now, only desktop will can be the server». El nombre de la sala es el nombre del equipo.
- **El celular busca salas** al abrir la app y se une a una (pantalla `connection-list`).
- Para activarlo hace falta que la licencia incluya grabación (`ProtectedFeature.VideoRecording`). Si la versión del protocolo está desactualizada, sugiere actualizar.

## 2. Cómo se encuentran y se conectan (librería `metrica-comm`)

| Paso | Cómo | Detalle |
|---|---|---|
| **Anuncio** | UDP **multicast** `239.255.255.250:63416` (la misma dirección que SSDP), en cada interfaz IPv4 | La PC envía cada **5 s** un JSON `METRICA_SERVER_BROADCAST` con `roomId`, `roomName`, `creationDate`, `metadata` y `signallingPort`. Al cerrar la sala envía `METRICA_SERVER_DESTROY` |
| **Lista de salas** | El celular escucha ese puerto | Una sala que no se anuncia en **60 s** se borra de la lista |
| **Negociación** | **TCP** en un puerto de la sala, entre **51153 y 52152** | Mensajes JSON separados por el carácter `\x1E`. El celular envía `offer` (con `deviceId`, `metadata` y la oferta WebRTC) y `candidate`; la PC responde `answer` y `candidate` |
| **Datos** | **WebRTC** con tres canales de datos, todos creados por el celular | `auth`, `sharing` y `streaming`. Sin servidores STUN/TURN: sólo funciona en la red local. En la PC usan `@roamhq/wrtc` (WebRTC para Node) |

## 3. Autenticación (canal `auth`)

La PC compara la `metadata` que mandó el celular con la suya:
- **Versión del protocolo** compatible (semver `^1.0.0`; hoy `ProtocolVersion = '1.0.0'`).
- **Al menos una organización en común** (`organizationIds` de la licencia).

Responde `authentication-success` o `authentication-failure`. No hay código de emparejamiento: **cualquier celular con una cuenta de la misma organización** en la misma red puede entrar.

## 4. Formato de los mensajes

- **Órdenes:** JSON en texto, `{ command, metadata }`.
- **Binarios:** `[4 bytes de largo, big-endian][JSON de metadatos][datos]` (`message-packing.utils.ts`).
- **Control de flujo:** antes de enviar, si el canal tiene más de **~10 MB** pendientes (`262144 × 40`), espera a que baje.

## 5. Enviar clips al celular (canal `sharing`)

1. Los clips y carpetas elegidos se **exportan como video con los dibujos quemados**, reutilizando el servicio de exportación, con la calidad de *Ajustes de Compartir Clips* (por ejemplo, la resolución más repetida).
2. Se envía `start-transfer` con los **metadatos** de los elementos: secuencias con sus eventos y anotaciones preparadas, y carpetas.
3. Por cada clip: `start-file-transfer`, luego los pedazos y `end-file-transfer`; al final `end-transfer`. Entre medio, `progress`, `cancel-transfer` y `error`.
4. **Se envía mientras se codifica:** el exportador registra cada operación sobre el archivo (escribir un pedazo, `seek-file` para saltar a una posición, terminar), y el celular las repite en el mismo orden. Así arma un MP4 idéntico sin esperar a que termine la exportación (el MP4 vuelve atrás para escribir su índice).
5. **Se puede reanudar:** cada pedazo lleva `accumulatedTraceFileOffset` y `operationCount`. Si el celular se desconecta, al volver avisa hasta dónde llegó y la PC sigue desde ahí (`_resendElementsToDevice`). Los dispositivos que faltan quedan como «pendientes».

## 6. Vivo hacia el celular (canal `streaming`)

- **El video no viaja por WebRTC.** `start-video-streaming` le pasa al celular la **dirección HLS** de la captura (`http://IP:puerto/streams/<id>.m3u8`, la «URL de Transmisión Pública»), y el celular la reproduce. Lo detiene con `stop-video-streaming`.
- **Los datos sí viajan por WebRTC, en los dos sentidos:**
  - `start-data-streaming` envía todo de una vez: la secuencia, los códigos, eventos, etiquetas, grupos de etiquetas e importaciones.
  - Después, `update-data` manda sólo lo que cambió (agregar, actualizar o borrar, con los ids afectados).
  - `stop-data-streaming` termina.
  - Cada lado tiene un emisor y un receptor por secuencia. Los cambios que llegan de afuera se marcan con un identificador de transacción para no reenviarlos (evita ecos). Por eso **se puede codificar desde el celular** y los eventos aparecen en la PC.
- **En el celular:** al abrir una secuencia en vivo se reproduce con **retraso configurable** (`delayTime`) y búfer, y salta al final («en directo»). Al reabrirla, primero espera la duración nueva, así no salta de golpe de 5 a 30 minutos.

## 7. Pantallas del celular (`features/home-mobile`)

- **Lista de conexiones:** salas encontradas, con conectar y borrar.
- **Organizador móvil:** carpetas y clips recibidos; abrir clip, abrir vivo y elegir código.
- **Lienzo de clips** (con dibujos), **lienzo de codificación** (botonera para codificar en vivo) y reproductor.
- **Menú lateral:** abrir y borrar proyectos, ajustes, ayuda y cerrar sesión. Trae un proyecto de demostración.

## 8. Comparación con Tobby

| | Nexus Mobile | Tobby hoy (`communication.rs`, panel «Compartir en vivo») |
|---|---|---|
| Encontrar la PC | Automático (UDP multicast) | Manual: dirección y código |
| Transporte | WebRTC (3 canales) con negociación por TCP | WebSocket local |
| Acceso | Misma organización + versión del protocolo | Código de emparejamiento aleatorio |
| Dirección | En los dos sentidos | Sólo de la PC hacia afuera |
| Qué viaja | Clips (video con dibujos, reanudable), datos de codificación en vivo, dirección del video | Sólo avisos de eventos de codificación (`coding-event`) |
| Video en vivo | HLS servido por la PC | No hay |
| App del otro lado | Nexus Mobile | No hay cliente |

## 9. El APK de Android (agregado el 12/11)

Se sacó con `adb` del Redmi 10 (Android 13): `com.metricasports.nexus` **1.2.0** (versionCode 102001000), instalada desde Google Play. Está guardado en `metrica-nexus-research/extraction/nexus-mobile-android/`:
- `apk/`: base y 3 partes, 207 MB.
- `unpacked/`: los recursos y los `.dex`.
- `source/`: 1.025 archivos JS de la app sacados de los mapas de código.
- `source-metrica-comm-mobile/`: la versión móvil de la librería de conexión.

**Lo que se confirmó:**
- **El protocolo es idéntico** en el celular y en el escritorio. Los archivos de `metrica-comm` (constantes, anuncio, negociación, lista de salas) son iguales; sólo cambia cómo se abre cada conexión.
- Los **mapas de código** traen el contenido completo, pero es JavaScript **ya compilado por Angular**: legible y con comentarios, sin tipos. Sólo 17 archivos no estaban en la reconstrucción del escritorio. **No hay TypeScript original.**

**Lo nuevo: la parte nativa del celular.**

| Pieza | Qué hace |
|---|---|
| `com.metricasports.capacitor.tcp` (propio de Metrica) | Sockets y servidor TCP para la negociación |
| `com.metricasports.capacitor.webrtc` (propio) | WebRTC nativo de Google (`libjingle_peerconnection_so.so`, 11,8 MB), con canales de datos |
| `com.svend…UdpSocket` (plugin de terceros) | UDP con multicast, para recibir los anuncios de salas |
| `com.metricasports.nexus.WebServer` | Servidor HTTP local que responde por rangos (`Accept-Ranges`, `Content-Range`): sirve los videos guardados al WebView |
| `capacitor-blob-writer` | Otro servidor local, para escribir en disco pedazos grandes sin pasar por el puente de Capacitor |
| **Node.js dentro de la app** (`libnode.so`, 50 MB, NodeJSMobile) | Abre un WebSocket en `localhost:54428` y reproduce video con **FFmpeg nativo** (`libmetrica-media.so`, `libavcodec`…), igual que en el escritorio. Al pasar a segundo plano cierra el servidor y destruye los reproductores |
| `libsqlcipher.so` | Base de datos cifrada |
| `hls-worker.js` | Reproduce HLS (el vivo) en un worker |

**Qué significa para Tobby:** Metrica necesitó unos 100 MB de piezas nativas (Node, FFmpeg, WebRTC y tres plugins propios) para que el celular hable su protocolo. Refuerza la idea de que para Tobby el cliente sea **una página web servida por la PC**: el navegador del celular ya trae WebSocket, el reproductor de video y HLS (Safari directo; en Android, con hls.js).

## 10. ¿Se puede compartir a distancia (por internet)? No

Revisado en el escritorio y en el celular (12/11):
- **`metrica-comm` sólo trae la versión local** (`LocalHost`, `LocalGuest`, `LocalRoomListing`). `Host`, `Guest` y la señalización son clases base sin ninguna implementación remota.
- **WebRTC sin STUN ni TURN:** el celular crea la conexión con `createRTCPeerConnection({})` y la PC con `new RTCPeerConnection()`. No hay ninguna dirección `stun:` ni `turn:` en el JS ni en el código nativo. Sólo puede conectar equipos que se ven directamente en la red.
- **Encontrarse depende del multicast** (`239.255.255.250:63416`), que los routers no pasan a otras redes ni a internet. Con datos móviles el celular tampoco recibe los anuncios.
- **La nube de Metrica no transporta datos.** Las dos apps llaman sólo a `/auth/metrica-play-3/login`, `/auth/metrica-play-3/refresh` y `/computers`. `cloud.` y `getplay.metrica-sports.com` son enlaces web (registro, comprar plan, cambiar de equipo).
- **La «URL de Transmisión Pública»** usa la IP de la red local elegida (`getIpv4NetworkInterfaces`). Es «pública» en el sentido de que se puede compartir, no de internet.

**Conclusión:** dos personas sólo comparten con Nexus Mobile si están **en la misma red local**, a cualquier distancia que cubra esa red (con mesh o puntos de acceso cableados se amplía). Desde lugares distintos no hay forma integrada. Sin probar: una red virtual que deje pasar multicast (ZeroTier) podría simular la red local.

## 11. Qué tomar para Tobby (con APIs propias)

1. **Mantener WebSocket en vez de WebRTC.** En una red local, WebSocket hace lo mismo con mucho menos código, y Tobby ya lo tiene en Rust. WebRTC sólo conviene para atravesar internet, y Metrica igual no lo usa así (no tiene STUN/TURN).
2. **Agregar el anuncio automático** por UDP, para que el celular encuentre la PC sin escribir la dirección. Conservar el código de emparejamiento: es más seguro que «misma organización».
3. **Enviar clips reutilizando la exportación**, en pedazos binarios con un encabezado igual al de Metrica (largo + JSON + datos), con control de flujo y **reanudación por posición**. Para empezar, alcanza con enviar el archivo ya terminado; enviar mientras se codifica puede venir después.
4. **Vivo:** primero que FFmpeg genere HLS para la cámara (ver la idea del RTMP), y pasar esa dirección; en paralelo, sincronizar los datos de codificación con un envío completo inicial más cambios, en los dos sentidos.
5. **El cliente:** una página web servida por la propia PC, que se abre en el navegador del celular. Evita hacer una app nativa; Safari reproduce HLS directamente.
