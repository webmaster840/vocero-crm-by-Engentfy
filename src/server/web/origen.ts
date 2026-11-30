/**
 * 080 — Desde qué sitios se puede usar el widget (CORS).
 *
 * La lista la escribe el dueño en Ajustes → Widget web. Se guarda ya
 * normalizada (`https://engentfy.com`, sin barra ni ruta) para que comparar
 * sea comparar cadenas, y admite un comodín de subdominio al principio
 * (`https://*.engentfy.com`).
 *
 * Qué protege y qué no: la cabecera `Origin` la pone el NAVEGADOR, así que la
 * lista impide que otro sitio web incruste tu chat y le hable a tu CRM desde
 * el navegador de sus visitantes. Un script fuera de un navegador puede poner
 * el `Origin` que quiera; contra eso están el límite de tasa y la validación,
 * no esta lista. Por lo mismo, una petición SIN `Origin` (un GET del mismo
 * origen, o alguien con curl) no se rechaza: no lleva cabeceras CORS y ningún
 * otro sitio puede leer la respuesta.
 *
 * Módulo puro: sin base ni entorno, para poder probarlo entero.
 */

/** Cuántos orígenes caben en la lista: una agencia con varios dominios, no un directorio. */
export const MAX_ORIGENES = 20;

const COMODIN = "*.";
/** Un nombre de host que sí se puede parsear en lugar del comodín. */
const MARCADOR = "comodin-widget-web.";

/**
 * Un origen como lo escribe una persona → su forma canónica, o null si no
 * vale. Acepta el dominio pelado (asume https), quita la barra final y pasa
 * el host a minúsculas. Rechaza rutas, consultas, credenciales y esquemas que
 * no sean http(s).
 */
export function normalizarOrigen(raw: string): string | null {
  let texto = raw.trim();
  if (!texto) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(texto)) texto = `https://${texto}`;

  // El comodín solo puede ir como primera etiqueta del host.
  const conComodin = /^([a-z]+:\/\/)\*\./i.exec(texto);
  const parseable = conComodin
    ? texto.replace(/^([a-z]+:\/\/)\*\./i, `$1${MARCADOR}`)
    : texto;
  if (!conComodin && texto.includes("*")) return null;

  let url: URL;
  try {
    url = new URL(parseable);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (url.pathname !== "/" || url.search || url.hash) return null;
  if (!url.hostname || url.hostname.includes("*")) return null;
  // Un comodín sobre un dominio de una sola etiqueta (`*.com`) abriría el
  // widget a medio internet.
  if (conComodin && url.hostname.slice(MARCADOR.length).split(".").length < 2) {
    return null;
  }

  const origen = url.origin.toLowerCase();
  return conComodin ? origen.replace(`//${MARCADOR}`, `//${COMODIN}`) : origen;
}

/** La lista del dueño, separada en lo que vale (normalizado, sin repetidos) y lo que no. */
export function parsearOrigenes(lista: readonly string[]): {
  validos: string[];
  invalidos: string[];
} {
  const validos: string[] = [];
  const invalidos: string[] = [];
  for (const raw of lista) {
    if (!raw.trim()) continue;
    const n = normalizarOrigen(raw);
    if (!n) invalidos.push(raw.trim());
    else if (!validos.includes(n)) validos.push(n);
  }
  return { validos, invalidos };
}

/** ¿El origen concreto `origen` cae bajo el permitido `regla` (exacto o comodín)? */
export function coincideOrigen(origen: string, regla: string): boolean {
  if (origen === regla) return true;
  const i = regla.indexOf(`//${COMODIN}`);
  if (i < 0) return false;
  const esquema = regla.slice(0, i + 2); // "https://"
  const resto = regla.slice(i + 2 + COMODIN.length); // "engentfy.com[:puerto]"
  if (!origen.startsWith(esquema)) return false;
  const hostPuerto = origen.slice(esquema.length);
  // Cualquier profundidad de subdominio, pero no el dominio pelado: quien lo
  // quiera lo agrega aparte. `.engentfy.com` y no `engentfy.com` evita que
  // `malengentfy.com` cuele.
  return hostPuerto.endsWith(`.${resto}`) && hostPuerto.length > resto.length + 1;
}

/**
 * ¿Se le contesta a este navegador?
 *
 * - Sin `Origin`: sí (ver arriba: no es un navegador en otro sitio).
 * - El propio CRM: siempre (la vista previa de Ajustes).
 * - Si no, tiene que estar en la lista del dueño.
 */
export function origenPermitido(
  origen: string | null | undefined,
  permitidos: readonly string[],
  propio: string
): boolean {
  if (origen === null || origen === undefined || origen === "") return true;
  // `Origin: null` (iframe sandbox, file://) no es un sitio que se pueda permitir.
  if (origen.trim().toLowerCase() === "null") return false;
  const n = normalizarOrigen(origen);
  if (!n || n.includes("*")) return false;
  if (n === normalizarOrigen(propio)) return true;
  return permitidos.some((regla) => coincideOrigen(n, regla));
}
