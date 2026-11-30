import { EventEmitter } from "node:events";

/**
 * 080 — «Escribiendo…» en el widget web.
 *
 * En WhatsApp lo dibuja Meta; aquí no hay plataforma, así que el CRM recuerda
 * hasta cuándo se muestra en cada conversación y el widget lo pregunta con
 * las respuestas. Lo encienden los mismos que en WhatsApp (el despacho al
 * encolar y `POST /api/bot/typing`, por `mostrarEscribiendo`) y se apaga solo
 * a los 25 s, igual que en WhatsApp, o en cuanto sale una respuesta.
 *
 * En memoria del proceso, como el bus de eventos: una instancia = un proceso.
 */

/** Lo que dura encendido si nadie lo apaga: lo mismo que WhatsApp. */
export const ESCRIBIENDO_MS = 25_000;

type Estado = { hasta: Map<string, number>; emisor: EventEmitter };

const globalWeb = globalThis as unknown as { __voceroWidgetEscribiendo?: Estado };

function estado(): Estado {
  if (!globalWeb.__voceroWidgetEscribiendo) {
    const emisor = new EventEmitter();
    // Una escucha por visitante con el chat abierto (espera larga).
    emisor.setMaxListeners(0);
    globalWeb.__voceroWidgetEscribiendo = { hasta: new Map(), emisor };
  }
  return globalWeb.__voceroWidgetEscribiendo;
}

export function marcarEscribiendo(
  conversationId: string,
  ms: number = ESCRIBIENDO_MS,
  now: number = Date.now()
): void {
  const e = estado();
  e.hasta.set(conversationId, now + ms);
  e.emisor.emit(conversationId);
}

/** Salió una respuesta: el indicador sobra. */
export function dejarDeEscribir(conversationId: string): void {
  const e = estado();
  if (e.hasta.delete(conversationId)) e.emisor.emit(conversationId);
}

export function estaEscribiendo(conversationId: string, now: number = Date.now()): boolean {
  const e = estado();
  const hasta = e.hasta.get(conversationId);
  if (hasta === undefined) return false;
  if (hasta <= now) {
    e.hasta.delete(conversationId);
    return false;
  }
  return true;
}

/** Avisa cuando el indicador de esa conversación cambia. Devuelve cómo dejar de escuchar. */
export function alCambiarEscribiendo(conversationId: string, fn: () => void): () => void {
  const { emisor } = estado();
  emisor.on(conversationId, fn);
  return () => emisor.off(conversationId, fn);
}
