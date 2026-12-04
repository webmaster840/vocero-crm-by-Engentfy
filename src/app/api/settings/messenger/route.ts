import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { graphRequest, MetaApiError } from "@/lib/meta/client";
import {
  getMessengerCredentialsByOrg,
  saveMessengerCredentials,
  tokenLast4,
} from "@/server/messenger/credentials";
import {
  channelDisabledResponse,
  isChannelEnabled,
} from "@/server/channels/enabled";
import { ensureWebhookForOrg } from "@/server/zernio/conexiones";
import { accountHealth, zernioAccountName } from "@/server/zernio/cuentas";
import { resolveZernioAccount } from "@/server/zernio/guardar";

export const dynamic = "force-dynamic";

/** 017 — Estado de la conexión de Messenger (el token nunca sale entero). */
export const GET = withAuth(async (session) => {
  if (!isChannelEnabled("messenger")) return channelDisabledResponse();
  const creds = await getMessengerCredentialsByOrg(session.organizationId);
  if (!creds) return Response.json({ connection: null });
  return Response.json({
    connection: {
      source: creds.source,
      pageId: creds.pageId,
      pageName: creds.pageName,
      accountRef: creds.accountRef,
      status: creds.status,
      tokenLast4: tokenLast4(creds.token),
    },
  });
});

const putSchema = z.object({
  source: z.enum(["zernio", "meta"]).default("meta"),
  pageId: z.string().trim().min(1).nullish(),
  accountRef: z.string().trim().min(1).nullish(),
  token: z.string().trim().min(1),
  webhookSecret: z.string().trim().min(1).nullish(),
});

/**
 * Guarda la conexión validando ANTES contra la plataforma, igual que el wizard
 * de WhatsApp: un token que no sirve no llega a la base. Solo el propietario
 * de la organización puede hacerlo.
 */
export const PUT = withAuth(async (session, req: Request) => {
  if (!isChannelEnabled("messenger")) return channelDisabledResponse();
  if (session.role !== "owner") {
    return apiError(403, "forbidden", "Solo el propietario puede conectar la página");
  }
  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;
  // `.default()` deja el tipo opcional aunque Zod siempre lo rellene: se fija
  // aquí para que el resto del handler trabaje con un valor cerrado.
  const data = { ...body.data, source: body.data.source ?? "meta" };

  if (data.source === "meta" && !data.pageId) {
    return apiError(
      422,
      "invalid_body",
      "En modo Meta hace falta el ID de la página"
    );
  }

  const previa = await getMessengerCredentialsByOrg(session.organizationId);
  // Sin secreto nuevo se conserva el que había: reconectar no debe apagar la
  // verificación de firma.
  const webhookSecret =
    data.webhookSecret ??
    (previa?.source === data.source ? previa.webhookSecret : null) ??
    null;

  if (data.source === "zernio") {
    // 023: la cuenta se resuelve contra Zernio, no se guarda a ciegas. De ahí
    // salen también la página y su nombre.
    const cuenta = await resolveZernioAccount(data.token, data.accountRef, "messenger");
    if (!cuenta.ok) return cuenta.response;
    const pageName = zernioAccountName(cuenta.account);

    await saveMessengerCredentials({
      organizationId: session.organizationId,
      source: "zernio",
      pageId: cuenta.account.metadata?.selectedPageId ?? data.pageId ?? null,
      pageName,
      accountRef: cuenta.account._id,
      token: data.token,
      webhookSecret,
    });
    const webhook = await ensureWebhookForOrg(session.organizationId, {
      secret: data.webhookSecret,
    });
    return Response.json({
      ok: true,
      pageName,
      accountRef: cuenta.account._id,
      accountName: pageName,
      health: accountHealth(cuenta.account, "messenger"),
      webhook,
    });
  }

  const check = await verify(data);
  if (!check.ok) return apiError(check.status, check.code, check.message);

  await saveMessengerCredentials({
    organizationId: session.organizationId,
    source: "meta",
    pageId: data.pageId ?? null,
    pageName: check.pageName,
    accountRef: null,
    token: data.token,
    webhookSecret,
  });

  return Response.json({ ok: true, pageName: check.pageName });
});

type Check =
  | { ok: true; pageName: string | null }
  | { ok: false; status: number; code: string; message: string };

type VerifyInput = Omit<z.infer<typeof putSchema>, "source"> & {
  source: "zernio" | "meta";
};

/**
 * Fuente Meta: el token debe poder usar la mensajería de ESA página.
 *
 * Engentfy: la prueba es leer el perfil de Messenger de la página, que solo
 * pide `pages_messaging` (lo único que hace falta para recibir y contestar).
 * Comprobado con un token real generado en Messenger → Configuración de la
 * API → Generar: esa lectura funciona con la página del token y falla (#100)
 * con el ID del portafolio de negocio o con el de otra página. Leer la página
 * (`{page}?fields=…`, y también `/me`) pide `pages_read_engagement`, que ese
 * token no trae: validar así rechazaba un token bueno, y con un token de
 * sistema dejaba guardar el ID del portafolio, cuyos eventos se descartaban
 * por «cuenta desconocida».
 */
async function verify(data: VerifyInput): Promise<Check> {
  try {
    await graphRequest(`${data.pageId}/messenger_profile?fields=get_started`, {
      token: data.token,
    });
  } catch (err) {
    return translate(
      err,
      `Meta no deja usar ese token con la mensajería de ${data.pageId}. Revisa que el ID sea el de la ` +
        "página (no el del portafolio de negocio) y que el token sea el de esa página, generado en " +
        "Messenger → Configuración de la API → Generar, con el permiso pages_messaging"
    );
  }
  return { ok: true, pageName: await nombreDeLaPagina(data) };
}

/**
 * El nombre solo adorna la tarjeta de la conexión, y leerlo pide
 * `pages_read_engagement`: si no se puede, la conexión se guarda sin él.
 */
async function nombreDeLaPagina(data: VerifyInput): Promise<string | null> {
  try {
    const res = await graphRequest<{ name?: string }>(`${data.pageId}?fields=id,name`, {
      token: data.token,
    });
    return res.name?.trim() || null;
  } catch {
    return null;
  }
}

function translate(err: unknown, invalidMessage: string): Check {
  if (err instanceof MetaApiError) {
    if (err.status === 0 || err.status >= 500) {
      return {
        ok: false,
        status: 503,
        code: "platform_unavailable",
        message: "No se pudo contactar la plataforma; intenta de nuevo",
      };
    }
    // Engentfy: el motivo de Meta («Object … does not exist … missing
    // permissions», «Invalid OAuth access token»…) dice si el token es de
    // otra página, de un usuario sin acceso o está mal copiado. Meta no
    // repite el token en sus mensajes de error.
    const motivo = err.message.trim().slice(0, 240);
    return {
      ok: false,
      status: 422,
      code: "invalid_token",
      message: motivo ? `${invalidMessage}. Meta responde: «${motivo}»` : invalidMessage,
    };
  }
  throw err;
}
