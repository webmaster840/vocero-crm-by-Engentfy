import { z } from "zod";
import { getEnv } from "@/lib/env";
import { MAX_ORIGENES } from "@/server/web/origen";
import { MAX_SALUDO, SALUDO_DE_FABRICA } from "@/server/web/textos";
import type { Widget } from "@/server/web/widget";

/**
 * 080 — Lo que Ajustes → Widget web lee y escribe. La pantalla nunca ve más
 * que esto: la llave pública (que de todos modos va en el HTML del sitio) y
 * la configuración.
 */

export type AjustesDelWidget = {
  enabled: boolean;
  publicKey: string;
  allowedOrigins: string[];
  greetingEn: string | null;
  greetingEs: string | null;
  askContact: Widget["askContact"];
  /** El saludo que se usa cuando el propio está vacío. */
  defaults: { greetingEn: string; greetingEs: string };
  /** De dónde se carga el script y el snippet listo para pegar. */
  scriptUrl: string;
  snippet: string;
  /** El propio CRM: siempre permitido (la vista previa). */
  crmOrigin: string;
};

export function urlDelScript(): string {
  return `${new URL(getEnv().APP_BASE_URL).origin}/widget.js`;
}

/** El snippet que se pega antes de `</body>`. La llave es pública; nada más viaja. */
export function snippetDelWidget(publicKey: string, scriptUrl: string = urlDelScript()): string {
  return `<script src="${scriptUrl}" data-key="${publicKey}" async></script>`;
}

export function aAjustes(w: Widget): AjustesDelWidget {
  const scriptUrl = urlDelScript();
  return {
    enabled: w.enabled,
    publicKey: w.publicKey,
    allowedOrigins: w.allowedOrigins,
    greetingEn: w.greetingEn,
    greetingEs: w.greetingEs,
    askContact: w.askContact,
    defaults: { greetingEn: SALUDO_DE_FABRICA.en, greetingEs: SALUDO_DE_FABRICA.es },
    scriptUrl,
    snippet: snippetDelWidget(w.publicKey, scriptUrl),
    crmOrigin: new URL(getEnv().APP_BASE_URL).origin,
  };
}

const saludo = z
  .string()
  .max(MAX_SALUDO)
  .transform((t) => t.trim() || null)
  .nullish();

export const esquemaAjustes = z.object({
  enabled: z.boolean().optional(),
  allowedOrigins: z.array(z.string().max(300)).max(MAX_ORIGENES).optional(),
  greetingEn: saludo,
  greetingEs: saludo,
  askContact: z.enum(["off", "optional", "required"]).optional(),
});
