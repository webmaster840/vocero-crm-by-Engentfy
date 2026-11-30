// Registra en Cloud API un número de WhatsApp que quedó "Pendiente" en Meta.
//
// El alta manual de Ajustes → WhatsApp no llama a `/{phone}/register` (el
// flujo de Embedded Signup sí, ver src/server/whatsapp/embedded.ts), así que
// un número recién agregado en el Administrador de WhatsApp se queda
// "Pendiente" y no puede enviar. Este guion hace ese paso.
//
// Uso:
//   node scripts/registrar-numero-whatsapp.mjs <PHONE_NUMBER_ID> [vXX.X]
//
// Pide el token del usuario del sistema y el PIN de 6 dígitos sin mostrarlos.
// El PIN es la verificación en dos pasos del número: elígelo tú y guárdalo.
import readline from "node:readline";

const [phoneNumberId, version = "v25.0"] = process.argv.slice(2);
if (!/^\d+$/.test(phoneNumberId ?? "")) {
  console.error("Uso: node scripts/registrar-numero-whatsapp.mjs <PHONE_NUMBER_ID> [vXX.X]");
  process.exit(1);
}

/** Pregunta sin hacer eco de lo que se escribe. */
function preguntarOculto(pregunta) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let mostrada = false;
    rl._writeToOutput = (s) => {
      if (!mostrada) {
        process.stdout.write(s);
        mostrada = true;
      }
    };
    rl.question(pregunta, (respuesta) => {
      rl.close();
      process.stdout.write("\n");
      resolve(respuesta.trim());
    });
  });
}

async function graph(path, token, init = {}) {
  const res = await fetch(`https://graph.facebook.com/${version}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body?.error ?? {};
    throw new Error(`Meta respondió ${res.status}: ${e.message ?? "error"} (code ${e.code ?? "?"}${e.error_subcode ? `/${e.error_subcode}` : ""})`);
  }
  return body;
}

const token = await preguntarOculto("Token del usuario del sistema (no se muestra): ");
const pin = await preguntarOculto("PIN de 6 dígitos para la verificación en dos pasos (no se muestra): ");
if (!token) throw new Error("Falta el token.");
if (!/^\d{6}$/.test(pin)) throw new Error("El PIN debe tener exactamente 6 dígitos.");

const campos = "display_phone_number,verified_name,status,code_verification_status,name_status";
console.log("\nEstado actual del número:");
console.log(await graph(`${phoneNumberId}?fields=${campos}`, token));

console.log("\nRegistrando en Cloud API...");
console.log(await graph(`${phoneNumberId}/register`, token, {
  method: "POST",
  body: JSON.stringify({ messaging_product: "whatsapp", pin }),
}));

console.log("\nEstado después del registro:");
console.log(await graph(`${phoneNumberId}?fields=${campos}`, token));
console.log("\nListo. Guarda tu PIN en un lugar seguro.");
