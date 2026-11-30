import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";

/**
 * 080 — La configuración del widget de una organización (`web_widget`).
 *
 * La fila nace la primera vez que alguien abre Ajustes → Widget web, apagada
 * y con su llave pública: así el snippet ya se puede copiar y dejar pegado en
 * el sitio antes de encenderlo.
 */

export type Widget = typeof schema.webWidget.$inferSelect;

export type AskContact = Widget["askContact"];

/** `wpk_` + 24 caracteres base64url. Pública: va en el HTML del sitio. */
export const LLAVE_PUBLICA_RE = /^wpk_[A-Za-z0-9_-]{24}$/;

export function nuevaLlavePublica(): string {
  return `wpk_${randomBytes(18).toString("base64url")}`;
}

export async function widgetDeLaOrganizacion(
  organizationId: string
): Promise<Widget | null> {
  const rows = await getDb()
    .select()
    .from(schema.webWidget)
    .where(scoped(schema.webWidget.organizationId, organizationId))
    .limit(1);
  return rows[0] ?? null;
}

/** La fila de la organización, creándola apagada si todavía no existe. */
export async function asegurarWidget(organizationId: string): Promise<Widget> {
  const previa = await widgetDeLaOrganizacion(organizationId);
  if (previa) return previa;
  await getDb()
    .insert(schema.webWidget)
    .values({
      id: newId("webWidget"),
      organizationId,
      publicKey: nuevaLlavePublica(),
    })
    // Dos pestañas abriendo Ajustes a la vez: gana una, la otra la lee.
    .onConflictDoNothing({ target: schema.webWidget.organizationId });
  const fila = await widgetDeLaOrganizacion(organizationId);
  if (!fila) throw new Error("web_widget no encontrado tras crearlo");
  return fila;
}

/**
 * La entrada de la API pública: la llave del snippet dice de qué organización
 * es el chat, como el `phone_number_id` lo dice en el webhook de WhatsApp.
 */
export async function widgetPorLlave(publicKey: string): Promise<Widget | null> {
  if (!LLAVE_PUBLICA_RE.test(publicKey)) return null;
  const rows = await getDb()
    .select()
    .from(schema.webWidget)
    .where(eq(schema.webWidget.publicKey, publicKey))
    .limit(1);
  return rows[0] ?? null;
}

export type CambiosDelWidget = Partial<
  Pick<Widget, "enabled" | "allowedOrigins" | "greetingEn" | "greetingEs" | "askContact">
>;

export async function guardarWidget(
  organizationId: string,
  cambios: CambiosDelWidget
): Promise<Widget> {
  await asegurarWidget(organizationId);
  await getDb()
    .update(schema.webWidget)
    .set({ ...cambios, updatedAt: new Date() })
    .where(scoped(schema.webWidget.organizationId, organizationId));
  const fila = await widgetDeLaOrganizacion(organizationId);
  if (!fila) throw new Error("web_widget no encontrado tras guardarlo");
  return fila;
}

/**
 * Llave nueva. El snippet viejo deja de funcionar al instante (su llave ya no
 * existe): es para cuando alguien la copió a un sitio que no debía.
 */
export async function rotarLlave(organizationId: string): Promise<Widget> {
  await asegurarWidget(organizationId);
  await getDb()
    .update(schema.webWidget)
    .set({ publicKey: nuevaLlavePublica(), updatedAt: new Date() })
    .where(scoped(schema.webWidget.organizationId, organizationId));
  const fila = await widgetDeLaOrganizacion(organizationId);
  if (!fila) throw new Error("web_widget no encontrado tras rotar la llave");
  return fila;
}
