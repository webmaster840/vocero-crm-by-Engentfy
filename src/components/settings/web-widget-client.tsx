"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Copy, Eye, Info, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/**
 * 080 — Configuración → Widget web.
 *
 * El chat que el negocio pega en su sitio. Aquí se enciende, se dice desde qué
 * sitios se puede usar (CORS), se escriben los saludos, se decide si pide
 * nombre y correo, y se copia el snippet. La pantalla solo existe con `web`
 * en `CHANNELS` (ADR-001).
 */

type AskContact = "off" | "optional" | "required";

type Ajustes = {
  enabled: boolean;
  publicKey: string;
  allowedOrigins: string[];
  greetingEn: string | null;
  greetingEs: string | null;
  askContact: AskContact;
  defaults: { greetingEn: string; greetingEs: string };
  scriptUrl: string;
  snippet: string;
  crmOrigin: string;
};

type Respuesta = { widget: Ajustes; canManage: boolean };

const PIDE_CONTACTO: { value: AskContact; label: string; hint: string }[] = [
  { value: "optional", label: "Opcional", hint: "Lo pide con un «Omitir»." },
  { value: "required", label: "Obligatorio", hint: "No se puede chatear sin dejarlos." },
  { value: "off", label: "No pedir", hint: "Se chatea directo." },
];

async function leerError(res: Response): Promise<string> {
  const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return json?.error?.message ?? "No se pudo guardar";
}

export function WebWidgetClient() {
  const [datos, setDatos] = useState<Respuesta | null>(null);
  const [fallo, setFallo] = useState(false);
  const [origenes, setOrigenes] = useState("");
  const [saludoEn, setSaludoEn] = useState("");
  const [saludoEs, setSaludoEs] = useState("");
  const [pide, setPide] = useState<AskContact>("optional");
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [vistaPrevia, setVistaPrevia] = useState(false);

  const aplicar = useCallback((r: Respuesta) => {
    setDatos(r);
    setOrigenes(r.widget.allowedOrigins.join("\n"));
    setSaludoEn(r.widget.greetingEn ?? "");
    setSaludoEs(r.widget.greetingEs ?? "");
    setPide(r.widget.askContact);
  }, []);

  const cargar = useCallback(async () => {
    const res = await fetch("/api/settings/web-widget", { cache: "no-store" });
    if (!res.ok) {
      setFallo(true);
      return;
    }
    aplicar((await res.json()) as Respuesta);
  }, [aplicar]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function guardar(cuerpo: Record<string, unknown>, aviso: string) {
    setGuardando(true);
    setMensaje(null);
    try {
      const res = await fetch("/api/settings/web-widget", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(cuerpo),
      });
      if (!res.ok) {
        setMensaje({ ok: false, texto: await leerError(res) });
        return;
      }
      aplicar((await res.json()) as Respuesta);
      setMensaje({ ok: true, texto: aviso });
    } finally {
      setGuardando(false);
    }
  }

  async function rotar() {
    if (
      !window.confirm(
        "¿Generar una llave nueva? El snippet que ya está pegado en tu sitio dejará de funcionar hasta que pegues el nuevo."
      )
    ) {
      return;
    }
    setGuardando(true);
    setMensaje(null);
    try {
      const res = await fetch("/api/settings/web-widget", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "rotate_key" }),
      });
      if (!res.ok) {
        setMensaje({ ok: false, texto: await leerError(res) });
        return;
      }
      aplicar((await res.json()) as Respuesta);
      setMensaje({ ok: true, texto: "Llave nueva generada: pega el snippet nuevo en tu sitio." });
    } finally {
      setGuardando(false);
    }
  }

  async function copiar(texto: string) {
    await navigator.clipboard.writeText(texto).catch(() => null);
    setCopiado(true);
    window.setTimeout(() => setCopiado(false), 2000);
  }

  /** Carga el widget en esta misma pantalla: el propio CRM siempre es un origen permitido. */
  function verVistaPrevia(w: Ajustes) {
    if (vistaPrevia) return;
    const s = document.createElement("script");
    s.src = w.scriptUrl;
    s.async = true;
    s.dataset.key = w.publicKey;
    document.body.appendChild(s);
    setVistaPrevia(true);
  }

  if (!datos) {
    return (
      <p className="text-sm text-muted-foreground">
        {fallo ? "No se pudo cargar el widget." : "Cargando…"}
      </p>
    );
  }

  const w = datos.widget;
  const puede = datos.canManage;

  return (
    <div className="max-w-3xl space-y-6">
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2">
              Widget web
              {w.enabled ? (
                <Badge variant="success">Encendido</Badge>
              ) : (
                <Badge variant="secondary">Apagado</Badge>
              )}
            </CardTitle>
            <CardDescription>
              Un chat flotante para tu sitio web. Las conversaciones entran a la
              Bandeja como canal <strong>Web</strong>; las contesta tu agente
              (si está encendido) o tu equipo, y la respuesta aparece en el chat
              del visitante.
            </CardDescription>
          </div>
          <Switch
            checked={w.enabled}
            disabled={!puede || guardando}
            label="Encender el widget web"
            onCheckedChange={(next) =>
              void guardar({ enabled: next }, next ? "Widget encendido." : "Widget apagado.")
            }
          />
        </CardHeader>
        {!w.enabled && (
          <CardContent>
            <p className="flex items-start gap-2 rounded-md border bg-brand-tint p-3 text-sm">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              Apagado, el snippet no muestra nada en tu sitio. Puedes pegarlo ya y
              encenderlo cuando quieras.
            </p>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Instalación</CardTitle>
          <CardDescription>
            Pega este código en tu sitio, justo antes de <code>&lt;/body&gt;</code>.
            La llave es pública: solo dice a qué CRM va el chat.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-start gap-2">
            <code
              data-testid="snippet-widget"
              className="min-w-0 flex-1 break-all rounded border bg-background px-2 py-1.5 font-mono text-[12.5px]"
            >
              {w.snippet}
            </code>
            <Button size="sm" variant="outline" onClick={() => void copiar(w.snippet)}>
              <Copy className="h-4 w-4" /> {copiado ? "Copiado" : "Copiar"}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!w.enabled || vistaPrevia}
              onClick={() => verVistaPrevia(w)}
              title={w.enabled ? undefined : "Enciende el widget para verlo"}
            >
              <Eye className="h-4 w-4" />
              {vistaPrevia ? "Vista previa abajo a la derecha" : "Ver vista previa aquí"}
            </Button>
            {puede && (
              <Button size="sm" variant="ghost" disabled={guardando} onClick={() => void rotar()}>
                <RefreshCw className="h-4 w-4" /> Generar llave nueva
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sitios, saludo y datos del visitante</CardTitle>
          <CardDescription>
            El chat solo funciona en los sitios de esta lista. Este CRM (
            <span className="font-mono">{w.crmOrigin}</span>) siempre puede, para
            la vista previa.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              void guardar(
                {
                  allowedOrigins: origenes.split(/[\n,]+/).map((o) => o.trim()).filter(Boolean),
                  greetingEn: saludoEn,
                  greetingEs: saludoEs,
                  askContact: pide,
                },
                "Cambios guardados."
              );
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="widget-origenes">Orígenes permitidos (uno por línea)</Label>
              <Textarea
                id="widget-origenes"
                rows={3}
                disabled={!puede}
                value={origenes}
                onChange={(e) => setOrigenes(e.target.value)}
                placeholder={"https://tusitio.com\nhttps://*.tusitio.com"}
                className="font-mono text-[12.5px]"
              />
              <p className="text-xs text-text-2">
                Con esquema y sin ruta. <span className="font-mono">https://*.tusitio.com</span>{" "}
                cubre todos los subdominios (no el dominio pelado: agrégalo aparte).
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="widget-saludo-en">Saludo en inglés</Label>
                <Input
                  id="widget-saludo-en"
                  disabled={!puede}
                  maxLength={500}
                  value={saludoEn}
                  onChange={(e) => setSaludoEn(e.target.value)}
                  placeholder={w.defaults.greetingEn}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="widget-saludo-es">Saludo en español</Label>
                <Input
                  id="widget-saludo-es"
                  disabled={!puede}
                  maxLength={500}
                  value={saludoEs}
                  onChange={(e) => setSaludoEs(e.target.value)}
                  placeholder={w.defaults.greetingEs}
                />
              </div>
              <p className="text-xs text-text-2 sm:col-span-2">
                El widget habla inglés y cambia a español si el navegador del
                visitante está en español. Vacío = el saludo de fábrica.
              </p>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Pedir nombre y correo antes de chatear</legend>
              <div className="flex flex-wrap gap-2">
                {PIDE_CONTACTO.map((op) => (
                  <label
                    key={op.value}
                    className={cn(
                      "flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm",
                      pide === op.value && "border-brand bg-brand-tint",
                      !puede && "cursor-not-allowed opacity-60"
                    )}
                  >
                    <input
                      type="radio"
                      name="widget-pide"
                      value={op.value}
                      checked={pide === op.value}
                      disabled={!puede}
                      onChange={() => setPide(op.value)}
                      className="mt-1"
                    />
                    <span>
                      <span className="font-semibold">{op.label}</span>
                      <span className="block text-xs text-text-2">{op.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-text-2">
                El correo queda en la ficha del contacto y el nombre, en el contacto.
              </p>
            </fieldset>

            {puede && (
              <Button type="submit" disabled={guardando}>
                Guardar
              </Button>
            )}
          </form>
        </CardContent>
      </Card>

      {mensaje && (
        <p
          role="status"
          className={cn(
            "flex items-center gap-2 text-sm",
            mensaje.ok ? "text-success-text" : "text-destructive"
          )}
        >
          {mensaje.ok && <CheckCircle2 className="h-4 w-4" />}
          {mensaje.texto}
        </p>
      )}
    </div>
  );
}
