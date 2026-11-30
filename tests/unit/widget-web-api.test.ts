import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimit } from "@/lib/rate-limit";

/**
 * 080 — La API pública del widget web (`/api/widget/*` y `/widget.js`), por
 * sus rutas reales: la bandera, la llave, el origen (CORS), el límite de tasa,
 * la validación y la firma del visitante. La base y la ingesta se simulan: lo
 * que se prueba es la puerta y lo que le pasa al núcleo.
 */

const h = vi.hoisted(() => ({
  env: {
    APP_BASE_URL: "https://crm.engentfy.com",
    BETTER_AUTH_SECRET: "secreto-de-prueba-de-sesiones-0123456789",
    CHANNELS: "whatsapp,web" as string | undefined,
  },
  widget: null as Record<string, unknown> | null,
  ingerir: vi.fn(),
  novedades: vi.fn(),
  contacto: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ getEnv: () => h.env }));
vi.mock("@/server/web/widget", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/web/widget")>();
  return {
    ...original,
    widgetPorLlave: vi.fn(async (k: string) => (h.widget && h.widget.publicKey === k ? h.widget : null)),
  };
});
vi.mock("@/server/web/mensajes", () => ({
  ingerirMensajeWeb: h.ingerir,
  novedadesDelVisitante: h.novedades,
  guardarContactoWeb: h.contacto,
}));
vi.mock("@/server/branding", () => ({
  getBranding: vi.fn(async () => ({
    name: "Engentfy",
    accent: "#2563eb",
    currency: "USD",
    favicon: null,
  })),
}));

import * as config from "@/app/api/widget/config/route";
import * as sesion from "@/app/api/widget/session/route";
import * as mensajes from "@/app/api/widget/messages/route";
import * as consulta from "@/app/api/widget/poll/route";
import * as contacto from "@/app/api/widget/contact/route";
import * as script from "@/app/widget.js/route";
import { firmarVisitante, visitanteValido } from "@/server/web/visitante";

const KEY = "wpk_abcdefghijklmnopqrstuvwx";
const ORG = "org_engentfy";
const SITIO = "https://engentfy.com";

function widget(over: Record<string, unknown> = {}) {
  return {
    id: "wgt_1",
    organizationId: ORG,
    enabled: true,
    publicKey: KEY,
    allowedOrigins: [SITIO, "https://*.engentfy.com"],
    greetingEn: null,
    greetingEs: "¡Hola! Soy Sofia.",
    askContact: "optional",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

function req(
  ruta: string,
  opts: { method?: string; origin?: string | null; body?: unknown; ip?: string; key?: string } = {}
): Request {
  const headers: Record<string, string> = { "x-forwarded-for": opts.ip ?? "203.0.113.7" };
  if (opts.origin !== null) headers.origin = opts.origin ?? SITIO;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  return new Request(`https://crm.engentfy.com/api/widget/${ruta}?key=${opts.key ?? KEY}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers,
    body: opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body),
  });
}

const VISITANTE = "VisitanteDePrueba0001";
const cred = () => ({ visitorId: VISITANTE, token: firmarVisitante(ORG, VISITANTE) });

beforeEach(() => {
  h.env.CHANNELS = "whatsapp,web";
  h.widget = widget();
  h.ingerir.mockReset().mockResolvedValue(undefined);
  h.novedades.mockReset().mockResolvedValue({ messages: [], typing: false });
  h.contacto.mockReset().mockResolvedValue(undefined);
  resetRateLimit();
});
afterEach(() => vi.clearAllMocks());

describe("080 · la superficie existe solo con `web` en CHANNELS (ADR-001)", () => {
  it("apagada, todo es 404 — también el script", async () => {
    h.env.CHANNELS = "whatsapp,instagram";
    expect((await config.GET(req("config"))).status).toBe(404);
    expect((await config.OPTIONS(req("config", { method: "OPTIONS" }))).status).toBe(404);
    expect((await sesion.POST(req("session", { body: {} }))).status).toBe(404);
    expect((await mensajes.POST(req("messages", { body: {} }))).status).toBe(404);
    expect((await consulta.POST(req("poll", { body: {} }))).status).toBe(404);
    expect((await contacto.POST(req("contact", { body: {} }))).status).toBe(404);
    expect(script.GET().status).toBe(404);
  });

  it("encendida, `/widget.js` sirve el script como JavaScript", async () => {
    const res = script.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/javascript");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toContain("/api/widget/");
  });

  it("una llave desconocida, mal formada o de un widget apagado es 404, sin decir cuál", async () => {
    expect((await config.GET(req("config", { key: "wpk_otraotraotraotraotraotra" }))).status).toBe(404);
    expect((await config.GET(req("config", { key: "nada" }))).status).toBe(404);
    h.widget = widget({ enabled: false });
    expect((await config.GET(req("config"))).status).toBe(404);
  });
});

describe("080 · el origen (CORS)", () => {
  it("un sitio permitido recibe su origen de vuelta y `Vary: Origin`", async () => {
    const res = await config.GET(req("config"));
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITIO);
    expect(res.headers.get("vary")).toBe("Origin");
    const sub = await config.GET(req("config", { origin: "https://blog.engentfy.com" }));
    expect(sub.headers.get("access-control-allow-origin")).toBe("https://blog.engentfy.com");
  });

  it("otro sitio: 403 y sin cabeceras CORS (el navegador no deja leer nada)", async () => {
    const res = await config.GET(req("config", { origin: "https://sitio-ajeno.com" }));
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("origin_not_allowed");
    // Ni el preflight.
    const pre = await config.OPTIONS(req("config", { method: "OPTIONS", origin: "https://sitio-ajeno.com" }));
    expect(pre.status).toBe(403);
    expect(pre.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("un mensaje de otro sitio no llega a la Bandeja", async () => {
    const res = await mensajes.POST(
      req("messages", { origin: "https://sitio-ajeno.com", body: { ...cred(), clientId: "cli-00001", text: "hola" } })
    );
    expect(res.status).toBe(403);
    expect(h.ingerir).not.toHaveBeenCalled();
  });

  it("el propio CRM siempre puede (vista previa), aunque la lista esté vacía", async () => {
    h.widget = widget({ allowedOrigins: [] });
    const res = await config.GET(req("config", { origin: "https://crm.engentfy.com" }));
    expect(res.status).toBe(200);
    expect((await config.GET(req("config"))).status).toBe(403);
  });

  it("el preflight de un sitio permitido declara método, cabecera y caché", async () => {
    const res = await mensajes.OPTIONS(req("messages", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITIO);
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("access-control-allow-headers")).toBe("content-type");
    expect(res.headers.get("access-control-max-age")).toBe("600");
  });
});

describe("080 · la configuración pública", () => {
  it("nombre, acento con su tinta, saludos y si pide contacto; nada más", async () => {
    const res = await config.GET(req("config"));
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      name: "Engentfy",
      accent: "#2563eb",
      accentFg: "#ffffff",
      logoUrl: null,
      greeting: { en: "Hi! 👋 How can we help you today?", es: "¡Hola! Soy Sofia." },
      askContact: "optional",
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("080 · la sesión del visitante", () => {
  it("sin sesión → una nueva, firmada por el servidor", async () => {
    const res = await sesion.POST(req("session", { body: {} }));
    expect(res.status).toBe(201);
    const { visitorId, token } = (await res.json()) as { visitorId: string; token: string };
    expect(visitorId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(visitanteValido(ORG, visitorId, token)).toBe(true);
  });

  it("con una válida → la misma (sigue su conversación); con una falsa → otra nueva", async () => {
    const misma = await sesion.POST(req("session", { body: cred() }));
    expect(misma.status).toBe(200);
    expect(await misma.json()).toEqual(cred());
    const falsa = await sesion.POST(req("session", { body: { visitorId: VISITANTE, token: "x".repeat(43) } }));
    expect(falsa.status).toBe(201);
    expect(((await falsa.json()) as { visitorId: string }).visitorId).not.toBe(VISITANTE);
  });

  it("la firma de una organización no vale en otra", () => {
    expect(visitanteValido("org_otra", VISITANTE, firmarVisitante(ORG, VISITANTE))).toBe(false);
  });

  it("límite de sesiones nuevas por IP", async () => {
    for (let i = 0; i < 30; i++) {
      expect((await sesion.POST(req("session", { body: {}, ip: "198.51.100.1" }))).status).toBe(201);
    }
    const res = await sesion.POST(req("session", { body: {}, ip: "198.51.100.1" }));
    expect(res.status).toBe(429);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITIO);
    // Otra IP no paga por la primera.
    expect((await sesion.POST(req("session", { body: {}, ip: "198.51.100.2" }))).status).toBe(201);
  });
});

describe("080 · el visitante escribe", () => {
  it("entra al núcleo de ingesta con su identidad, su clientId y el texto recortado", async () => {
    const res = await mensajes.POST(
      req("messages", { body: { ...cred(), clientId: "cli-00001", text: "  Hi, I need a quote  " } })
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, clientId: "cli-00001" });
    expect(h.ingerir).toHaveBeenCalledWith({
      organizationId: ORG,
      visitorId: VISITANTE,
      clientId: "cli-00001",
      text: "Hi, I need a quote",
    });
  });

  it("sin firma válida → 401 y nada entra", async () => {
    const res = await mensajes.POST(
      req("messages", { body: { visitorId: VISITANTE, token: firmarVisitante("org_otra", VISITANTE), clientId: "cli-00001", text: "hola" } })
    );
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_visitor");
    expect(h.ingerir).not.toHaveBeenCalled();
  });

  it("valida el cuerpo con Zod (422 con el detalle)", async () => {
    const casos: unknown[] = [
      "esto no es json",
      { ...cred(), clientId: "cli-00001", text: "   " },
      { ...cred(), clientId: "cli-00001", text: "x".repeat(2001) },
      { ...cred(), clientId: "<script>", text: "hola" },
      { ...cred(), text: "hola" },
    ];
    for (const body of casos) {
      const res = await mensajes.POST(req("messages", { body }));
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(422);
    }
    expect(h.ingerir).not.toHaveBeenCalled();
  });

  it("límite de mensajes por visitante", async () => {
    for (let i = 0; i < 20; i++) {
      const r = await mensajes.POST(req("messages", { body: { ...cred(), clientId: `cli-${String(i).padStart(5, "0")}`, text: "hola" } }));
      expect(r.status).toBe(201);
    }
    const res = await mensajes.POST(req("messages", { body: { ...cred(), clientId: "cli-99999", text: "hola" } }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(h.ingerir).toHaveBeenCalledTimes(20);
  });

  it("límite global por IP, antes de tocar nada", async () => {
    for (let i = 0; i < 240; i++) await config.GET(req("config", { ip: "192.0.2.50" }));
    expect((await config.GET(req("config", { ip: "192.0.2.50" }))).status).toBe(429);
  });

  it("un fallo inesperado del núcleo es 500 con CORS (el widget lo ve y reintenta)", async () => {
    h.ingerir.mockRejectedValueOnce(new Error("se cayó la base"));
    const res = await mensajes.POST(req("messages", { body: { ...cred(), clientId: "cli-00001", text: "hola" } }));
    expect(res.status).toBe(500);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITIO);
  });
});

describe("080 · las respuestas", () => {
  it("pasa el cursor, la espera y lo que el widget ya muestra del «escribiendo…»", async () => {
    const respuesta = {
      messages: [{ id: "msg_2", clientId: null, from: "agent", text: "Hello!", at: "2026-11-30T12:00:01.000Z" }],
      typing: false,
    };
    h.novedades.mockResolvedValueOnce(respuesta);
    const after = "2026-11-30T12:00:00.000Z";
    const res = await consulta.POST(req("poll", { body: { ...cred(), after, wait: true, typing: true } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(respuesta);
    expect(h.novedades).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG,
        visitorId: VISITANTE,
        after: new Date(after),
        esperar: true,
        typingVisto: true,
      })
    );
  });

  it("sin firma no se leen las respuestas de nadie", async () => {
    const res = await consulta.POST(req("poll", { body: { visitorId: VISITANTE, token: "y".repeat(43) } }));
    expect(res.status).toBe(401);
    expect(h.novedades).not.toHaveBeenCalled();
  });

  it("un cursor que no es fecha → 422", async () => {
    expect((await consulta.POST(req("poll", { body: { ...cred(), after: "ayer" } }))).status).toBe(422);
  });
});

describe("080 · nombre y correo", () => {
  it("normaliza y guarda", async () => {
    const res = await contacto.POST(
      req("contact", { body: { ...cred(), name: "  Ana   López ", email: " Ana@Engentfy.COM " } })
    );
    expect(res.status).toBe(200);
    expect(h.contacto).toHaveBeenCalledWith({
      organizationId: ORG,
      visitorId: VISITANTE,
      name: "Ana López",
      email: "ana@engentfy.com",
    });
  });

  it("un correo inválido, o ninguno de los dos, es 422", async () => {
    expect((await contacto.POST(req("contact", { body: { ...cred(), email: "no-es-correo" } }))).status).toBe(422);
    expect((await contacto.POST(req("contact", { body: { ...cred() } }))).status).toBe(422);
    expect(h.contacto).not.toHaveBeenCalled();
  });
});
