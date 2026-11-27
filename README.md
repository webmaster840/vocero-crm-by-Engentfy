# Engentfy CRM

[![CI](https://github.com/webmaster840/vocero-crm-by-Engentfy/actions/workflows/ci.yml/badge.svg?branch=engentfy)](https://github.com/webmaster840/vocero-crm-by-Engentfy/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**El CRM de WhatsApp de [Engentfy](https://engentfy.com), con agente de IA y un
Laboratorio que lo pone a prueba antes de hablar con clientes reales.**

Engentfy CRM es un CRM self-hosted para negocios que venden por WhatsApp:
bandeja en tiempo real, pipeline de ventas, el perfil y el conocimiento del
agente, y un **Laboratorio** donde clientes simulados lo evalúan. Una
instancia = un negocio, en tu propio servidor y con tus datos.

> Engentfy CRM es un fork de [Vocero CRM](https://github.com/kevinrivm/vocero-crm)
> de Kevin Belier (MIT). Esta rama (`engentfy`) trae la marca, los colores y
> la configuración de despliegue de Engentfy; `main` se mantiene igual al
> proyecto original para poder traer sus actualizaciones.

## Qué trae

- 💬 **Bandeja de WhatsApp en tiempo real** (SSE), con notas internas,
  respuestas rápidas, plantillas, adjuntos y notas de voz.
- 📊 **Contactos y pipeline kanban**, y **Resultados** (ventas, agente,
  origen de anuncios).
- 🤖 **Tu agente con tu conocimiento**: perfil, instrucciones y base de
  conocimiento que lee el agente conectado al lado (Nea u otro).
- 🧪 **Laboratorio**: seis clientes simulados conversan con el agente real en
  un sandbox y un juez LLM le da un score de 0 a 100 con hallazgos.
- 📅 **Agenda**, 📈 **conversiones de anuncios (Meta CAPI)** e
  **Instagram / Messenger / TikTok** como módulos opcionales tras bandera.
- 🎨 **Marca Engentfy por defecto** (símbolo, azul `#2563eb`, violeta
  `#7c3aed`, tinta `#16171b`), y white-label por cliente desde
  Ajustes → Marca.
- 📱 Instalable en el celular (PWA), multi-usuario, API pública v1 y MCP.

La descripción completa de cada función está en
[docs/README-upstream.md](docs/README-upstream.md).

## Desplegar

### Dokploy (recomendado para pruebas)

Usa [`docker-compose.dokploy.yml`](docker-compose.dokploy.yml): construye la
app desde la rama `engentfy`, levanta Postgres y el agente Nea, y deja el
dominio y el HTTPS al Traefik de Dokploy. Paso a paso en
**[docs/dokploy.md](docs/dokploy.md)**.

### Docker Compose en un VPS (con Caddy)

```bash
git clone https://github.com/webmaster840/vocero-crm-by-Engentfy.git -b engentfy engentfy-crm && cd engentfy-crm
pnpm install && pnpm init-env --domain crm.tudominio.com
pnpm doctor
docker compose up -d --build
```

`--build` construye la imagen desde esta rama. Para usar una imagen ya
publicada, crea un tag `vX.Y.Z` sobre `engentfy`: el workflow
[`imagen.yml`](.github/workflows/imagen.yml) la publica en
`ghcr.io/webmaster840/vocero-crm-by-engentfy:X.Y.Z`.

### Otras plataformas: Render, Fly y Railway

Cada una tiene su manifiesto apuntando a esa imagen publicada:
[render.yaml](render.yaml), [fly.toml](fly.toml) y
[railway.toml](railway.toml) (los comandos de cada plataforma van comentados
dentro del archivo). La guía detallada sigue en
[docs/README-upstream.md](docs/README-upstream.md#otras-plataformas-render-fly-y-railway).

### Después del primer arranque

1. Abre `https://<tu-dominio>` y crea la cuenta del dueño.
2. Ajustes → **WhatsApp**: conecta el número (guía en
   [docs/README-upstream.md](docs/README-upstream.md#conexión-del-número-de-whatsapp)).
3. Ajustes → **IA**: pega la llave de OpenRouter (o compatible).
4. Ajustes → **Marca**: deja «Engentfy CRM» o pon el nombre, el color y el
   logo del cliente.

## Desarrollo

Requiere Node 22+ y pnpm 11.

```bash
pnpm install
cp .env.example .env        # o: pnpm init-env --domain localhost
docker compose -f docker-compose.dev.yml up -d   # Postgres local
pnpm dev
```

Gate antes de subir cambios:

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

El mapa del código y las reglas de modificación están en
[AGENTS.md](AGENTS.md) y [CLAUDE.md](CLAUDE.md).

### Dónde vive la marca Engentfy

| Qué | Dónde |
|---|---|
| Símbolo, wordmark, nombre y colores | `src/lib/brand.ts` |
| Logo, mosaico e icono en la UI | `src/components/brand-mark.tsx` |
| Nombre y acento por defecto, presets de color | `src/lib/branding.ts` |
| Favicon e icono de la app (PWA) | `src/lib/favicon.ts` · `src/server/app-icon.tsx` |
| Temas «Engentfy» y «Engentfy oscuro» (por defecto) | `src/lib/temas.ts` |
| Tokens base, barra lateral y login | `src/app/globals.css` · `src/app/(auth)/layout.tsx` |

Los identificadores internos con `vocero` (cookies, cabeceras `x-vocero-*`,
claves de localStorage, la base `vocero`, volúmenes, `VOCERO_CRM_VERSION`, el
nombre del servidor MCP) se conservan a propósito: cambiarlos rompería
instalaciones existentes, el agente Nea y los merges desde upstream.

### Traer actualizaciones del proyecto original

```bash
git remote add upstream https://github.com/kevinrivm/vocero-crm.git
git fetch upstream
git checkout main && git merge upstream/main && git push origin main
git checkout engentfy && git merge main
```

Los conflictos suelen quedar en los archivos de marca de la tabla de arriba.

## Licencia y créditos

[MIT](LICENSE). Basado en **Vocero CRM** de
[Kevin Belier](https://github.com/kevinrivm) (© 2026 Kevin Belier, MIT); las
modificaciones de la rama `engentfy` son © 2026 Engentfy. El agente
recomendado, [Nea](https://github.com/kevinrivm/nea-agent), es un proyecto
aparte del mismo autor (MIT).
