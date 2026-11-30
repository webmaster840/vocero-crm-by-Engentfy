import { beforeEach, describe, expect, it } from "vitest";
import {
  esGeminiOpenAi,
  FIRMA_DE_RELLENO,
  FIRMA_TTL_MS,
  olvidarFirmas,
  recordarFirmas,
  reponerFirmas,
} from "@/lib/ai/thought-signatures";

/**
 * Engentfy — Gemini 3 exige recibir de vuelta la firma de pensamiento de cada
 * llamada a herramienta; el cerebro la pierde al reconstruir el historial y
 * el turno siguiente moría con un 400. El proxy la recuerda y la repone.
 */

const ORG = "org_1";

const respuestaConHerramienta = (id: string, firma: string | null, args = '{"stage":"Interesado"}') =>
  JSON.stringify({
    choices: [
      {
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id,
              type: "function",
              function: { name: "move_stage", arguments: args },
              ...(firma ? { extra_content: { google: { thought_signature: firma } } } : {}),
            },
          ],
        },
      },
    ],
  });

/** El historial como lo reenvía el cerebro: la llamada SIN `extra_content`. */
const historialSinFirma = (id: string, args = '{"stage":"Interesado"}') =>
  JSON.stringify({
    model: "models/gemini-3.8-flash",
    messages: [
      { role: "system", content: "Eres Sofia" },
      { role: "user", content: "Quiero automatizar mi sistema" },
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id, type: "function", function: { name: "move_stage", arguments: args } }],
      },
      { role: "tool", tool_call_id: id, content: '{"ok":true}' },
    ],
    tools: [{ type: "function", function: { name: "move_stage" } }],
  });

const firmaEnviada = (cuerpo: string) =>
  (JSON.parse(cuerpo) as { messages: { tool_calls?: { extra_content?: { google?: { thought_signature?: string } } }[] }[] })
    .messages.flatMap((m) => m.tool_calls ?? [])
    .map((tc) => tc.extra_content?.google?.thought_signature);

beforeEach(() => olvidarFirmas());

describe("recordarFirmas + reponerFirmas", () => {
  it("la firma que emitió el proveedor vuelve a la llamada del historial, por su id", () => {
    expect(recordarFirmas(respuestaConHerramienta("call_1", "FIRMA-A"), "application/json", ORG)).toBe(1);
    const r = reponerFirmas(historialSinFirma("call_1"), { scope: ORG, relleno: false });
    expect(r.repuestas).toBe(1);
    expect(firmaEnviada(r.cuerpo)).toEqual(["FIRMA-A"]);
    // El resto del cuerpo no cambia.
    const antes = JSON.parse(historialSinFirma("call_1"));
    const despues = JSON.parse(r.cuerpo);
    expect(despues.tools).toEqual(antes.tools);
    expect(despues.messages[3]).toEqual(antes.messages[3]);
  });

  it("si el cerebro cambió el id, la encuentra por nombre + argumentos", () => {
    recordarFirmas(respuestaConHerramienta("call_1", "FIRMA-B"), "application/json", ORG);
    const r = reponerFirmas(historialSinFirma("otro_id"), { scope: ORG, relleno: false });
    expect(firmaEnviada(r.cuerpo)).toEqual(["FIRMA-B"]);
  });

  it("una llamada que ya trae su firma no se toca: el cuerpo vuelve idéntico", () => {
    recordarFirmas(respuestaConHerramienta("call_1", "FIRMA-A"), "application/json", ORG);
    const conFirma = JSON.stringify({
      messages: [
        {
          role: "assistant",
          tool_calls: [
            { id: "call_1", function: { name: "move_stage", arguments: "{}" }, extra_content: { google: { thought_signature: "PROPIA" } } },
          ],
        },
      ],
    });
    const r = reponerFirmas(conFirma, { scope: ORG, relleno: true });
    expect(r.cuerpo).toBe(conFirma);
    expect(r.repuestas + r.rellenadas).toBe(0);
  });

  it("sin firma guardada y sin relleno, el cuerpo vuelve byte a byte (otros proveedores)", () => {
    const cuerpo = historialSinFirma("call_9");
    const r = reponerFirmas(cuerpo, { scope: ORG, relleno: false });
    expect(r.cuerpo).toBe(cuerpo);
  });

  it("con relleno (Gemini) y sin firma guardada, usa la firma de relleno documentada", () => {
    const r = reponerFirmas(historialSinFirma("call_9"), { scope: ORG, relleno: true });
    expect(r.rellenadas).toBe(1);
    expect(firmaEnviada(r.cuerpo)).toEqual([FIRMA_DE_RELLENO]);
  });

  it("las firmas de un negocio no se cruzan con las de otro", () => {
    recordarFirmas(respuestaConHerramienta("call_1", "FIRMA-ORG1"), "application/json", "org_1");
    const r = reponerFirmas(historialSinFirma("call_1"), { scope: "org_2", relleno: false });
    expect(r.repuestas).toBe(0);
  });

  it("una firma caducada ya no se repone", () => {
    const t0 = 1_000_000;
    recordarFirmas(respuestaConHerramienta("call_1", "FIRMA-VIEJA"), "application/json", ORG, t0);
    const r = reponerFirmas(historialSinFirma("call_1"), { scope: ORG, relleno: false, ahora: t0 + FIRMA_TTL_MS + 1 });
    expect(r.repuestas).toBe(0);
  });

  it("también lee las firmas de una respuesta en streaming (SSE)", () => {
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_s", type: "function", function: { name: "move_stage", arguments: "" }, extra_content: { google: { thought_signature: "FIRMA-SSE" } } }] } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"stage":"Interesado"}' } }] } }] })}`,
      "data: [DONE]",
      "",
    ].join("\n\n");
    expect(recordarFirmas(sse, "text/event-stream; charset=utf-8", ORG)).toBe(1);
    const r = reponerFirmas(historialSinFirma("call_s"), { scope: ORG, relleno: false });
    expect(firmaEnviada(r.cuerpo)).toEqual(["FIRMA-SSE"]);
  });

  it("nunca lanza con basura: cuerpos que no son JSON pasan igual", () => {
    expect(recordarFirmas("<html>502</html>", "text/html", ORG)).toBe(0);
    expect(reponerFirmas("no-json", { scope: ORG, relleno: true }).cuerpo).toBe("no-json");
    expect(reponerFirmas('{"input":"embeddings"}', { scope: ORG, relleno: true }).cuerpo).toBe('{"input":"embeddings"}');
  });
});

describe("esGeminiOpenAi", () => {
  it("reconoce la API compatible con OpenAI de Google y nada más", () => {
    expect(esGeminiOpenAi("https://generativelanguage.googleapis.com/v1beta/openai")).toBe(true);
    expect(esGeminiOpenAi("https://openrouter.ai/api")).toBe(false);
    expect(esGeminiOpenAi("no es url")).toBe(false);
  });
});
