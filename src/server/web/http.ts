import { z } from "zod";
import { getEnv } from "@/lib/env";
import { faviconHref } from "@/lib/favicon";
import { resolveAccentSet } from "@/lib/branding";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { getBranding } from "@/server/branding";
import { isChannelEnabled } from "@/server/channels/enabled";
import { saludoDe } from "@/server/web/textos";
import {
  guardarContactoWeb,
  ingerirMensajeWeb,
  novedadesDelVisitante,
} from "@/server/web/mensajes";
import { origenPermitido } from "@/server/web/origen";
import { firmarVisitante, nuevoVisitante, visitanteValido } from "@/server/web/visitante";
import { widgetPorLlave, type Widget } from "@/server/web/widget";

/**
 * 080 — La API pública del widget web (`/api/widget/*`).
 *
 * Es la única superficie del CRM que habla con navegadores ajenos, así que
 * cada petición pasa por la misma puerta, en este orden:
 *
 *   1. `CHANNELS` sin `web` → 404 (ADR-001: la superficie no existe).
 *   2. La llave pública (`?key=wpk_…`) → la organización. Desconocida o con el
 *      widget apagado → 404, igual: no se revela qué llaves existen.
 *   3. El `Origin` contra la lista del dueño (`origen.ts`) → 403 sin cabeceras
 *      CORS, así el navegador no deja leer nada.
 *   4. Límite de tasa por IP y, con visitante, por visitante → 429.
 *   5. El cuerpo, con Zod → 422.
 *   6. La firma del visitante (`visitante.ts`) → 401: el widget empieza una
 *      sesión nueva.
 *
 * No hay secretos en el cliente: la llave es pública y la firma del visitante
 * solo sirve para su propia conversación. La llave de WhatsApp, la del
 * cerebro y la de la IA no se acercan a esta superficie.
 */

/** Límites por minuto. Holgados para una persona, cortos para un script. */
export const LIMITES_WIDGET = {
  /** Cualquier llamada, por IP (una oficina entera detrás de una IP cabe). */
  ip: { windowMs: 60_000, max: 240 },
  /** Sesiones NUEVAS por IP: cada una es un visitante. */
  sesion: { windowMs: 10 * 60_000, max: 30 },
  /** Mensajes por visitante. */
  mensaje: { windowMs: 60_000, max: 20 },
  /** Consultas de respuestas por visitante (la espera larga hace ~3 por minuto). */
  consulta: { windowMs: 60_000, max: 60 },
  /** Nombre y correo por visitante. */
  contacto: { windowMs: 10 * 60_000, max: 10 },
} as const;

/** Lo más largo que escribe un visitante. */
export const MAX_TEXTO_VISITANTE = 2000;

const credenciales = {
  visitorId: z.string().min(1).max(64),
  token: z.string().min(1).max(64),
};

const esquemaSesion = z.object({
  visitorId: z.string().max(64).nullish(),
  token: z.string().max(64).nullish(),
});

const esquemaMensaje = z.object({
  ...credenciales,
  clientId: z.string().regex(/^[A-Za-z0-9_-]{8,40}$/, "clientId inválido"),
  text: z
    .string()
    .transform((t) => t.trim())
    .pipe(z.string().min(1, "El mensaje está vacío").max(MAX_TEXTO_VISITANTE)),
});

const esquemaConsulta = z.object({
  ...credenciales,
  after: z.iso.datetime({ offset: true }).nullish(),
  wait: z.boolean().optional(),
  typing: z.boolean().optional(),
});

const esquemaContacto = z
  .object({
    ...credenciales,
    name: z
      .string()
      .transform((t) => t.trim().replace(/\s+/g, " "))
      .pipe(z.string().max(80))
      .nullish(),
    email: z
      .string()
      .transform((t) => t.trim().toLowerCase())
      .pipe(z.union([z.literal(""), z.email().max(200)]))
      .nullish(),
  })
  .refine((b) => Boolean(b.name) || Boolean(b.email), {
    message: "Falta el nombre o el correo",
  });

// ---------------------------------------------------------------------------
// Respuestas
// ---------------------------------------------------------------------------

/**
 * Cabeceras CORS para un origen ya permitido. Sin `Origin` no hay nada que
 * declarar. `Vary: Origin` siempre: la respuesta cambia según quién pregunte
 * y un caché intermedio no debe servírsela a otro sitio.
 */
export function cabecerasCors(origen: string | null): Record<string, string> {
  const h: Record<string, string> = { vary: "Origin" };
  if (origen) {
    h["access-control-allow-origin"] = origen;
    h["access-control-allow-methods"] = "GET, POST, OPTIONS";
    h["access-control-allow-headers"] = "content-type";
    h["access-control-max-age"] = "600";
  }
  return h;
}

function json(
  body: unknown,
  status: number,
  cors: Record<string, string>,
  extra?: Record<string, string>
): Response {
  return Response.json(body, {
    status,
    headers: { ...cors, "cache-control": "no-store", ...extra },
  });
}

function error(status: number, code: string, message: string, cors: Record<string, string>) {
  return json({ error: { code, message } }, status, cors);
}

const noExiste = () => new Response(null, { status: 404, headers: { vary: "Origin" } });

// ---------------------------------------------------------------------------
// La puerta
// ---------------------------------------------------------------------------

type Contexto = { widget: Widget; cors: Record<string, string>; ip: string };

function origenDelCrm(): string {
  return new URL(getEnv().APP_BASE_URL).origin;
}

/** Pasos 1 a 4 de la puerta. */
async function abrir(req: Request): Promise<{ ok: true; ctx: Contexto } | { ok: false; res: Response }> {
  if (!isChannelEnabled("web")) return { ok: false, res: noExiste() };
  const key = new URL(req.url).searchParams.get("key") ?? "";
  const widget = await widgetPorLlave(key);
  if (!widget || !widget.enabled) return { ok: false, res: noExiste() };

  const origen = req.headers.get("origin");
  if (!origenPermitido(origen, widget.allowedOrigins, origenDelCrm())) {
    return {
      ok: false,
      res: error(
        403,
        "origin_not_allowed",
        "Este sitio no está en los orígenes permitidos del widget",
        { vary: "Origin" }
      ),
    };
  }
  const cors = cabecerasCors(origen);
  const ip = clientIp(req.headers);
  if (!checkRateLimit(`widget:ip:${ip}`, LIMITES_WIDGET.ip).allowed) {
    return { ok: false, res: demasiadas(cors) };
  }
  return { ok: true, ctx: { widget, cors, ip } };
}

function demasiadas(cors: Record<string, string>): Response {
  return json(
    { error: { code: "rate_limited", message: "Demasiadas peticiones; espera un momento" } },
    429,
    cors,
    { "retry-after": "30" }
  );
}

async function leerCuerpo<T>(
  req: Request,
  esquema: z.ZodType<T>,
  cors: Record<string, string>
): Promise<{ ok: true; data: T } | { ok: false; res: Response }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { ok: false, res: error(422, "invalid_body", "El cuerpo debe ser JSON válido", cors) };
  }
  const parsed = esquema.safeParse(raw);
  if (!parsed.success) {
    const detalle = parsed.error.issues
      .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
      .join("; ");
    return { ok: false, res: error(422, "invalid_body", detalle, cors) };
  }
  return { ok: true, data: parsed.data };
}

/** Paso 6: la firma del visitante, y su propio límite. */
function visitante(
  ctx: Contexto,
  body: { visitorId: string; token: string },
  limite: { windowMs: number; max: number },
  tipo: string
): { ok: true; visitorId: string } | { ok: false; res: Response } {
  if (!visitanteValido(ctx.widget.organizationId, body.visitorId, body.token)) {
    return {
      ok: false,
      res: error(401, "invalid_visitor", "La sesión del chat no es válida; empieza una nueva", ctx.cors),
    };
  }
  if (!checkRateLimit(`widget:${tipo}:${body.visitorId}`, limite).allowed) {
    return { ok: false, res: demasiadas(ctx.cors) };
  }
  return { ok: true, visitorId: body.visitorId };
}

/** Un error no previsto: 500 con CORS (si no, el widget solo vería «error de red»). */
async function protegido(
  req: Request,
  fn: (ctx: Contexto) => Promise<Response>
): Promise<Response> {
  const abierto = await abrir(req);
  if (!abierto.ok) return abierto.res;
  try {
    return await fn(abierto.ctx);
  } catch (err) {
    console.error("[widget] error no controlado:", err instanceof Error ? err.message : err);
    return error(500, "internal", "Error interno", abierto.ctx.cors);
  }
}

// ---------------------------------------------------------------------------
// Las rutas
// ---------------------------------------------------------------------------

/** `OPTIONS` (preflight): la misma puerta, sin cuerpo. */
export async function opcionesWidget(req: Request): Promise<Response> {
  const abierto = await abrir(req);
  if (!abierto.ok) return abierto.res;
  return new Response(null, { status: 204, headers: abierto.ctx.cors });
}

/** La configuración pública con la que el widget se dibuja. */
export type ConfigDelWidget = {
  name: string;
  accent: string;
  accentFg: string;
  /** El icono subido en Marca; null = el widget dibuja la inicial. */
  logoUrl: string | null;
  greeting: { en: string; es: string };
  askContact: Widget["askContact"];
};

/** `GET /api/widget/config?key=` */
export function configWidget(req: Request): Promise<Response> {
  return protegido(req, async (ctx) => {
    const branding = await getBranding(ctx.widget.organizationId);
    const acento = resolveAccentSet(branding.accent, "light");
    const config: ConfigDelWidget = {
      name: branding.name,
      accent: acento.accent,
      accentFg: acento.fg,
      logoUrl: branding.favicon ? `${origenDelCrm()}${faviconHref(branding)}` : null,
      greeting: {
        en: saludoDe(ctx.widget, "en"),
        es: saludoDe(ctx.widget, "es"),
      },
      askContact: ctx.widget.askContact,
    };
    return json(config, 200, ctx.cors);
  });
}

/**
 * `POST /api/widget/session?key=` — el par visitante + firma. Si el navegador
 * trae uno válido se le devuelve el mismo (sigue su conversación); si no, uno
 * nuevo.
 */
export function sesionWidget(req: Request): Promise<Response> {
  return protegido(req, async (ctx) => {
    const body = await leerCuerpo(req, esquemaSesion, ctx.cors);
    if (!body.ok) return body.res;
    const org = ctx.widget.organizationId;
    if (visitanteValido(org, body.data.visitorId, body.data.token)) {
      return json({ visitorId: body.data.visitorId, token: body.data.token }, 200, ctx.cors);
    }
    if (!checkRateLimit(`widget:sesion:${ctx.ip}`, LIMITES_WIDGET.sesion).allowed) {
      return demasiadas(ctx.cors);
    }
    const visitorId = nuevoVisitante();
    return json({ visitorId, token: firmarVisitante(org, visitorId) }, 201, ctx.cors);
  });
}

/** `POST /api/widget/messages?key=` — el visitante escribe. */
export function mensajeWidget(req: Request): Promise<Response> {
  return protegido(req, async (ctx) => {
    const body = await leerCuerpo(req, esquemaMensaje, ctx.cors);
    if (!body.ok) return body.res;
    const v = visitante(ctx, body.data, LIMITES_WIDGET.mensaje, "mensaje");
    if (!v.ok) return v.res;
    await ingerirMensajeWeb({
      organizationId: ctx.widget.organizationId,
      visitorId: v.visitorId,
      clientId: body.data.clientId,
      text: body.data.text,
    });
    return json({ ok: true, clientId: body.data.clientId }, 201, ctx.cors);
  });
}

/**
 * `POST /api/widget/poll?key=` — las respuestas. POST y no GET para que la
 * firma del visitante viaje en el cuerpo y no en una URL que acaba en los
 * registros de un proxy.
 */
export function consultaWidget(req: Request): Promise<Response> {
  return protegido(req, async (ctx) => {
    const body = await leerCuerpo(req, esquemaConsulta, ctx.cors);
    if (!body.ok) return body.res;
    const v = visitante(ctx, body.data, LIMITES_WIDGET.consulta, "consulta");
    if (!v.ok) return v.res;
    const novedades = await novedadesDelVisitante({
      organizationId: ctx.widget.organizationId,
      visitorId: v.visitorId,
      after: body.data.after ? new Date(body.data.after) : null,
      esperar: body.data.wait ?? false,
      typingVisto: body.data.typing ?? false,
      signal: req.signal,
    });
    return json(novedades, 200, ctx.cors);
  });
}

/** `POST /api/widget/contact?key=` — nombre y correo del formulario. */
export function contactoWidget(req: Request): Promise<Response> {
  return protegido(req, async (ctx) => {
    const body = await leerCuerpo(req, esquemaContacto, ctx.cors);
    if (!body.ok) return body.res;
    const v = visitante(ctx, body.data, LIMITES_WIDGET.contacto, "contacto");
    if (!v.ok) return v.res;
    await guardarContactoWeb({
      organizationId: ctx.widget.organizationId,
      visitorId: v.visitorId,
      name: body.data.name || null,
      email: body.data.email || null,
    });
    return json({ ok: true }, 200, ctx.cors);
  });
}
