import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  isValidSignature,
  isValidSignatureAny,
  isValidWebhookToken,
  safeEqual,
} from "@/server/inbox/webhook";

describe("capa 1: token en la ruta (FR-041/FR-083)", () => {
  it("segmento correcto → válido", () => {
    expect(isValidWebhookToken("token-abc", "token-abc")).toBe(true);
  });

  it("segmento incorrecto → inválido (la ruta responde 404)", () => {
    expect(isValidWebhookToken("token-xyz", "token-abc")).toBe(false);
  });

  it("verify token vacío jamás valida", () => {
    expect(isValidWebhookToken("", "")).toBe(false);
  });
});

describe("capa 2: firma x-hub-signature-256 (FR-042)", () => {
  const secret = "app-secret-de-prueba";
  const body = JSON.stringify({ object: "whatsapp_business_account" });

  function sign(payload: string, key: string): string {
    return `sha256=${createHmac("sha256", key).update(payload, "utf8").digest("hex")}`;
  }

  it("firma válida → pasa", () => {
    expect(isValidSignature(body, sign(body, secret), secret)).toBe(true);
  });

  it("firma inválida → rechaza (la ruta responde 401)", () => {
    expect(isValidSignature(body, sign(body, "otro-secreto"), secret)).toBe(
      false
    );
  });

  it("firma de otro body → rechaza", () => {
    expect(isValidSignature("{}", sign(body, secret), secret)).toBe(false);
  });

  it("header ausente con secreto configurado → rechaza", () => {
    expect(isValidSignature(body, null, secret)).toBe(false);
  });

  it("sin secreto configurado la capa está desactivada → pasa", () => {
    expect(isValidSignature(body, null, undefined)).toBe(true);
    expect(isValidSignature(body, "sha256=basura", undefined)).toBe(true);
  });
});

describe("capa 2 con varios secretos (Instagram: app de Facebook o de Instagram)", () => {
  const body = JSON.stringify({ object: "instagram" });
  const sign = (payload: string, key: string) =>
    `sha256=${createHmac("sha256", key).update(payload, "utf8").digest("hex")}`;

  it("vale la firma de cualquiera de los secretos configurados", () => {
    const secretos = ["secreto-instagram", "secreto-facebook"];
    expect(isValidSignatureAny(body, sign(body, "secreto-instagram"), secretos)).toBe(true);
    expect(isValidSignatureAny(body, sign(body, "secreto-facebook"), secretos)).toBe(true);
  });

  it("una firma de ningún secreto configurado se rechaza", () => {
    expect(isValidSignatureAny(body, sign(body, "otro"), ["a", "b"])).toBe(false);
    expect(isValidSignatureAny(body, null, ["a"])).toBe(false);
  });

  it("los secretos vacíos no cuentan: con uno solo configurado, solo vale ese", () => {
    expect(isValidSignatureAny(body, sign(body, "otro"), [undefined, "", "  ", "a"])).toBe(false);
    expect(isValidSignatureAny(body, sign(body, "a"), [undefined, "", "a"])).toBe(true);
  });

  it("sin ningún secreto configurado la capa está desactivada, como antes", () => {
    expect(isValidSignatureAny(body, null, [undefined, ""])).toBe(true);
  });
});

describe("safeEqual", () => {
  it("longitudes distintas no lanzan", () => {
    expect(safeEqual("a", "aa")).toBe(false);
  });
});
