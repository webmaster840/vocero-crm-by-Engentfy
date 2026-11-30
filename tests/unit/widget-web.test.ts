import { describe, expect, it } from "vitest";
import { Script, createContext, runInContext } from "node:vm";
import { CHANNEL_LABEL, CHANNEL_ORDER, isChannel } from "@/lib/channels";
import { settingsSections } from "@/lib/nav";
import { channelMark } from "@/components/channel-badge";
import { sinVentana } from "@/components/inbox/helpers";
import {
  MAX_TEXT_CHARS_ANY_CHANNEL,
  capabilitiesFor,
  windowMsFor,
} from "@/server/channels/capabilities";
import { parseChannels } from "@/server/channels/enabled";
import { healthFeatures } from "@/server/health";
import { WEB_PREFIX, parseIdentity } from "@/server/inbox/identity";
import { replyWindow, windowExpiresAt, windowRemainingMs } from "@/server/inbox/window";
import { ZERNIO_CHANNELS } from "@/server/zernio/conexiones";
import { aMensajeDelWidget, clientIdDe, idEntrante } from "@/server/web/mensajes";
import {
  coincideOrigen,
  normalizarOrigen,
  origenPermitido,
  parsearOrigenes,
} from "@/server/web/origen";
import { WIDGET_JS } from "@/server/web/script";
import { SALUDO_DE_FABRICA, saludoDe } from "@/server/web/textos";
import { LLAVE_PUBLICA_RE, nuevaLlavePublica } from "@/server/web/widget";
import { snippetDelWidget } from "@/server/web/ajustes";

/** 080 — El widget web: el canal, los orígenes y el script, sin base de datos. */

describe("080 · el canal web en el catálogo", () => {
  it("existe, va al final, se enciende con CHANNELS y tiene nombre y distintivo", () => {
    expect(isChannel("web")).toBe(true);
    expect(CHANNEL_ORDER.at(-1)).toBe("web");
    expect(CHANNEL_LABEL.web).toBe("Web");
    expect(parseChannels("whatsapp,web").has("web")).toBe(true);
    expect(parseChannels(undefined).has("web")).toBe(false);
    expect(parseChannels("whatsapp,instagram").has("web")).toBe(false);
    expect(channelMark("web")).not.toBeNull();
    expect(healthFeatures({ CHANNELS: "web" }).channels).toEqual(["whatsapp", "web"]);
  });

  it("no tiene ventana: el negocio contesta cuando sea y nada calcula una fecha inválida", () => {
    const caps = capabilitiesFor("web");
    expect(caps.windowMs).toBeNull();
    expect(windowMsFor("web")).toBe(Number.POSITIVE_INFINITY);
    const haceUnMes = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    expect(replyWindow("web", haceUnMes)).toMatchObject({ standardOpen: true, operatorOpen: true });
    // El despacho manda `windowExpiresAt`: con ventana infinita es null, no un RangeError.
    expect(windowExpiresAt(haceUnMes, windowMsFor("web"))).toBeNull();
    expect(sinVentana(windowRemainingMs(haceUnMes, new Date(), windowMsFor("web")))).toBe(true);
    // Un canal con ventana sigue contando horas.
    expect(sinVentana(windowRemainingMs(new Date(), new Date(), windowMsFor("whatsapp")))).toBe(false);
  });

  it("solo texto plano, sin acuses ni citas, y no cambia el tope global de la API", () => {
    const caps = capabilitiesFor("web");
    expect(caps.textFormat).toBe("plain");
    expect(caps.outboundMedia).toBe(false);
    expect(caps.structuredMessages).toBe(false);
    expect(caps.deliveryReceipts).toBe(false);
    expect(caps.quoteReplies).toBe(false);
    expect(MAX_TEXT_CHARS_ANY_CHANNEL).toBe(6000);
  });

  it("la identidad `web:` no se reconcilia con WhatsApp y el widget no es de Zernio", () => {
    expect(WEB_PREFIX).toBe("web:");
    expect(parseIdentity("web:AbCdEfGhIjKlMnOpQrStUv")).toBeNull();
    expect(ZERNIO_CHANNELS).not.toContain("web");
  });

  it("Ajustes: «Widget web» y «Estado» solo con el canal encendido", () => {
    const con = settingsSections({ web: true }).find((s) => s.title === "Canales")!;
    expect(con.links.map((l) => l.href)).toEqual([
      "/settings/channels",
      "/settings/whatsapp",
      "/settings/web-widget",
    ]);
    const sin = settingsSections({}).find((s) => s.title === "Canales")!;
    expect(sin.links.map((l) => l.href)).toEqual(["/settings/whatsapp"]);
  });
});

describe("080 · orígenes permitidos (CORS)", () => {
  it("normaliza lo que escribe una persona", () => {
    expect(normalizarOrigen("https://Engentfy.com/")).toBe("https://engentfy.com");
    expect(normalizarOrigen("engentfy.com")).toBe("https://engentfy.com");
    expect(normalizarOrigen("  http://localhost:4000  ")).toBe("http://localhost:4000");
    expect(normalizarOrigen("https://engentfy.com:443")).toBe("https://engentfy.com");
    expect(normalizarOrigen("https://*.Engentfy.com")).toBe("https://*.engentfy.com");
  });

  it("rechaza rutas, consultas, credenciales, esquemas raros y comodines peligrosos", () => {
    for (const malo of [
      "",
      "https://engentfy.com/blog",
      "https://engentfy.com/?a=1",
      "https://user:pass@engentfy.com",
      "javascript:alert(1)",
      "ftp://engentfy.com",
      "https://*.com",
      "https://eng*.com",
      "https://a.*.engentfy.com",
      "*",
    ]) {
      expect(normalizarOrigen(malo), malo).toBeNull();
    }
  });

  it("separa válidos de inválidos y quita repetidos", () => {
    expect(
      parsearOrigenes(["https://engentfy.com", "engentfy.com/", "https://x.com/ruta", " "])
    ).toEqual({ validos: ["https://engentfy.com"], invalidos: ["https://x.com/ruta"] });
  });

  it("el comodín cubre subdominios a cualquier profundidad, no el dominio pelado ni un parecido", () => {
    const regla = "https://*.engentfy.com";
    expect(coincideOrigen("https://www.engentfy.com", regla)).toBe(true);
    expect(coincideOrigen("https://a.b.engentfy.com", regla)).toBe(true);
    expect(coincideOrigen("https://engentfy.com", regla)).toBe(false);
    expect(coincideOrigen("https://malengentfy.com", regla)).toBe(false);
    expect(coincideOrigen("http://www.engentfy.com", regla)).toBe(false);
    expect(coincideOrigen("https://www.engentfy.com.evil.com", regla)).toBe(false);
  });

  it("decide a quién se le contesta", () => {
    const lista = ["https://engentfy.com", "https://*.engentfy.com"];
    const crm = "https://crm.engentfy.com";
    expect(origenPermitido("https://engentfy.com", lista, crm)).toBe(true);
    expect(origenPermitido("https://blog.engentfy.com", lista, crm)).toBe(true);
    expect(origenPermitido("https://otro-sitio.com", lista, crm)).toBe(false);
    // El propio CRM siempre (vista previa), aunque la lista esté vacía.
    expect(origenPermitido("https://crm.engentfy.com", [], crm)).toBe(true);
    // Sin Origin no es un navegador en otro sitio: no lleva CORS y nadie lee la respuesta.
    expect(origenPermitido(null, [], crm)).toBe(true);
    // `Origin: null` (iframe sandbox, file://) jamás.
    expect(origenPermitido("null", ["https://null"], crm)).toBe(false);
  });
});

describe("080 · llaves, saludos y snippet", () => {
  it("la llave pública tiene la forma que valida la API", () => {
    const k = nuevaLlavePublica();
    expect(k).toMatch(LLAVE_PUBLICA_RE);
    expect(nuevaLlavePublica()).not.toBe(k);
  });

  it("el saludo propio gana; vacío, el de fábrica en cada idioma", () => {
    expect(saludoDe({ greetingEn: null, greetingEs: "  " }, "es")).toBe(SALUDO_DE_FABRICA.es);
    expect(saludoDe({ greetingEn: "Hey there", greetingEs: null }, "en")).toBe("Hey there");
    expect(SALUDO_DE_FABRICA.en).toMatch(/help/i);
  });

  it("el snippet solo lleva la URL del script y la llave pública", () => {
    expect(snippetDelWidget("wpk_abcdefghijklmnopqrstuvwx", "https://crm.engentfy.com/widget.js")).toBe(
      '<script src="https://crm.engentfy.com/widget.js" data-key="wpk_abcdefghijklmnopqrstuvwx" async></script>'
    );
  });
});

describe("080 · lo que ve el visitante", () => {
  it("el id de plataforma del entrante lleva visitante y clientId, y se puede volver", () => {
    const id = idEntrante("Vis_123456789012345", "cli-0001");
    expect(id).toBe("web_Vis_123456789012345_cli-0001");
    expect(clientIdDe("Vis_123456789012345", id)).toBe("cli-0001");
    expect(clientIdDe("Otro_12345678901234", id)).toBeNull();
    expect(clientIdDe("Vis_123456789012345", null)).toBeNull();
  });

  it("el DTO no enseña estados internos ni quién del equipo escribió", () => {
    const at = new Date("2026-11-30T12:00:00.000Z");
    expect(
      aMensajeDelWidget("Vis_123456789012345", {
        id: "msg_1",
        direction: "in",
        text: "hola",
        waMessageId: "web_Vis_123456789012345_cli-1",
        createdAt: at,
      })
    ).toEqual({ id: "msg_1", clientId: "cli-1", from: "visitor", text: "hola", at: at.toISOString() });
    const salida = aMensajeDelWidget("Vis_123456789012345", {
      id: "msg_2",
      direction: "out",
      text: "¡Hola!",
      waMessageId: "web_out_x",
      createdAt: at,
    });
    expect(salida).toEqual({ id: "msg_2", clientId: null, from: "agent", text: "¡Hola!", at: at.toISOString() });
    expect(Object.keys(salida).sort()).toEqual(["at", "clientId", "from", "id", "text"]);
  });
});

/** Corre el script como lo haría un navegador en modo prueba y devuelve sus funciones puras. */
function nucleoDelScript() {
  const ventana: Record<string, unknown> = { __voceroWidgetTest: true };
  ventana.window = ventana;
  const ctx = createContext({ window: ventana, document: {}, URL, Uint8Array, Math, JSON, String, Array });
  runInContext(WIDGET_JS, ctx);
  return ventana.__voceroWidgetCore as {
    TEXTOS: Record<"en" | "es", Record<string, string>>;
    idioma: (l: string[]) => "en" | "es";
    colorValido: (c: unknown) => boolean;
    correoValido: (c: unknown) => boolean;
    enlaceSeguro: (h: string) => boolean;
    trozos: (t: string) => { t: "text" | "link"; v: string; href?: string }[];
    fusionar: (
      lista: Record<string, unknown>[],
      nuevos: Record<string, unknown>[]
    ) => Record<string, unknown>[];
    nuevoId: () => string;
  };
}

describe("080 · el script embebible", () => {
  it("es JavaScript válido y autocontenido", () => {
    expect(() => new Script(WIDGET_JS)).not.toThrow();
  });

  it("guardarraíl XSS: jamás inserta HTML ni evalúa código", () => {
    for (const prohibido of [
      "innerHTML",
      "outerHTML",
      "insertAdjacentHTML",
      "document.write",
      "eval(",
      "new Function",
    ]) {
      expect(WIDGET_JS.includes(prohibido), prohibido).toBe(false);
    }
  });

  it("no lleva secretos: solo la llave pública que trae el snippet", () => {
    expect(WIDGET_JS).not.toMatch(/BOT_API_KEY|BETTER_AUTH|ENCRYPTION_KEY|x-api-key/i);
  });

  it("inglés por defecto, español si el navegador lo prefiere", () => {
    const c = nucleoDelScript();
    expect(c.idioma(["es-MX", "en"])).toBe("es");
    expect(c.idioma(["en-US", "es"])).toBe("en");
    expect(c.idioma(["fr-FR"])).toBe("en");
    expect(c.idioma([])).toBe("en");
    expect(Object.keys(c.TEXTOS.es).sort()).toEqual(Object.keys(c.TEXTOS.en).sort());
  });

  it("valida colores y correos antes de usarlos", () => {
    const c = nucleoDelScript();
    expect(c.colorValido("#2563eb")).toBe(true);
    expect(c.colorValido("red;background:url(x)")).toBe(false);
    expect(c.correoValido("ana@engentfy.com")).toBe(true);
    expect(c.correoValido("ana@")).toBe(false);
  });

  it("los enlaces salen solo con http(s) y el resto queda como texto", () => {
    const c = nucleoDelScript();
    expect(c.trozos("Mira https://engentfy.com/precios, y www.engentfy.com.")).toEqual([
      { t: "text", v: "Mira " },
      { t: "link", v: "https://engentfy.com/precios", href: "https://engentfy.com/precios" },
      { t: "text", v: ", y " },
      { t: "link", v: "www.engentfy.com", href: "https://www.engentfy.com" },
      { t: "text", v: "." },
    ]);
    // Un intento de inyección es texto: el script lo pinta con textContent.
    expect(c.trozos('<img src=x onerror="alert(1)">')).toEqual([
      { t: "text", v: '<img src=x onerror="alert(1)">' },
    ]);
    expect(c.trozos("javascript:alert(1)")).toEqual([{ t: "text", v: "javascript:alert(1)" }]);
    expect(c.enlaceSeguro("javascript:alert(1)")).toBe(false);
  });

  it("fusiona sin duplicar y reemplaza la burbuja optimista por su eco", () => {
    const c = nucleoDelScript();
    const optimista = { id: null, clientId: "cli-1", from: "visitor", text: "hola", estado: "enviando" };
    const eco = { id: "msg_1", clientId: "cli-1", from: "visitor", text: "hola", at: "2026-11-30T12:00:00.000Z" };
    const respuesta = { id: "msg_2", clientId: null, from: "agent", text: "¡Hola!", at: "2026-11-30T12:00:01.000Z" };
    const una = c.fusionar([optimista], [eco, respuesta]);
    expect(una.map((m) => m.id)).toEqual(["msg_1", "msg_2"]);
    expect(una[0]!.estado).toBe("ok");
    // La misma respuesta otra vez (el `after` es inclusivo) no se duplica.
    expect(c.fusionar(una, [respuesta]).length).toBe(2);
    // Algo raro del servidor no se cuela.
    expect(c.fusionar([], [{ text: "sin id" }, null as unknown as Record<string, unknown>]).length).toBe(0);
  });

  it("los clientId que genera caben en lo que acepta la API", () => {
    const c = nucleoDelScript();
    expect(c.nuevoId()).toMatch(/^[A-Za-z0-9_-]{8,40}$/);
  });
});
