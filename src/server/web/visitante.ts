import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getEnv } from "@/lib/env";
import { WEB_PREFIX } from "@/server/inbox/identity";

/**
 * 080 — Quién es el visitante del widget.
 *
 * El navegador guarda en `localStorage` un id aleatorio (`visitorId`) y su
 * firma (`token`). El id es la identidad del contacto (`web:<id>`) y por eso
 * se ve en el CRM y viaja al cerebro; la firma NO: es lo que demuestra que
 * quien pregunta por esa conversación es el navegador que la empezó. Sin ella,
 * cualquiera que leyera el id en la bandeja (o en el evento del despacho)
 * podría leer o escribir en nombre del visitante.
 *
 * La firma no se guarda en ninguna parte: se recalcula con un HMAC sobre
 * `organización:visitante`. Lo emite siempre el servidor (`POST
 * /api/widget/session`), así que el id tampoco lo elige el navegador.
 */

/** El id que emite el servidor: 16 bytes aleatorios en base64url (22 caracteres). */
export const VISITOR_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
/** La firma: un HMAC-SHA256 en base64url (43 caracteres). */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function nuevoVisitante(): string {
  return randomBytes(16).toString("base64url");
}

/**
 * La llave del HMAC, derivada del secreto de sesiones y no el secreto tal
 * cual: si un día se filtrara una firma de visitante, no diría nada de las
 * cookies de sesión del equipo.
 */
function llave(): Buffer {
  return createHmac("sha256", getEnv().BETTER_AUTH_SECRET)
    .update("vocero-widget-visitante:v1")
    .digest();
}

export function firmarVisitante(organizationId: string, visitorId: string): string {
  return createHmac("sha256", llave())
    .update(`${organizationId}:${visitorId}`)
    .digest("base64url");
}

/** ¿Este par id + firma lo emitió esta instancia para esta organización? */
export function visitanteValido(
  organizationId: string,
  visitorId: unknown,
  token: unknown
): visitorId is string {
  if (typeof visitorId !== "string" || typeof token !== "string") return false;
  if (!VISITOR_ID_RE.test(visitorId) || !TOKEN_RE.test(token)) return false;
  const esperada = Buffer.from(firmarVisitante(organizationId, visitorId));
  const recibida = Buffer.from(token);
  return esperada.length === recibida.length && timingSafeEqual(esperada, recibida);
}

/** La identidad del contacto en la bandeja. */
export function identidadWeb(visitorId: string): string {
  return `${WEB_PREFIX}${visitorId}`;
}
