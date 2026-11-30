import { notFound } from "next/navigation";
import { WebWidgetClient } from "@/components/settings/web-widget-client";
import { isChannelEnabled } from "@/server/channels/enabled";

export const dynamic = "force-dynamic";

export default function WebWidgetSettingsPage() {
  // Sin `web` en CHANNELS esta pantalla no existe en esta instancia (ADR-001).
  if (!isChannelEnabled("web")) notFound();
  return <WebWidgetClient />;
}
