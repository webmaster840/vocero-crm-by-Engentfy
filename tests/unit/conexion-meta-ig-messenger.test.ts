import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Engentfy — Instagram y Messenger conectados con una app propia de Meta, y
 * los tres tropiezos que dejaban la bandeja vacía aunque la pantalla dijera
 * «Conectado»:
 *
 *   1. Con «Instagram API with Instagram Login» Meta firma los webhooks con el
 *      secreto de la app de INSTAGRAM, no con el App Secret de Facebook: todas
 *      las entregas caían en 401. La ruta acepta cualquiera de los dos.
 *   2. El `id` de `/me` en graph.instagram.com es el del usuario en la app; el
 *      webhook trae en `entry[].id` el de la cuenta profesional (`user_id`).
 *      Se guarda este último, que es con el que enruta la bandeja.
 *   3. En Messenger se podía guardar el ID del portafolio de negocio en lugar
 *      del de la página (Graph lo lee igual con un token de sistema): los
 *      eventos llegaban y se descartaban por «cuenta desconocida».
 */

const env = vi.hoisted(() => ({
  APP_BASE_URL: "https://crm.ejemplo.test",
  META_WEBHOOK_VERIFY_TOKEN: "verify-token-abc",
  META_APP_SECRET: "secreto-facebook" as string | undefined,
  META_INSTAGRAM_APP_SECRET: undefined as string | undefined,
  META_GRAPH_BASE_URL: "https://graph.facebook.test",
  META_GRAPH_API_VERSION: "v25.0",
}));
vi.mock("@/lib/env", () => ({ getEnv: () => env }));
vi.mock("@/lib/auth/session", () => ({
  UnauthorizedError: class UnauthorizedError extends Error {},
  requireSession: async () => ({ userId: "usr_1", organizationId: "org_a", role: "owner" }),
  getSessionOrNull: async () => ({ userId: "usr_1", organizationId: "org_a", role: "owner" }),
}));
vi.mock("@/server/channels/enabled", () => ({
  isChannelEnabled: () => true,
  channelDisabledResponse: () => new Response(null, { status: 404 }),
}));
const recibirEvento = vi.hoisted(() => vi.fn(async () => Response.json({ received: true })));
vi.mock("@/server/webhooks/recibir", () => ({ recibirEvento }));
vi.mock("@/server/zernio/dispatch", () => ({ isAuthenticZernioDelivery: async () => false }));
vi.mock("@/server/zernio/conexiones", () => ({ ensureWebhookForOrg: async () => null }));
vi.mock("@/server/zernio/cuentas", () => ({ accountHealth: () => null, zernioAccountName: () => null }));
vi.mock("@/server/zernio/guardar", () => ({ resolveZernioAccount: async () => ({ ok: false }) }));
const saveInstagram = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/server/instagram/credentials", () => ({
  getInstagramCredentialsByOrg: async () => null,
  saveInstagramCredentials: saveInstagram,
  tokenLast4: (t: string) => t.slice(-4),
}));
const saveMessenger = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/server/messenger/credentials", () => ({
  getMessengerCredentialsByOrg: async () => null,
  saveMessengerCredentials: saveMessenger,
  tokenLast4: (t: string) => t.slice(-4),
}));

import { POST as webhookIg } from "@/app/api/webhooks/ig/[webhookToken]/route";
import { PUT as guardarInstagram } from "@/app/api/settings/instagram/route";
import { PUT as guardarMessenger } from "@/app/api/settings/messenger/route";

const fetchMock = vi.fn();
beforeEach(() => {
  env.META_APP_SECRET = "secreto-facebook";
  env.META_INSTAGRAM_APP_SECRET = undefined;
  recibirEvento.mockClear();
  saveInstagram.mockClear();
  saveMessenger.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("POST /api/webhooks/ig — la firma", () => {
  const cuerpo = JSON.stringify({ object: "instagram", entry: [{ id: "17841400000000001", messaging: [] }] });
  const firmar = (secreto: string) =>
    `sha256=${createHmac("sha256", secreto).update(cuerpo, "utf8").digest("hex")}`;
  const entregar = (firma: string) =>
    webhookIg(
      new Request("https://crm.ejemplo.test/api/webhooks/ig/verify-token-abc", {
        method: "POST",
        headers: { "content-type": "application/json", "x-hub-signature-256": firma },
        body: cuerpo,
      }),
      { params: Promise.resolve({ webhookToken: "verify-token-abc" }) }
    );

  it("firmado con el secreto de la app de Instagram → entra (antes: 401)", async () => {
    env.META_INSTAGRAM_APP_SECRET = "secreto-instagram";
    const res = await entregar(firmar("secreto-instagram"));
    expect(res.status).toBe(200);
    expect(recibirEvento).toHaveBeenCalledTimes(1);
  });

  it("firmado con el App Secret de Facebook (Instagram vía Facebook Login) → sigue entrando", async () => {
    env.META_INSTAGRAM_APP_SECRET = "secreto-instagram";
    expect((await entregar(firmar("secreto-facebook"))).status).toBe(200);
  });

  it("firma de nadie → 401 y no se guarda nada", async () => {
    env.META_INSTAGRAM_APP_SECRET = "secreto-instagram";
    expect((await entregar(firmar("intruso"))).status).toBe(401);
    expect(recibirEvento).not.toHaveBeenCalled();
  });

  it("sin el secreto de Instagram, una entrega firmada con él se rechaza (el síntoma)", async () => {
    expect((await entregar(firmar("secreto-instagram"))).status).toBe(401);
  });
});

function putJson(handler: (req: Request) => Promise<Response>, body: unknown) {
  return handler(
    new Request("https://crm.ejemplo.test/api/settings/x", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

describe("PUT /api/settings/instagram — qué ID se guarda", () => {
  const conToken = (igUserId: string) => ({ source: "meta", igUserId, token: "IGAA-token-de-prueba" });

  it("guarda el user_id (el que trae el webhook) aunque se haya escrito el id de /me", async () => {
    fetchMock.mockResolvedValue(json({ id: "28974293285584055", user_id: "17841400000000001", username: "engentfy" }));
    const res = await putJson(guardarInstagram, conToken("28974293285584055"));
    expect(res.status).toBe(200);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("fields=id,user_id,username");
    expect(saveInstagram).toHaveBeenCalledWith(
      expect.objectContaining({ igUserId: "17841400000000001", username: "engentfy" })
    );
  });

  it("también acepta que se escriba directamente el user_id", async () => {
    fetchMock.mockResolvedValue(json({ id: "28974293285584055", user_id: "17841400000000001", username: "engentfy" }));
    expect((await putJson(guardarInstagram, conToken("17841400000000001"))).status).toBe(200);
    expect(saveInstagram).toHaveBeenCalledWith(expect.objectContaining({ igUserId: "17841400000000001" }));
  });

  it("si Graph no da user_id, se queda con el id, como antes", async () => {
    fetchMock.mockResolvedValue(json({ id: "28974293285584055", username: "engentfy" }));
    expect((await putJson(guardarInstagram, conToken("28974293285584055"))).status).toBe(200);
    expect(saveInstagram).toHaveBeenCalledWith(expect.objectContaining({ igUserId: "28974293285584055" }));
  });

  it("un ID que no es de ese token → 422 id_mismatch, sin guardar", async () => {
    fetchMock.mockResolvedValue(json({ id: "28974293285584055", user_id: "17841400000000001" }));
    const res = await putJson(guardarInstagram, conToken("999"));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("id_mismatch");
    expect(saveInstagram).not.toHaveBeenCalled();
  });
});

describe("PUT /api/settings/messenger — el ID tiene que ser de una página", () => {
  const conToken = (pageId: string) => ({ source: "meta", pageId, token: "EAAG-token-de-prueba" });

  it("el ID del portafolio de negocio → 422 no_es_pagina, sin guardar", async () => {
    fetchMock.mockResolvedValue(
      json({ id: "1233292012011648", name: "Engentfy - Always Moving Forward", metadata: { type: "business" } })
    );
    const res = await putJson(guardarMessenger, conToken("1233292012011648"));
    expect(res.status).toBe(422);
    const cuerpo = await res.json();
    expect(cuerpo.error.code).toBe("no_es_pagina");
    expect(cuerpo.error.message).toContain("1233292012011648");
    expect(saveMessenger).not.toHaveBeenCalled();
  });

  it("el ID de la página → se guarda con su nombre", async () => {
    fetchMock.mockResolvedValue(json({ id: "910274108834124", name: "Engentfy", metadata: { type: "page" } }));
    const res = await putJson(guardarMessenger, conToken("910274108834124"));
    expect(res.status).toBe(200);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("metadata=1");
    expect(saveMessenger).toHaveBeenCalledWith(
      expect.objectContaining({ pageId: "910274108834124", pageName: "Engentfy" })
    );
  });

  it("un token que Meta rechaza → 422 invalid_token con el motivo de Meta, sin guardar", async () => {
    // Una respuesta nueva por llamada: también falla la comprobación por /me.
    fetchMock.mockImplementation(async () =>
      json(
        {
          error: {
            message:
              "Unsupported get request. Object with ID '910274108834124' does not exist, cannot be loaded due to missing permissions",
            type: "GraphMethodException",
            code: 100,
          },
        },
        400
      )
    );
    const res = await putJson(guardarMessenger, conToken("910274108834124"));
    expect(res.status).toBe(422);
    const cuerpo = await res.json();
    expect(cuerpo.error.code).toBe("invalid_token");
    expect(cuerpo.error.message).toContain("pages_messaging");
    expect(cuerpo.error.message).toContain("missing permissions");
    expect(cuerpo.error.message).not.toContain("EAAG-token-de-prueba");
    expect(saveMessenger).not.toHaveBeenCalled();
  });

  describe("token de página con solo pages_messaging (sin pages_read_engagement)", () => {
    const sinLectura = () =>
      json(
        {
          error: {
            message:
              "(#100) Object does not exist, cannot be loaded due to missing permission or reviewable feature, or does not support this operation. This endpoint requires the 'pages_read_engagement' permission",
            type: "OAuthException",
            code: 100,
          },
        },
        400
      );
    const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));

    it("comprueba con /me que el token es de esa página y guarda, con su nombre", async () => {
      fetchMock
        .mockImplementationOnce(async () => sinLectura())
        .mockImplementationOnce(async () => json({ id: "910274108834124", name: "Engentfy - Always Moving Forward" }));
      const res = await putJson(guardarMessenger, conToken("910274108834124"));
      expect(res.status).toBe(200);
      expect(urls()[1]).toContain("/me?fields=id,name");
      expect(saveMessenger).toHaveBeenCalledWith(
        expect.objectContaining({ pageId: "910274108834124", pageName: "Engentfy - Always Moving Forward" })
      );
    });

    it("si /me tampoco deja leer el nombre, basta con el id", async () => {
      fetchMock
        .mockImplementationOnce(async () => sinLectura())
        .mockImplementationOnce(async () => sinLectura())
        .mockImplementationOnce(async () => json({ id: "910274108834124" }));
      expect((await putJson(guardarMessenger, conToken("910274108834124"))).status).toBe(200);
      expect(urls()[2]).toContain("/me?fields=id");
      expect(saveMessenger).toHaveBeenCalledWith(
        expect.objectContaining({ pageId: "910274108834124", pageName: null })
      );
    });

    it("un token de otra cosa (usuario de sistema, otra página) → 422 id_mismatch, sin guardar", async () => {
      fetchMock
        .mockImplementationOnce(async () => sinLectura())
        .mockImplementationOnce(async () => json({ id: "61597232634259", name: "Engentfy CRM" }));
      const res = await putJson(guardarMessenger, conToken("910274108834124"));
      expect(res.status).toBe(422);
      const cuerpo = await res.json();
      expect(cuerpo.error.code).toBe("id_mismatch");
      expect(cuerpo.error.message).toContain("61597232634259");
      expect(saveMessenger).not.toHaveBeenCalled();
    });

    it("un token vencido o inválido (190) no prueba con /me: 422 invalid_token", async () => {
      fetchMock.mockImplementation(async () =>
        json({ error: { message: "Invalid OAuth access token", type: "OAuthException", code: 190 } }, 400)
      );
      const res = await putJson(guardarMessenger, conToken("910274108834124"));
      expect(res.status).toBe(422);
      expect((await res.json()).error.code).toBe("invalid_token");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  it("si Graph no informa el tipo, no se bloquea (como antes)", async () => {
    fetchMock.mockResolvedValue(json({ id: "910274108834124", name: "Engentfy" }));
    expect((await putJson(guardarMessenger, conToken("910274108834124"))).status).toBe(200);
  });
});
