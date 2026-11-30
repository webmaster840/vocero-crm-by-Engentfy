import { consultaWidget, opcionesWidget } from "@/server/web/http";

export const dynamic = "force-dynamic";

/** 080 — Las respuestas para el widget (espera larga de hasta 25 s). */
export const POST = consultaWidget;
export const OPTIONS = opcionesWidget;
