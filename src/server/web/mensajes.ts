import { and, asc, desc, eq, gte, isNotNull, ne, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { upsertFicha } from "@/server/bot/ficha";
import { publish, subscribe } from "@/server/events/bus";
import { getOrCreateContactByIdentity } from "@/server/inbox/identity";
import { ingestInboundMessage } from "@/server/inbox/ingest";
import { alCambiarEscribiendo, estaEscribiendo } from "@/server/web/escribiendo";
import { identidadWeb } from "@/server/web/visitante";

/**
 * 080 — Lo que entra y sale por el widget web, del lado del CRM.
 *
 * Entrar es lo mismo que en cualquier canal: `ingestInboundMessage` (contacto,
 * conversación, idempotencia, lead, bus y despacho al cerebro). Salir no
 * necesita transporte: la respuesta del agente o del equipo ya quedó en el
 * hilo (`inbox/send.ts`), y el widget la recoge con `mensajesDelVisitante`.
 */

/**
 * Id de plataforma de un mensaje del visitante: el `clientId` que generó su
 * navegador, prefijado con el visitante para que dos navegadores no choquen en
 * el índice único. Un reintento del mismo envío no duplica nada.
 */
export function idEntrante(visitorId: string, clientId: string): string {
  return `web_${visitorId}_${clientId}`;
}

/** El `clientId` de vuelta, para que el widget reconcilie su burbuja optimista. */
export function clientIdDe(visitorId: string, waMessageId: string | null): string | null {
  const prefijo = `web_${visitorId}_`;
  return waMessageId?.startsWith(prefijo) ? waMessageId.slice(prefijo.length) : null;
}

export async function ingerirMensajeWeb(input: {
  organizationId: string;
  visitorId: string;
  clientId: string;
  text: string;
}): Promise<void> {
  await ingestInboundMessage({
    organizationId: input.organizationId,
    identity: {
      identity: identidadWeb(input.visitorId),
      channel: "web",
      phone: null,
      waUserId: null,
      // El nombre lo pone el formulario del widget (`guardarContactoWeb`);
      // sin él, el contacto nace como «Contacto de Web».
      profileName: null,
    },
    waMessageId: idEntrante(input.visitorId, input.clientId),
    type: "text",
    text: input.text,
    timestamp: String(Math.floor(Date.now() / 1000)),
  });
}

/** Un mensaje como lo ve el visitante: ni estados internos ni quién del equipo lo escribió. */
export type MensajeDelWidget = {
  id: string;
  /** Solo en los del visitante: el id que generó su navegador. */
  clientId: string | null;
  from: "visitor" | "agent";
  text: string;
  /** ISO-8601 de cuándo lo guardó el CRM: el cursor de `after`. */
  at: string;
};

type FilaMensaje = Pick<
  typeof schema.message.$inferSelect,
  "id" | "direction" | "text" | "waMessageId" | "createdAt"
>;

export function aMensajeDelWidget(visitorId: string, m: FilaMensaje): MensajeDelWidget {
  return {
    id: m.id,
    clientId: m.direction === "in" ? clientIdDe(visitorId, m.waMessageId) : null,
    from: m.direction === "in" ? "visitor" : "agent",
    text: m.text ?? "",
    at: m.createdAt.toISOString(),
  };
}

/** La conversación (real, no del Laboratorio) del visitante, o null si nunca escribió. */
export async function conversacionDelVisitante(
  organizationId: string,
  visitorId: string
): Promise<{ contactId: string; conversationId: string | null } | null> {
  const db = getDb();
  const contactos = await db
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        organizationId,
        eq(schema.contact.channel, "web"),
        eq(schema.contact.waIdentity, identidadWeb(visitorId))
      )
    )
    .limit(1);
  const contacto = contactos[0];
  if (!contacto) return null;
  const convs = await db
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.contactId, contacto.id),
        eq(schema.conversation.isTest, false)
      )
    )
    .limit(1);
  return { contactId: contacto.id, conversationId: convs[0]?.id ?? null };
}

/** Los últimos que se le enseñan al abrir el chat, y el tope de una consulta incremental. */
export const HISTORIAL_INICIAL = 50;
const TOPE_INCREMENTAL = 100;

/**
 * Los mensajes que el visitante debe ver: los suyos y las respuestas que sí
 * salieron (una fallida no le llegó a nadie). Solo texto: es lo único que
 * entra y sale por este canal. Con `after`, los guardados desde ese momento
 * (inclusive: el widget descarta por id lo que ya tiene, y así un empate de
 * milisegundos no pierde nada).
 */
export async function listarMensajes(
  organizationId: string,
  conversationId: string,
  visitorId: string,
  after: Date | null
): Promise<MensajeDelWidget[]> {
  const db = getDb();
  const visibles = scoped(
    schema.message.organizationId,
    organizationId,
    eq(schema.message.conversationId, conversationId),
    eq(schema.message.type, "text"),
    isNotNull(schema.message.text),
    or(eq(schema.message.direction, "in"), ne(schema.message.status, "failed")),
    after ? gte(schema.message.createdAt, after) : undefined
  );
  const columnas = {
    id: schema.message.id,
    direction: schema.message.direction,
    text: schema.message.text,
    waMessageId: schema.message.waMessageId,
    createdAt: schema.message.createdAt,
  };
  const filas = after
    ? await db
        .select(columnas)
        .from(schema.message)
        .where(visibles)
        .orderBy(asc(schema.message.createdAt))
        .limit(TOPE_INCREMENTAL)
    : (
        await db
          .select(columnas)
          .from(schema.message)
          .where(visibles)
          .orderBy(desc(schema.message.createdAt))
          .limit(HISTORIAL_INICIAL)
      ).reverse();
  return filas.map((f) => aMensajeDelWidget(visitorId, f));
}

/** Lo más que se sostiene una espera larga: menos que el corte típico de un proxy (30-60 s). */
export const ESPERA_MAXIMA_MS = 25_000;

/**
 * Se suscribe YA a lo que cambia en esa conversación (un mensaje nuevo o el
 * «escribiendo…») y devuelve una promesa que se cumple al primer aviso, al
 * vencer `ms` o si el navegador se va. Suscribirse antes de consultar es lo
 * que evita perder una respuesta que llega entre la consulta y la espera.
 */
export function esperarNovedad(
  organizationId: string,
  conversationId: string,
  ms: number,
  signal?: AbortSignal
): { promesa: Promise<void>; cancelar: () => void } {
  let soltar = () => {};
  const promesa = new Promise<void>((resolve) => {
    const fin = () => {
      soltar();
      resolve();
    };
    const offBus = subscribe(organizationId, (evento) => {
      if (
        (evento.type === "message.new" || evento.type === "message.updated") &&
        evento.data.conversationId === conversationId
      ) {
        fin();
      }
    });
    const offEscribiendo = alCambiarEscribiendo(conversationId, fin);
    const reloj = setTimeout(fin, ms);
    const alAbortar = () => fin();
    signal?.addEventListener("abort", alAbortar, { once: true });
    soltar = () => {
      offBus();
      offEscribiendo();
      clearTimeout(reloj);
      signal?.removeEventListener("abort", alAbortar);
    };
    if (signal?.aborted) fin();
  });
  return { promesa, cancelar: () => soltar() };
}

export type Novedades = { messages: MensajeDelWidget[]; typing: boolean };

/**
 * Lo que pregunta el widget: mensajes desde `after` y si alguien escribe.
 * Con `esperar`, si no hay nada nuevo sostiene la petición hasta que lo haya
 * (espera larga): la respuesta del agente aparece al instante sin que el
 * widget pregunte cada segundo.
 */
export async function novedadesDelVisitante(input: {
  organizationId: string;
  visitorId: string;
  after: Date | null;
  esperar: boolean;
  /**
   * Lo que el widget ya muestra del «escribiendo…». Solo un CAMBIO cuenta
   * como novedad: si no, mientras alguien escribe cada espera volvería al
   * instante y el widget preguntaría sin parar.
   */
  typingVisto?: boolean;
  signal?: AbortSignal;
  esperaMs?: number;
}): Promise<Novedades> {
  const conv = await conversacionDelVisitante(input.organizationId, input.visitorId);
  if (!conv?.conversationId) return { messages: [], typing: false };
  const { conversationId } = conv;

  const espera = input.esperar
    ? esperarNovedad(
        input.organizationId,
        conversationId,
        input.esperaMs ?? ESPERA_MAXIMA_MS,
        input.signal
      )
    : null;
  try {
    const typing = estaEscribiendo(conversationId);
    const messages = await listarMensajes(
      input.organizationId,
      conversationId,
      input.visitorId,
      input.after
    );
    // `after` es inclusivo: el último que ya tiene el widget vuelve siempre.
    // Solo cuenta como novedad lo que es estrictamente posterior.
    const hayNuevos = input.after
      ? messages.some((m) => new Date(m.at).getTime() > input.after!.getTime())
      : messages.length > 0;
    if (!espera || hayNuevos || typing !== (input.typingVisto ?? false)) {
      return { messages, typing };
    }

    await espera.promesa;
    return {
      messages: await listarMensajes(
        input.organizationId,
        conversationId,
        input.visitorId,
        input.after
      ),
      typing: estaEscribiendo(conversationId),
    };
  } finally {
    espera?.cancelar();
  }
}

/**
 * El nombre y el correo que el visitante deja en el formulario del widget.
 * El nombre va al contacto solo si nadie del equipo lo renombró (mismo trato
 * que el nombre de perfil de WhatsApp); el correo, a la ficha. Si todavía no
 * escribió, el contacto nace aquí, sin conversación (como un importado).
 */
export async function guardarContactoWeb(input: {
  organizationId: string;
  visitorId: string;
  name: string | null;
  email: string | null;
}): Promise<void> {
  const { contact } = await getOrCreateContactByIdentity(input.organizationId, {
    identity: identidadWeb(input.visitorId),
    channel: "web",
    phone: null,
    waUserId: null,
    profileName: input.name,
  });

  if (input.name && contact.nameSource === "perfil" && contact.name !== input.name) {
    await getDb()
      .update(schema.contact)
      .set({ name: input.name, updatedAt: new Date() })
      .where(
        scoped(
          schema.contact.organizationId,
          input.organizationId,
          and(eq(schema.contact.id, contact.id), eq(schema.contact.nameSource, "perfil"))
        )
      );
  }
  if (input.email) {
    await upsertFicha({
      organizationId: input.organizationId,
      contactId: contact.id,
      ficha: { email: input.email },
    });
  }

  // La bandeja y la ficha abiertas se refrescan con el nombre nuevo.
  const conv = await conversacionDelVisitante(input.organizationId, input.visitorId);
  if (conv?.conversationId) {
    publish(input.organizationId, {
      type: "conversation.updated",
      data: { conversation: { id: conv.conversationId } },
    });
  }
}
