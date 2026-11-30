import { opcionesWidget, sesionWidget } from "@/server/web/http";

export const dynamic = "force-dynamic";

/** 080 — El visitante del widget: su id y su firma. */
export const POST = sesionWidget;
export const OPTIONS = opcionesWidget;
