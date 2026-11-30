/**
 * Firmas de pensamiento de Gemini 3 en el proxy del cerebro (`/api/bot/llm`).
 *
 * Gemini 3 (por su API compatible con OpenAI) devuelve cada llamada a
 * herramienta con una firma opaca en `tool_calls[i].extra_content.google.
 * thought_signature`, y EXIGE recibirla de vuelta cuando el historial se
 * reenvía: sin ella responde 400 «Function call is missing a
 * thought_signature». El cerebro (Nea) reconstruye el mensaje del asistente
 * sin ese campo, así que en cuanto el agente usa una herramienta (mover la
 * etapa, llenar la ficha) el turno siguiente falla y la conversación se pasa
 * a una persona por «error del proveedor».
 *
 * El arreglo vive aquí y no en el cerebro: el CRM ve pasar las dos mitades.
 *   - `recordarFirmas`: al volver la respuesta, guarda la firma de cada
 *     llamada por su `id` (y, de respaldo, por nombre + argumentos).
 *   - `reponerFirmas`: al reenviar el historial, se la vuelve a poner a la
 *     llamada que llegue sin ella.
 *
 * Reglas para no romper a nadie:
 *   - Una firma SOLO se repone si este mismo proveedor la emitió (está en la
 *     memoria): a un proveedor que no las usa nunca le llega el campo.
 *   - La firma de relleno (`FIRMA_DE_RELLENO`, la que Google documenta para
 *     llamadas que no salieron del modelo) solo se usa si el caller lo pide,
 *     que es cuando el proveedor es Gemini.
 *   - Sin nada que corregir, o con un cuerpo que no se entiende, se devuelve
 *     el cuerpo ORIGINAL, byte a byte: el proxy sigue siendo transparente.
 *   - Memoria del proceso, con caducidad y tope: un reinicio solo pierde las
 *     firmas de los turnos en curso (y para esos está el relleno).
 */

/** La firma que Google acepta para llamadas que no generó el modelo. */
export const FIRMA_DE_RELLENO = "skip_thought_signature_validator";

/** Cuánto vive una firma: de sobra para que el cerebro termine el turno. */
export const FIRMA_TTL_MS = 6 * 60 * 60 * 1000;

/** Tope de firmas en memoria; al pasarlo se descartan las más viejas. */
export const FIRMAS_MAX = 5000;

type Entrada = { firma: string; en: number };

const globalFirmas = globalThis as unknown as { __voceroFirmasGemini?: Map<string, Entrada> };

function memoria(): Map<string, Entrada> {
  globalFirmas.__voceroFirmasGemini ??= new Map();
  return globalFirmas.__voceroFirmasGemini;
}

/** Solo para pruebas. */
export function olvidarFirmas(): void {
  memoria().clear();
}

type ToolCall = {
  id?: unknown;
  function?: { name?: unknown; arguments?: unknown };
  extra_content?: { google?: { thought_signature?: unknown; [k: string]: unknown }; [k: string]: unknown };
  [k: string]: unknown;
};

const claveId = (scope: string, id: string) => `${scope}|id|${id}`;
const claveFn = (scope: string, nombre: string, args: string) => `${scope}|fn|${nombre}|${args}`;

function firmaDe(tc: ToolCall): string | null {
  const f = tc.extra_content?.google?.thought_signature;
  return typeof f === "string" && f.length > 0 ? f : null;
}

function guardar(scope: string, tc: ToolCall, ahora: number): void {
  const firma = firmaDe(tc);
  if (!firma) return;
  const m = memoria();
  if (typeof tc.id === "string" && tc.id) m.set(claveId(scope, tc.id), { firma, en: ahora });
  const nombre = tc.function?.name;
  const args = tc.function?.arguments;
  if (typeof nombre === "string" && typeof args === "string") {
    m.set(claveFn(scope, nombre, args), { firma, en: ahora });
  }
}

function podar(ahora: number): void {
  const m = memoria();
  for (const [k, v] of m) {
    if (ahora - v.en > FIRMA_TTL_MS) m.delete(k);
  }
  // Map conserva el orden de inserción: las primeras son las más viejas.
  while (m.size > FIRMAS_MAX) {
    const primera = m.keys().next().value;
    if (primera === undefined) break;
    m.delete(primera);
  }
}

function buscar(scope: string, tc: ToolCall, ahora: number): string | null {
  const m = memoria();
  const candidatas: string[] = [];
  if (typeof tc.id === "string" && tc.id) candidatas.push(claveId(scope, tc.id));
  const nombre = tc.function?.name;
  const args = tc.function?.arguments;
  if (typeof nombre === "string" && typeof args === "string") candidatas.push(claveFn(scope, nombre, args));
  for (const k of candidatas) {
    const e = m.get(k);
    if (e && ahora - e.en <= FIRMA_TTL_MS) return e.firma;
  }
  return null;
}

/** Las llamadas a herramienta de una respuesta JSON (no streaming). */
function llamadasDeJson(cuerpo: unknown): ToolCall[] {
  const choices = (cuerpo as { choices?: unknown })?.choices;
  if (!Array.isArray(choices)) return [];
  return choices.flatMap((c) => {
    const tcs = (c as { message?: { tool_calls?: unknown } })?.message?.tool_calls;
    return Array.isArray(tcs) ? (tcs as ToolCall[]) : [];
  });
}

/**
 * Las llamadas de una respuesta en streaming (SSE). El `id` llega en el
 * primer fragmento de cada llamada y los siguientes traen solo su `index`;
 * la firma puede venir en cualquiera, así que se cosen por `index`.
 */
function llamadasDeSse(texto: string): ToolCall[] {
  const porIndice = new Map<string, ToolCall>();
  for (const linea of texto.split(/\r?\n/)) {
    const m = /^data:\s*(.*)$/.exec(linea);
    if (!m || !m[1] || m[1] === "[DONE]") continue;
    let evento: unknown;
    try {
      evento = JSON.parse(m[1]);
    } catch {
      continue;
    }
    const choices = (evento as { choices?: unknown })?.choices;
    if (!Array.isArray(choices)) continue;
    choices.forEach((c, ci) => {
      const tcs = (c as { delta?: { tool_calls?: unknown } })?.delta?.tool_calls;
      if (!Array.isArray(tcs)) return;
      for (const parte of tcs as (ToolCall & { index?: unknown })[]) {
        const clave = `${ci}:${typeof parte.index === "number" ? parte.index : 0}`;
        const acumulada = porIndice.get(clave) ?? { function: { name: undefined, arguments: "" } };
        if (typeof parte.id === "string" && parte.id) acumulada.id = parte.id;
        const nombre = parte.function?.name;
        if (typeof nombre === "string" && nombre) acumulada.function = { ...acumulada.function, name: nombre };
        const args = parte.function?.arguments;
        if (typeof args === "string") {
          const previos = typeof acumulada.function?.arguments === "string" ? acumulada.function.arguments : "";
          acumulada.function = { ...acumulada.function, arguments: previos + args };
        }
        if (firmaDe(parte)) acumulada.extra_content = parte.extra_content;
        porIndice.set(clave, acumulada);
      }
    });
  }
  return [...porIndice.values()];
}

/**
 * Guarda las firmas de las llamadas a herramienta de una respuesta del
 * proveedor. Nunca lanza: una respuesta que no se entiende simplemente no
 * deja firmas.
 */
export function recordarFirmas(
  cuerpo: string,
  contentType: string | null,
  scope: string,
  ahora: number = Date.now()
): number {
  let llamadas: ToolCall[] = [];
  try {
    llamadas = /event-stream/i.test(contentType ?? "")
      ? llamadasDeSse(cuerpo)
      : llamadasDeJson(JSON.parse(cuerpo));
  } catch {
    return 0;
  }
  let guardadas = 0;
  for (const tc of llamadas) {
    if (firmaDe(tc)) {
      guardar(scope, tc, ahora);
      guardadas++;
    }
  }
  if (guardadas > 0) podar(ahora);
  return guardadas;
}

/**
 * Repone la firma a las llamadas a herramienta del historial que lleguen sin
 * ella. Devuelve el cuerpo ORIGINAL si no hubo nada que cambiar o si no se
 * entiende; si cambió, el JSON reescrito.
 */
export function reponerFirmas(
  cuerpo: string,
  opts: { scope: string; relleno: boolean; ahora?: number }
): { cuerpo: string; repuestas: number; rellenadas: number } {
  const sinCambios = { cuerpo, repuestas: 0, rellenadas: 0 };
  let json: { messages?: unknown };
  try {
    json = JSON.parse(cuerpo);
  } catch {
    return sinCambios;
  }
  if (!json || typeof json !== "object" || !Array.isArray(json.messages)) return sinCambios;

  const ahora = opts.ahora ?? Date.now();
  let repuestas = 0;
  let rellenadas = 0;
  for (const msg of json.messages as { role?: unknown; tool_calls?: unknown }[]) {
    if (!msg || msg.role !== "assistant" || !Array.isArray(msg.tool_calls)) continue;
    for (const tc of msg.tool_calls as ToolCall[]) {
      if (!tc || typeof tc !== "object" || firmaDe(tc)) continue;
      const guardada = buscar(opts.scope, tc, ahora);
      const firma = guardada ?? (opts.relleno ? FIRMA_DE_RELLENO : null);
      if (!firma) continue;
      tc.extra_content = {
        ...(tc.extra_content ?? {}),
        google: { ...(tc.extra_content?.google ?? {}), thought_signature: firma },
      };
      if (guardada) repuestas++;
      else rellenadas++;
    }
  }
  if (repuestas === 0 && rellenadas === 0) return sinCambios;
  return { cuerpo: JSON.stringify(json), repuestas, rellenadas };
}

/** ¿El proveedor es Gemini por su API compatible con OpenAI? */
export function esGeminiOpenAi(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === "generativelanguage.googleapis.com";
  } catch {
    return false;
  }
}
