// Diagnóstico de enrutamiento de webhooks de WhatsApp Cloud API: a dónde
// manda Meta HOY los mensajes de un número (override del número, de la
// cuenta de WhatsApp / de mensajes, o el callback de la app).
//
// Uso:
//   node scripts/diagnosticar-webhook-whatsapp.mjs <PHONE_NUMBER_ID> [ID_CUENTA ...]
//
// Pide el token sin mostrarlo. Solo LEE: no cambia nada en Meta.
import readline from "node:readline";

const [phoneNumberId, ...cuentas] = process.argv.slice(2);
const version = process.env.GRAPH_VERSION ?? "v25.0";
if (!/^\d+$/.test(phoneNumberId ?? "")) {
  console.error("Uso: node scripts/diagnosticar-webhook-whatsapp.mjs <PHONE_NUMBER_ID> [ID_CUENTA ...]");
  process.exit(1);
}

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
    rl.question(pregunta, (r) => {
      rl.close();
      process.stdout.write("\n");
      resolve(r.trim());
    });
  });
}

/** Oculta el segmento secreto de una URL de webhook (/api/webhooks/wa/<secreto>). */
const ocultar = (v) =>
  typeof v === "string" ? v.replace(/(\/wa\/)([^/?#]{4})[^/?#]*/g, "$1$2…") : v;
const limpiar = (o) => JSON.parse(JSON.stringify(o, (_k, v) => ocultar(v)));

async function leer(path, token) {
  const res = await fetch(`https://graph.facebook.com/${version}/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body?.error ?? {};
    return { error: `${res.status} ${e.message ?? ""} (code ${e.code ?? "?"}${e.error_subcode ? `/${e.error_subcode}` : ""})` };
  }
  return limpiar(body);
}

const token = await preguntarOculto("Token del usuario del sistema (no se muestra): ");
if (!token) throw new Error("Falta el token.");

console.log("\n== Número", phoneNumberId);
console.log(await leer(`${phoneNumberId}?fields=display_phone_number,verified_name,status,webhook_configuration`, token));

for (const id of cuentas) {
  console.log(`\n== Cuenta ${id}: apps suscritas y overrides`);
  console.log(JSON.stringify(await leer(`${id}/subscribed_apps`, token), null, 2));
}
console.log("\nListo (solo lectura).");
