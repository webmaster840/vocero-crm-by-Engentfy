import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { canConfigure } from "@/lib/auth/roles";
import { channelDisabledResponse, isChannelEnabled } from "@/server/channels/enabled";
import { aAjustes, esquemaAjustes } from "@/server/web/ajustes";
import { parsearOrigenes } from "@/server/web/origen";
import {
  asegurarWidget,
  guardarWidget,
  rotarLlave,
  type CambiosDelWidget,
} from "@/server/web/widget";

export const dynamic = "force-dynamic";

/**
 * 080 — Ajustes → Widget web. Leer lo puede cualquiera del equipo (la llave
 * es pública: va en el HTML del sitio); cambiarlo, quien configura.
 */
export const GET = withAuth(async (session) => {
  if (!isChannelEnabled("web")) return channelDisabledResponse();
  const widget = await asegurarWidget(session.organizationId);
  return Response.json({ widget: aAjustes(widget), canManage: canConfigure(session.role) });
});

export const PUT = withAuth(async (session, req: Request) => {
  if (!isChannelEnabled("web")) return channelDisabledResponse();
  if (!canConfigure(session.role)) {
    return apiError(403, "forbidden", "Solo quien configura puede cambiar el widget");
  }
  const body = await parseBody(req, esquemaAjustes);
  if (!body.ok) return body.response;

  const cambios: CambiosDelWidget = {};
  if (body.data.enabled !== undefined) cambios.enabled = body.data.enabled;
  if (body.data.askContact !== undefined) cambios.askContact = body.data.askContact;
  if (body.data.greetingEn !== undefined) cambios.greetingEn = body.data.greetingEn;
  if (body.data.greetingEs !== undefined) cambios.greetingEs = body.data.greetingEs;
  if (body.data.allowedOrigins !== undefined) {
    const { validos, invalidos } = parsearOrigenes(body.data.allowedOrigins);
    if (invalidos.length > 0) {
      return apiError(
        422,
        "invalid_origin",
        `No son orígenes válidos: ${invalidos.join(", ")}. Escribe el dominio con su esquema, sin ruta (https://tusitio.com o https://*.tusitio.com)`
      );
    }
    cambios.allowedOrigins = validos;
  }

  const widget = await guardarWidget(session.organizationId, cambios);
  return Response.json({ widget: aAjustes(widget), canManage: true });
});

const esquemaAccion = z.object({ action: z.literal("rotate_key") });

/** Llave nueva: el snippet viejo deja de funcionar. */
export const POST = withAuth(async (session, req: Request) => {
  if (!isChannelEnabled("web")) return channelDisabledResponse();
  if (!canConfigure(session.role)) {
    return apiError(403, "forbidden", "Solo quien configura puede rotar la llave");
  }
  const body = await parseBody(req, esquemaAccion);
  if (!body.ok) return body.response;
  const widget = await rotarLlave(session.organizationId);
  return Response.json({ widget: aAjustes(widget), canManage: true });
});
