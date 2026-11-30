import { configWidget, opcionesWidget } from "@/server/web/http";

export const dynamic = "force-dynamic";

/** 080 — Configuración pública del widget web (nombre, acento, saludo). */
export const GET = configWidget;
export const OPTIONS = opcionesWidget;
