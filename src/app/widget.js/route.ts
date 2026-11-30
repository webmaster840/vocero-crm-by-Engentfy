import { isChannelEnabled } from "@/server/channels/enabled";
import { WIDGET_JS } from "@/server/web/script";

export const dynamic = "force-dynamic";

/**
 * 080 — El script del widget web. Público: lo carga el sitio del negocio con
 * `<script src=".../widget.js" data-key="wpk_…">`. Sin `web` en `CHANNELS`
 * no existe (404, ADR-001). Caché corta: un arreglo al widget llega a los
 * sitios en minutos, sin que el dueño toque su HTML.
 */
export function GET() {
  if (!isChannelEnabled("web")) return new Response(null, { status: 404 });
  return new Response(WIDGET_JS, {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "public, max-age=300",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "cross-origin",
    },
  });
}
