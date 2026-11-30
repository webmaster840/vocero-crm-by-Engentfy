# Widget de chat para tu sitio web

Un chat flotante para tu sitio que alimenta el mismo CRM: cada visitante que
escribe queda como contacto y prospecto, la conversación entra a la Bandeja
como canal **Web**, tu agente la contesta como en WhatsApp (si está encendido)
y tu equipo puede tomarla cuando quiera. Spec: `specs/080-widget-web/spec.md`.

## 1. Encender el canal

En las variables del despacho (Dokploy, Coolify, `.env`), agrega `web` a
`CHANNELS` y vuelve a desplegar:

```bash
CHANNELS=whatsapp,web
```

No pide credenciales de nadie: el transporte es el propio CRM. Sin `web` en
`CHANNELS`, `/widget.js`, `/api/widget/*` y la pantalla responden 404.

## 2. Configurarlo

**Configuración → Widget web**:

1. **Orígenes permitidos**: los sitios donde vas a pegar el chat, uno por
   línea, con esquema y sin ruta: `https://engentfy.com`. Para todos los
   subdominios: `https://*.engentfy.com` (el dominio pelado se agrega aparte).
   El propio CRM siempre puede, para la vista previa.
2. **Saludos** en inglés y en español (vacío = el de fábrica). El widget habla
   inglés y cambia a español si el navegador del visitante está en español.
3. **Pedir nombre y correo**: opcional (con «Omitir»), obligatorio o no
   pedir. El correo queda en la ficha del contacto; el nombre, en el contacto.
4. **Enciende** el interruptor y prueba con **Ver vista previa aquí**.

El nombre, el color y el icono del chat salen de **Configuración → Marca**.

## 3. Pegar el snippet

Copia el snippet de la pantalla y pégalo antes de `</body>` en tu sitio:

```html
<script src="https://crm.engentfy.com/widget.js" data-key="wpk_…" async></script>
```

Opcional: `data-lang="es"` (o `"en"`) fija el idioma sin mirar el navegador.

La llave (`wpk_…`) es pública: solo dice a qué CRM va el chat. Si la copiaron a
un sitio que no debían, **Generar llave nueva** deja muerto el snippet viejo
(y hay que pegar el nuevo). De todos modos, solo los orígenes de la lista
pueden usarlo desde un navegador.

## Cómo contesta

- **Tu agente** (Sofia u otro cerebro conectado por el despacho): recibe el
  evento con `conversation.channel = "web"` y contesta por `/api/bot/messages`
  como en cualquier canal. Mientras piensa, el visitante ve «escribiendo…».
- **Tu equipo**: desde la Bandeja, como cualquier conversación. Apagar la IA
  en la conversación o el traspaso funcionan igual.
- No hay ventana de 24 h: puedes contestar cuando sea y el visitante lo lee al
  volver al sitio (mismo navegador).

## Seguridad

- Ningún secreto viaja al sitio: ni el token de WhatsApp, ni la llave del
  cerebro, ni la de la IA.
- Cada visitante recibe del servidor un id y una firma (HMAC) que guarda su
  navegador; la firma es lo único que abre su conversación.
- Límites por IP y por visitante (mensajes, sesiones nuevas, consultas).
- El chat vive en un Shadow DOM y pinta todo como texto: un mensaje con HTML se
  ve como texto, y los enlaces solo abren `http(s)`.

## Problemas comunes

| Síntoma | Causa |
|---|---|
| El chat no aparece y la consola dice `el chat no está disponible (404)` | El widget está apagado, la llave cambió, o falta `web` en `CHANNELS` |
| `(403)` | El sitio no está en los orígenes permitidos (revisa `https://` y `www.`) |
| El visitante escribe y nadie contesta | El agente está apagado o sin cerebro conectado: la conversación espera a tu equipo en la Bandeja |
| Tu sitio tiene una CSP estricta | Permite `script-src` y `connect-src` hacia el dominio del CRM, e `img-src` si usas icono en Marca |
