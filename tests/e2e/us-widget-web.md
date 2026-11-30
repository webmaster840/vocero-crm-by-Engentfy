# US — Widget de chat en el sitio web (080)

Arnés: `scripts/e2e-widget-web.mjs` (Playwright + cerebro falso). Spec:
`specs/080-widget-web/spec.md`.

**Precondición**: app con `CHANNELS=whatsapp,web`, mocks (`WA_MOCK_ENABLED`,
ai-mock), `BOT_API_KEY`, `BRAIN_DISPATCH_URL` al cerebro falso y
`AGENT_COALESCE_MS=1500` + `AGENT_COALESCE_LARGO_MS=1500`.

## Camino feliz

1. **Dado** el dueño en Configuración → Widget web, **cuando** pone su sitio
   en orígenes permitidos y enciende el interruptor, **entonces** el snippet
   `<script src=".../widget.js" data-key="wpk_…" async>` queda listo para
   copiar.
2. **Dado** el snippet pegado en una página de OTRO origen, **cuando** un
   visitante la abre, **entonces** aparece la burbuja con la marca de la
   instancia; al tocarla se abre la ventana con el saludo en inglés (español
   si su navegador lo prefiere).
3. **Cuando** deja nombre y correo y escribe, **entonces** su mensaje se ve en
   el widget y entra a la Bandeja como canal **Web**, con su nombre en el
   contacto y el correo en la ficha.
4. **Dado** el agente encendido con un cerebro sano, **entonces** el cerebro
   recibe el despacho (`channel: "web"`, `identity: "web:<id>"`), contesta
   por `/api/bot/messages` y la respuesta aparece en el widget (antes,
   «escribiendo…»).
5. **Cuando** alguien del equipo contesta desde la Bandeja, **entonces** la
   respuesta aparece en el widget.
6. **Cuando** el visitante recarga la página, **entonces** ve su conversación
   y no se le vuelve a pedir nombre y correo.

## Caminos infelices

- Un mensaje con HTML (`<img onerror=…>`) se ve como texto: no se ejecuta ni
  crea elementos.
- Con la IA apagada en la conversación, el cerebro no recibe el turno; el
  mensaje queda en la Bandeja para el equipo.
- Otro sitio: 403 sin cabeceras CORS. Llave inexistente o widget apagado:
  404. Firma del visitante falsa: 401. Cuerpo inválido: 422. Demasiadas
  peticiones: 429.
- Un origen con ruta en Ajustes: 422 con el detalle.
- Sin `web` en `CHANNELS`: `/widget.js`, `/api/widget/*` y la pantalla, 404.
