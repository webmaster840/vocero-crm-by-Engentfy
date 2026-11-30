# 080 — Widget de chat para el sitio web (canal `web`)

**Feature Branch**: `engentfy-widget-web` (encima de `engentfy`, Engentfy CRM)

**Created**: 2026-11-30

**Status**: Implementada; unitarias (`tests/unit/widget-web*.test.ts`) y arnés
`scripts/e2e-widget-web.mjs` (guion `tests/e2e/us-widget-web.md`) en verde
contra la app con mocks (30/30, 2026-11-30, Edge del sistema con
`E2E_BROWSER_CHANNEL=msedge`).

**Carril**: completo. Tabla nueva (`web_widget`, migración `0033_widget_web`)
y un contrato público nuevo (`/widget.js` + `/api/widget/*`).

## Problema

El dueño quiere que su sitio (engentfy.com) tenga un chat flotante que
alimente el mismo CRM: que cada visitante quede como contacto y lead, que su
agente (Sofia, por el despacho al cerebro) conteste como en WhatsApp, y que su
equipo pueda tomar la conversación desde la Bandeja.

## Qué hace

- Canal nuevo `web` en el catálogo (`src/lib/channels.ts`), detrás de
  `CHANNELS` (ADR-001). Apagado, `/widget.js`, `/api/widget/*`, Ajustes →
  Widget web y su API responden 404; la migración se aplica igual.
- **Configuración → Widget web**: encender, orígenes permitidos, saludos
  (inglés y español), pedir nombre y correo (no / opcional / obligatorio),
  snippet listo para copiar, vista previa en el propio CRM y rotar la llave.
- **El snippet**: `<script src="https://<crm>/widget.js" data-key="wpk_…" async></script>`.
  Burbuja flotante con el nombre, el acento y el icono de Marca; ventana de
  chat con saludo; inglés por defecto y español si el navegador lo prefiere
  (o `data-lang`).
- El visitante es un id aleatorio que emite el servidor, guardado en
  `localStorage` con su firma → contacto `web:<id>`. Si deja correo, queda en
  la ficha (`ficha.email`); el nombre, en el contacto (si nadie del equipo lo
  renombró).
- Lo que escribe entra por `ingestInboundMessage` (contacto, conversación,
  lead, bus, despacho al cerebro): Sofia contesta por `/api/bot/messages`
  como en cualquier canal, respetando `ai_enabled` y el traspaso. El equipo
  contesta desde la Bandeja. La respuesta sale por `sendText` sin
  transporte (queda en el hilo) y el widget la recoge.
- «Escribiendo…»: el despacho al encolar y `POST /api/bot/typing` lo
  encienden (`mostrarEscribiendo`); el widget lo dibuja. Se apaga con la
  respuesta o a los 25 s.

## Reglas

- **R1. La puerta** de toda petición de `/api/widget/*`, en orden: bandera →
  llave (`?key=`; desconocida o widget apagado = 404) → `Origin` contra la
  lista (403 sin cabeceras CORS) → límite por IP → Zod (422) → firma del
  visitante (401). Ver `src/server/web/http.ts`.
- **R2. Orígenes**: forma canónica `https://dominio[:puerto]`, comodín solo
  como primera etiqueta (`https://*.dominio.com`, cualquier profundidad, no el
  dominio pelado). El propio CRM (`APP_BASE_URL`) siempre está permitido (la
  vista previa). Sin `Origin` no se rechaza (no es un navegador en otro sitio:
  no lleva CORS y nadie más puede leer la respuesta); `Origin: null`, siempre.
- **R3. Sin secretos en el cliente**: la llave es pública; la firma del
  visitante es un HMAC (llave derivada de `BETTER_AUTH_SECRET`) sobre
  `organización:visitante`, no se guarda, y solo abre esa conversación. El id
  del visitante viaja al cerebro y se ve en la Bandeja; la firma no.
- **R4. Límites** (`LIMITES_WIDGET`): 240/min por IP, 30 sesiones nuevas por
  IP cada 10 min, 20 mensajes/min y 60 consultas/min por visitante, 10
  guardados de contacto cada 10 min. 429 con `Retry-After: 30`.
- **R5. Texto**: el visitante escribe hasta 2000 caracteres; el canal admite
  4096 de salida, sin formato (`textFormat: "plain"`: a la IA se le quitan las
  marcas), sin adjuntos, sin citas ni reacciones.
- **R6. Sin ventana** (`windowMs: null`): el negocio contesta cuando sea; el
  compositor dice «Sin ventana · contesta cuando quieras».
- **R7. Render XSS-safe**: el script nunca usa `innerHTML` (prueba que lo
  escanea); todo texto por `textContent`; enlaces solo `http(s)` con
  `rel="noopener noreferrer nofollow"`; acento validado `#rrggbb`; Shadow DOM.
- **R8. Respuestas por espera larga**: `POST /api/widget/poll` con `wait`
  sostiene hasta 25 s y vuelve en cuanto hay un mensaje nuevo o cambia el
  «escribiendo…» (suscripción al bus ANTES de consultar). Solo consulta quien
  ya escribió y con la pestaña visible.
- **R9. Idempotencia**: el id de plataforma del entrante es
  `web_<visitante>_<clientId>` (UNIQUE): un reintento del navegador no
  duplica. El saliente lleva `web_out_<nanoid>` y nace `sent`.
- **R10. Laboratorio**: una conversación `is_test` sigue sin poder salir
  (`sandbox_violation`), y el «escribiendo…» no se marca.

## Modelo de datos

`web_widget` (una fila por organización, nace al abrir Ajustes → Widget web):
`id` (`wgt_`), `organization_id` (único), `enabled` (false), `public_key`
(`wpk_` + 24, único), `allowed_origins` (jsonb `string[]`, `[]`),
`greeting_en`, `greeting_es` (null = de fábrica), `ask_contact`
(`off|optional|required`, `optional`), `created_at`, `updated_at`.

`contact.channel` y `conversation.channel` admiten `web` (texto con enum en
TypeScript; sin cambio de columna).

## Contrato público

| Ruta | Para qué |
|---|---|
| `GET /widget.js` | El script (JavaScript, caché 5 min) |
| `GET /api/widget/config?key=` | `{name, accent, accentFg, logoUrl, greeting:{en,es}, askContact}` |
| `POST /api/widget/session?key=` | `{visitorId?, token?}` → `{visitorId, token}` (200 la misma, 201 nueva) |
| `POST /api/widget/messages?key=` | `{visitorId, token, clientId, text}` → 201 `{ok, clientId}` |
| `POST /api/widget/poll?key=` | `{visitorId, token, after?, wait?, typing?}` → `{messages:[{id, clientId, from, text, at}], typing}` |
| `POST /api/widget/contact?key=` | `{visitorId, token, name?, email?}` → `{ok}` |
| `OPTIONS` en todas | Preflight con la misma puerta |

Errores: `{error:{code, message}}` con `origin_not_allowed` (403),
`rate_limited` (429), `invalid_body` (422), `invalid_visitor` (401),
`internal` (500). 404 sin cuerpo.

El evento del despacho (021) admite `conversation.channel = "web"` y
`contact.identity = "web:<id>"`; nada más cambia para el cerebro.

## Fuera de esta entrega

- Adjuntos en el widget (en ninguna dirección).
- Notificaciones del navegador o sonido.
- Reconocer al visitante entre dispositivos (cada navegador es un contacto).
