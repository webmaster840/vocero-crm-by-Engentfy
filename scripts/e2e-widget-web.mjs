/**
 * Self-test E2E de comportamiento — 080: el widget de chat del sitio web.
 *
 * Conduce la app real como lo haría el dueño y un visitante:
 *
 *   1. El dueño enciende el widget en Ajustes → Widget web, pone el origen de
 *      una página de prueba y copia el snippet.
 *   2. Una página en OTRO origen (un servidor HTTP de este proceso, en
 *      127.0.0.1) pega el snippet tal cual. Un navegador de verdad (Playwright)
 *      la abre: aparece la burbuja, el visitante deja nombre y correo y
 *      escribe.
 *   3. El mensaje entra a la Bandeja como canal Web, con el nombre en el
 *      contacto y el correo en la ficha.
 *   4. El agente contesta: el cerebro falso compartido
 *      (`scripts/lib/cerebro-falso.mjs`) recibe el despacho y responde por
 *      `/api/bot/messages` pensando por el proxy del CRM (ai-mock: «Respuesta
 *      de prueba sobre: <texto>»). La respuesta aparece en el widget.
 *   5. El equipo contesta desde la Bandeja con HTML malicioso: el widget lo
 *      pinta como texto (no se ejecuta nada).
 *   6. Recargar la página conserva la conversación (mismo visitante).
 *   7. Con la IA apagada en la conversación, el cerebro ya no recibe nada.
 *   8. Caminos infelices por la API: otro origen (403), firma falsa (401),
 *      cuerpo inválido (422).
 *
 * Uso (configuración estándar de `scripts/lib/cerebro-falso.mjs`, con `web`):
 *   1) app corriendo sobre una base migrada con CHANNELS=whatsapp,web (o más),
 *      WA_MOCK_ENABLED=true, OPENROUTER_BASE_URL → ai-mock, BOT_API_KEY,
 *      BRAIN_DISPATCH_URL=http://127.0.0.1:3261/vocero/dispatch,
 *      AGENT_COALESCE_MS=1500 y AGENT_COALESCE_LARGO_MS=1500.
 *   2) node --env-file=.env.e2e scripts/e2e-widget-web.mjs
 *      Sin navegadores de Playwright instalados: E2E_BROWSER_CHANNEL=msedge
 *      (o chrome) usa el del sistema.
 *
 * Sale con código 1 si algún check falla. Guion: tests/e2e/us-widget-web.md.
 */
import { createServer } from "node:http";
import { chromium } from "playwright";
import { apagarAgente, encenderAgente, levantarCerebroFalso } from "./lib/cerebro-falso.mjs";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const BOT_KEY = process.env.BOT_API_KEY ?? "";
const COALESCE = Number(process.env.AGENT_COALESCE_MS ?? 6000);
const CHANNELS = (process.env.CHANNELS ?? "").split(",").map((c) => c.trim());
const PUERTO_SITIO = Number(process.env.E2E_SITIO_PORT ?? 3277);
const SITIO = `http://127.0.0.1:${PUERTO_SITIO}`;
const RUN = Date.now().toString(36);

let cookie = "";
let failures = 0;
let checks = 0;

function ok(name, cond, extra = "") {
  checks++;
  if (cond) console.log(`  OK  ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      "content-type": "application/json",
      origin: BASE,
      ...(cookie ? { cookie } : {}),
      ...(opts.headers ?? {}),
    },
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
  let json = null;
  try {
    json = await res.clone().json();
  } catch {}
  return { res, json };
}

/** La API pública del widget, como la llamaría un navegador desde `origin`. */
async function widgetApi(ruta, key, { origin = SITIO, body, method } = {}) {
  const res = await fetch(`${BASE}/api/widget/${ruta}?key=${encodeURIComponent(key)}`, {
    method: method ?? (body ? "POST" : "GET"),
    headers: { ...(origin ? { origin } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.clone().json();
  } catch {}
  return { res, json };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function hasta(cond, ms = 15000, paso = 250) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (Date.now() > fin) return null;
    await sleep(paso);
  }
}

/** La página del «sitio del negocio»: el snippet pegado tal cual antes de </body>. */
function levantarSitio(snippet) {
  const html = `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><title>Sitio de prueba ${RUN}</title></head>
<body style="font-family:sans-serif;min-height:100vh">
  <h1>Sitio del negocio</h1>
  <p>Una página cualquiera, en otro origen que el CRM.</p>
  ${snippet}
</body>
</html>`;
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  return new Promise((resolve) => server.listen(PUERTO_SITIO, "127.0.0.1", () => resolve(server)));
}

async function main() {
  console.log(`E2E 080 — widget web contra ${BASE} (sitio de prueba en ${SITIO})`);
  if (!CHANNELS.includes("web")) {
    console.error("CHANNELS no incluye `web`: arranca la app (y corre el guion) con CHANNELS=whatsapp,web.");
    process.exit(1);
  }
  if (BOT_KEY.length < 16) {
    console.error("BOT_API_KEY ausente o corta: sin ella no hay despacho ni agente que conteste.");
    process.exit(1);
  }

  // --- Sesión del dueño -----------------------------------------------------
  const email = process.env.E2E_EMAIL ?? "dueno-e2e@vocero.test";
  const password = process.env.E2E_PASSWORD ?? "password-e2e-123";
  let su = await api("/api/auth/sign-up/email", {
    method: "POST",
    body: JSON.stringify({ email, password, name: "Dueño E2E" }),
  });
  if (!su.res.ok) {
    su = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email, password }) });
  }
  ok("el dueño entra al CRM", su.res.ok, `status ${su.res.status}`);
  if (!su.res.ok) process.exit(1);

  // --- 1. Ajustes → Widget web ---------------------------------------------
  const leido = await api("/api/settings/web-widget");
  ok("Ajustes → Widget web existe con el canal encendido", leido.res.status === 200, `status ${leido.res.status}`);
  const key = leido.json?.widget?.publicKey;
  ok("trae una llave pública wpk_", /^wpk_[A-Za-z0-9_-]{24}$/.test(key ?? ""));

  const malOrigen = await api("/api/settings/web-widget", {
    method: "PUT",
    body: JSON.stringify({ allowedOrigins: ["https://sitio.com/una/ruta"] }),
  });
  ok("un origen con ruta se rechaza con 422", malOrigen.res.status === 422);

  const guardado = await api("/api/settings/web-widget", {
    method: "PUT",
    body: JSON.stringify({
      enabled: true,
      allowedOrigins: [SITIO],
      askContact: "optional",
      greetingEn: `Hi! E2E ${RUN} here.`,
      greetingEs: `¡Hola! E2E ${RUN}.`,
    }),
  });
  ok("el dueño enciende el widget con su sitio", guardado.res.ok && guardado.json?.widget?.enabled === true);
  const snippet = guardado.json?.widget?.snippet ?? "";
  ok("el snippet apunta a /widget.js con la llave", snippet.includes(`${BASE}/widget.js`) && snippet.includes(key));

  const js = await fetch(`${BASE}/widget.js`);
  ok("/widget.js se sirve como JavaScript", js.ok && (js.headers.get("content-type") ?? "").includes("javascript"));

  // --- 8. Caminos infelices de la API pública -------------------------------
  const ajeno = await widgetApi("config", key, { origin: "https://sitio-ajeno.example" });
  ok("otro sitio: 403 y sin CORS", ajeno.res.status === 403 && !ajeno.res.headers.get("access-control-allow-origin"));
  const pre = await widgetApi("messages", key, { method: "OPTIONS" });
  ok(
    "el preflight del sitio permitido pasa",
    pre.res.status === 204 && pre.res.headers.get("access-control-allow-origin") === SITIO
  );
  const llaveMala = await widgetApi("config", "wpk_000000000000000000000000");
  ok("una llave que no existe es 404", llaveMala.res.status === 404);
  const falsa = await widgetApi("poll", key, { body: { visitorId: "VisitanteInventado001", token: "x".repeat(43) } });
  ok("firma falsa: 401", falsa.res.status === 401);
  const ses = await widgetApi("session", key, { body: {} });
  const vacio = await widgetApi("messages", key, {
    body: { visitorId: ses.json?.visitorId, token: ses.json?.token, clientId: "cli-vacio-01", text: "   " },
  });
  ok("un mensaje vacío: 422", vacio.res.status === 422);

  // --- El agente, con el cerebro falso -------------------------------------
  const cerebro = await levantarCerebroFalso({ base: BASE, botKey: BOT_KEY, responder: "todas" });
  const enc = await encenderAgente(api);
  ok("el interruptor del Agente se enciende (cerebro sano)", enc.res.ok, `status ${enc.res.status}`);

  const sitio = await levantarSitio(snippet);
  const channel = process.env.E2E_BROWSER_CHANNEL || undefined;
  const browser = await chromium.launch(channel ? { channel } : {});
  const page = await browser.newPage({ locale: "en-US" });
  const erroresDePagina = [];
  page.on("pageerror", (e) => erroresDePagina.push(e.message));

  let conv = null;
  try {
    // --- 2. El visitante ----------------------------------------------------
    await page.goto(SITIO);
    const burbuja = page.getByRole("button", { name: /^Open chat/ });
    await burbuja.waitFor({ timeout: 15000 });
    ok("la burbuja aparece en el sitio ajeno", await burbuja.isVisible());
    await burbuja.click();
    const saludo = page.getByText(`Hi! E2E ${RUN} here.`);
    ok("abre la ventana con el saludo en inglés", await saludo.isVisible().catch(() => false));

    const nombre = `Visitante ${RUN}`;
    const correo = `visitante-${RUN}@example.com`;
    await page.getByPlaceholder("Your name").fill(nombre);
    await page.getByPlaceholder("Your email").fill(correo);
    await page.getByRole("button", { name: "Start chat" }).click();
    const caja = page.getByPlaceholder("Write a message…");
    await caja.waitFor({ timeout: 10000 });
    const texto = `Hi, I want a quote for a website #${RUN}`;
    await caja.fill(texto);
    await caja.press("Enter");
    ok("el mensaje del visitante se ve en el widget", await page.getByText(texto, { exact: true }).isVisible());

    // --- 3. La Bandeja ----------------------------------------------------
    conv = await hasta(async () => {
      const r = await api("/api/conversations");
      return (r.json?.conversations ?? []).find((c) => c.channel === "web" && c.contact?.name === nombre) ?? null;
    });
    ok("entra a la Bandeja como canal Web, con el nombre del visitante", Boolean(conv));
    if (conv) {
      const msgs = await api(`/api/conversations/${conv.id}/messages`);
      ok(
        "el texto del visitante está en el hilo",
        (msgs.json?.messages ?? []).some((m) => m.direction === "in" && m.text === texto)
      );
      const ficha = await api(`/api/contacts/${conv.contact.id}`);
      ok("el correo quedó en la ficha", ficha.json?.contact?.ficha?.email === correo, JSON.stringify(ficha.json?.contact?.ficha));
    }

    // --- 4. Sofia contesta -------------------------------------------------
    const respuestaIa = page.getByText(`Respuesta de prueba sobre: ${texto}`);
    const vista = await respuestaIa.waitFor({ timeout: COALESCE + 20000 }).then(() => true, () => false);
    ok("el agente contesta y la respuesta aparece en el widget", vista);
    const despachos = cerebro.estado.recibidos.filter((r) => r.evento?.conversation?.channel === "web");
    ok("el despacho al cerebro dice canal web e identidad web:", despachos.some((d) => String(d.evento?.contact?.identity ?? "").startsWith("web:")));

    // --- 5. El equipo contesta con HTML malicioso --------------------------
    if (conv) {
      const xss = `<img src=x onerror="window.__xss=1"> nos vemos ${RUN}`;
      const envio = await api(`/api/conversations/${conv.id}/messages`, {
        method: "POST",
        body: JSON.stringify({ text: xss }),
      });
      ok("el equipo contesta desde la Bandeja", envio.res.ok, `status ${envio.res.status}`);
      const pintado = await page.getByText(xss).waitFor({ timeout: 15000 }).then(() => true, () => false);
      ok("la respuesta del equipo aparece como texto en el widget", pintado);
      const ejecutado = await page.evaluate(() => window.__xss === 1);
      const imgs = await page.locator("#vocero-chat-widget img").count();
      ok("el HTML no se ejecuta ni crea elementos", !ejecutado && imgs === 0, `xss=${ejecutado} imgs=${imgs}`);
    }

    // --- 6. Recargar conserva la conversación ------------------------------
    await page.reload();
    await page.getByRole("button", { name: /^Open chat/ }).click();
    const persiste = await page.getByText(texto, { exact: true }).waitFor({ timeout: 10000 }).then(() => true, () => false);
    ok("al volver, el visitante ve su conversación", persiste);
    ok("no vuelve a pedir nombre y correo", !(await page.getByPlaceholder("Your name").isVisible()));

    // --- 7. IA apagada: solo el equipo --------------------------------------
    if (conv) {
      await api(`/api/conversations/${conv.id}`, { method: "PATCH", body: JSON.stringify({ aiEnabled: false }) });
      const antes = cerebro.estado.recibidos.length;
      const caja2 = page.getByPlaceholder("Write a message…");
      await caja2.fill(`Is anyone there? #${RUN}`);
      await caja2.press("Enter");
      await sleep(COALESCE + 2500);
      ok("con la IA apagada el cerebro no recibe el turno", cerebro.estado.recibidos.length === antes);
      const msgs = await api(`/api/conversations/${conv.id}/messages`);
      ok(
        "pero el mensaje sí entra a la Bandeja",
        (msgs.json?.messages ?? []).some((m) => m.text === `Is anyone there? #${RUN}`)
      );
    }

    ok("sin errores de JavaScript en el sitio", erroresDePagina.length === 0, erroresDePagina.join(" | "));
  } finally {
    await browser.close();
    sitio.close();
    await apagarAgente(api);
    await cerebro.esperar();
    await cerebro.apagar();
    // El widget queda apagado: el siguiente guion no hereda un canal abierto.
    await api("/api/settings/web-widget", { method: "PUT", body: JSON.stringify({ enabled: false }) });
  }

  // Apagado, la API pública ya no contesta.
  const apagado = await widgetApi("config", key);
  ok("con el widget apagado la API del widget es 404", apagado.res.status === 404);

  console.log(`\n${checks - failures}/${checks} checks OK`);
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
