import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 080 — El widget web del lado del CRM: lo que entra va por el MISMO núcleo de
 * ingesta que los demás canales, la espera larga despierta con la respuesta o
 * con el «escribiendo…», y la respuesta del agente sale por `sendText` sin
 * transporte (queda en el hilo, marcada como enviada).
 */

const h = vi.hoisted(() => ({
  env: {
    APP_BASE_URL: "https://crm.engentfy.com",
    BETTER_AUTH_SECRET: "secreto-de-prueba-de-sesiones-0123456789",
    CHANNELS: "whatsapp,web" as string | undefined,
  },
  /** Lo que devuelve cada consulta a la base, en orden. */
  cola: [] as unknown[][],
  insertados: [] as Record<string, unknown>[],
  ingest: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ getEnv: () => h.env }));
vi.mock("@/server/inbox/ingest", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/inbox/ingest")>();
  return { ...original, ingestInboundMessage: h.ingest };
});

/**
 * Una base de mentira: cada consulta (select, insert, update…) es una cadena
 * a la que se le puede pedir cualquier método y que, al esperarla, devuelve
 * lo siguiente de la cola. Lo insertado queda en `h.insertados`.
 */
function cadena(): unknown {
  const c: Record<string | symbol, unknown> = {};
  const proxy: unknown = new Proxy(c, {
    get(_t, prop) {
      if (prop === "then") {
        return (ok: (v: unknown) => void, ko: (e: unknown) => void) =>
          Promise.resolve(h.cola.shift() ?? []).then(ok, ko);
      }
      if (prop === "values") {
        return (v: Record<string, unknown>) => {
          h.insertados.push(v);
          return proxy;
        };
      }
      return () => proxy;
    },
  });
  return proxy;
}
vi.mock("@/lib/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...original,
    getDb: () => ({
      select: () => cadena(),
      insert: () => cadena(),
      update: () => cadena(),
      delete: () => cadena(),
    }),
  };
});

import { publish } from "@/server/events/bus";
import { SendError, sendText } from "@/server/inbox/send";
import { estaEscribiendo, marcarEscribiendo } from "@/server/web/escribiendo";
import { ingerirMensajeWeb, novedadesDelVisitante } from "@/server/web/mensajes";
import { mostrarEscribiendo } from "@/server/whatsapp/escribiendo";

const ORG = "org_engentfy";
const VIS = "VisitanteDePrueba0001";
const CONV = "cv_web_1";

const fila = (id: string, direction: "in" | "out", text: string, ms: number) => ({
  id,
  direction,
  text,
  waMessageId: direction === "in" ? `web_${VIS}_cli-${id}` : `web_out_${id}`,
  createdAt: new Date(Date.UTC(2026, 10, 30, 12, 0, 0, ms)),
});

beforeEach(() => {
  h.env.CHANNELS = "whatsapp,web";
  h.cola = [];
  h.insertados = [];
  h.ingest.mockReset().mockResolvedValue(undefined);
});

describe("080 · lo que escribe el visitante entra por el núcleo de ingesta", () => {
  it("contacto `web:<id>`, canal web, id idempotente y texto", async () => {
    await ingerirMensajeWeb({ organizationId: ORG, visitorId: VIS, clientId: "cli-00001", text: "Hola" });
    expect(h.ingest).toHaveBeenCalledTimes(1);
    const arg = h.ingest.mock.calls[0]![0];
    expect(arg).toMatchObject({
      organizationId: ORG,
      identity: { identity: `web:${VIS}`, channel: "web", phone: null, waUserId: null },
      waMessageId: `web_${VIS}_cli-00001`,
      type: "text",
      text: "Hola",
    });
    // Segundos desde epoch, como el resto de canales.
    expect(Number(arg.timestamp)).toBeGreaterThan(1_700_000_000);
  });
});

describe("080 · las respuestas para el widget", () => {
  it("sin conversación todavía: nada, sin esperar", async () => {
    h.cola = [[]]; // ningún contacto web con esa identidad
    const t0 = Date.now();
    await expect(
      novedadesDelVisitante({ organizationId: ORG, visitorId: VIS, after: null, esperar: true })
    ).resolves.toEqual({ messages: [], typing: false });
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it("el historial sale en orden y con la forma del widget", async () => {
    // contacto, conversación, mensajes (la consulta inicial los pide del más nuevo al más viejo)
    h.cola = [[{ id: "ct_1" }], [{ id: CONV }], [fila("m2", "out", "Hi!", 500), fila("m1", "in", "Hola", 0)]];
    const r = await novedadesDelVisitante({ organizationId: ORG, visitorId: VIS, after: null, esperar: false });
    expect(r.typing).toBe(false);
    expect(r.messages.map((m) => [m.id, m.from, m.clientId])).toEqual([
      ["m1", "visitor", "cli-m1"],
      ["m2", "agent", null],
    ]);
  });

  it("la espera larga despierta con la respuesta del agente", async () => {
    const after = new Date(Date.UTC(2026, 10, 30, 12, 0, 0, 0));
    const eco = fila("m1", "in", "Hola", 0);
    const respuesta = fila("m2", "out", "Hello! I'm Sofia.", 900);
    // contacto, conversación, primera lectura (solo el eco, que ya tiene), segunda lectura
    h.cola = [[{ id: "ct_1" }], [{ id: CONV }], [eco], [eco, respuesta]];
    const promesa = novedadesDelVisitante({
      organizationId: ORG,
      visitorId: VIS,
      after,
      esperar: true,
      esperaMs: 5000,
    });
    await new Promise((r) => setTimeout(r, 30));
    publish(ORG, { type: "message.new", data: { conversationId: "cv_otra", message: {} } });
    publish(ORG, { type: "message.new", data: { conversationId: CONV, message: {} } });
    const r = await promesa;
    expect(r.messages.map((m) => m.text)).toEqual(["Hola", "Hello! I'm Sofia."]);
  });

  it("la espera larga despierta con el «escribiendo…» y vence sola si no pasa nada", async () => {
    const after = new Date(Date.UTC(2026, 10, 30, 12, 0, 0, 0));
    const eco = fila("m1", "in", "Hola", 0);
    h.cola = [[{ id: "ct_1" }], [{ id: CONV }], [eco], [eco]];
    const promesa = novedadesDelVisitante({ organizationId: ORG, visitorId: VIS, after, esperar: true, esperaMs: 5000 });
    await new Promise((r) => setTimeout(r, 30));
    marcarEscribiendo(CONV);
    expect(await promesa).toEqual({ messages: [expect.objectContaining({ id: "m1" })], typing: true });

    // Ya lo muestra: no vuelve al instante por lo mismo, espera hasta el plazo.
    h.cola = [[{ id: "ct_1" }], [{ id: CONV }], [eco], [eco]];
    const t0 = Date.now();
    const r = await novedadesDelVisitante({
      organizationId: ORG,
      visitorId: VIS,
      after,
      esperar: true,
      typingVisto: true,
      esperaMs: 150,
    });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(140);
    expect(r.typing).toBe(true);
  });
});

describe("080 · el CRM contesta por el widget", () => {
  const conversacion = {
    id: CONV,
    organizationId: ORG,
    channel: "web",
    isTest: false,
    lastInboundAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000),
    channelThreadRef: null,
  };
  const contacto = { id: "ct_1", waIdentity: `web:${VIS}`, phone: null, waUserId: null };

  it("sale sin tocar a Meta: queda en el hilo como enviada y apaga el «escribiendo…»", async () => {
    marcarEscribiendo(CONV);
    const guardado = { ...fila("m9", "out", "Hello!", 0), conversationId: CONV, type: "text", status: "sent" };
    // prepareSend, insert del mensaje, update de la conversación
    h.cola = [[{ conversation: conversacion, contact: contacto }], [guardado], []];
    const fetchEspia = vi.spyOn(globalThis, "fetch");
    const r = await sendText({ conversationId: CONV, organizationId: ORG, text: "**Hello!**", aiGenerated: true });
    expect(r.messageId).toBe("m9");
    const mensaje = h.insertados[0]!;
    expect(mensaje.waMessageId).toMatch(/^web_out_[A-Za-z0-9_-]{20}$/);
    expect(mensaje.status).toBe("sent");
    expect(mensaje.direction).toBe("out");
    // 024: el texto de la IA sale sin marcas en un canal sin formato, aunque la última
    // vez que escribió el visitante fue hace 40 días (no hay ventana que cerrar).
    expect(mensaje.text).toBe("Hello!");
    expect(fetchEspia).not.toHaveBeenCalled();
    expect(estaEscribiendo(CONV)).toBe(false);
    fetchEspia.mockRestore();
  });

  it("con el canal apagado, el envío falla claro", async () => {
    h.env.CHANNELS = "whatsapp";
    h.cola = [[{ conversation: conversacion, contact: contacto }]];
    await expect(
      sendText({ conversationId: CONV, organizationId: ORG, text: "hola" })
    ).rejects.toMatchObject({ code: "not_connected" } satisfies Partial<SendError>);
  });

  it("una conversación del Laboratorio sigue sin poder salir (guardarraíl)", async () => {
    h.cola = [[{ conversation: { ...conversacion, isTest: true }, contact: contacto }]];
    await expect(
      sendText({ conversationId: CONV, organizationId: ORG, text: "hola" })
    ).rejects.toMatchObject({ code: "sandbox_violation" });
  });

  it("«escribiendo…» en el widget lo recuerda el CRM, sin llamar a Meta", async () => {
    const r = await mostrarEscribiendo(ORG, { id: "cv_web_2", isTest: false, channel: "web" });
    expect(r).toEqual({ ok: true });
    expect(estaEscribiendo("cv_web_2")).toBe(true);
    expect(await mostrarEscribiendo(ORG, { id: "cv_web_3", isTest: true, channel: "web" })).toEqual({
      ok: false,
      reason: "sandbox",
    });
    expect(estaEscribiendo("cv_web_3")).toBe(false);
  });
});
