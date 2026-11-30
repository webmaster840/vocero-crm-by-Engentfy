import type { Widget } from "@/server/web/widget";

/**
 * 080 — Los saludos del widget. Inglés por defecto (el sitio y el agente del
 * negocio lo son) y español para quien navega en español; el dueño puede
 * escribir los suyos en Ajustes → Widget web. Los demás textos del widget
 * (botones, formulario, errores) viven en el propio script (`script.ts`).
 */

export type IdiomaWidget = "en" | "es";

export const SALUDO_DE_FABRICA: Record<IdiomaWidget, string> = {
  en: "Hi! 👋 How can we help you today?",
  es: "¡Hola! 👋 ¿En qué podemos ayudarte hoy?",
};

/** Lo más largo que puede ser un saludo propio. */
export const MAX_SALUDO = 500;

export function saludoDe(
  widget: Pick<Widget, "greetingEn" | "greetingEs">,
  idioma: IdiomaWidget
): string {
  const propio = (idioma === "es" ? widget.greetingEs : widget.greetingEn)?.trim();
  return propio || SALUDO_DE_FABRICA[idioma];
}
