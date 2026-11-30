# Desplegar Engentfy CRM en Dokploy

Guía para montar la rama `engentfy` en [Dokploy](https://dokploy.com) como un
servicio **Docker Compose**, con
[`docker-compose.dokploy.yml`](../docker-compose.dokploy.yml):

- **app**: Engentfy CRM, construido desde el código de la rama (`build: .`).
- **nea**: el agente que contesta (imagen pública `ghcr.io/kevinrivm/nea-agent`).
- **postgres**: la base, con volumen propio.

No lleva Caddy ni publica puertos: el dominio y el certificado los pone el
Traefik de Dokploy.

## Antes de empezar

- Un servidor con Dokploy y **al menos 2 GB de RAM** (mejor 4 GB): el
  `next build` corre en el servidor. Con 2 GB, agrega swap.
- Un dominio o subdominio (p. ej. `crm.tudominio.com`) con un registro **A**
  hacia la IP del servidor. Meta exige HTTPS para el webhook de WhatsApp.
- La rama `engentfy` subida a GitHub
  (`https://github.com/webmaster840/vocero-crm-by-Engentfy`).

## 1. Crear el servicio

1. En Dokploy: **Projects → Create Project** (p. ej. `engentfy-crm`).
2. Dentro del proyecto: **Create Service → Compose**.
3. Pestaña **General**, en *Provider*:
   - **GitHub** (si conectaste la GitHub App de Dokploy): repositorio
     `webmaster840/vocero-crm-by-Engentfy`, rama **`engentfy`**.
   - o **Git**: URL `https://github.com/webmaster840/vocero-crm-by-Engentfy.git`,
     rama **`engentfy`** (el repo es público, no necesita llave).
4. *Compose Path*: **`./docker-compose.dokploy.yml`**.
5. *Compose Type*: **Docker Compose**. Guarda.

## 2. Variables (pestaña Environment)

Pega esto y reemplaza cada valor:

```env
APP_BASE_URL=https://crm.tudominio.com
POSTGRES_PASSWORD=REEMPLAZA_hex_32
BETTER_AUTH_SECRET=REEMPLAZA_base64_32_bytes
ENCRYPTION_KEY=REEMPLAZA_base64_32_bytes
META_WEBHOOK_VERIFY_TOKEN=REEMPLAZA_hex_32
BOT_API_KEY=REEMPLAZA_hex_48
# Opcionales (déjalas vacías o bórralas):
OPENROUTER_API_TOKEN=
META_APP_SECRET=
META_INSTAGRAM_APP_SECRET=
ALLOWED_WA_IDS=
```

Cómo generar los secretos (cualquiera de las dos):

- En el servidor (o en Git Bash):

  ```bash
  openssl rand -hex 16      # POSTGRES_PASSWORD y META_WEBHOOK_VERIFY_TOKEN
  openssl rand -base64 32   # BETTER_AUTH_SECRET y ENCRYPTION_KEY
  openssl rand -hex 24      # BOT_API_KEY
  ```

- En PowerShell (Windows):

  ```powershell
  $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
  ```

  (para los `hex`, cambia la última parte por `-join ($b | ForEach-Object { $_.ToString("x2") })`).

Atajo: en tu copia local, `pnpm init-env --domain crm.tudominio.com` crea un
`.env` con todos los secretos ya generados; copia de ahí los valores.

Notas:

- `ENCRYPTION_KEY` cifra los tokens guardados (WhatsApp, IA). **No la cambies**
  después de conectar cuentas: lo cifrado deja de poder leerse.
- `POSTGRES_PASSWORD` se fija la primera vez que arranca la base. Si la cambias
  después, el volumen conserva la anterior y la app no entra (borra el volumen
  `engentfy_pg` solo si aún no hay datos que conservar).
- Sin `BOT_API_KEY` el CRM funciona como bandeja manual (nadie contesta solo).
  Para eso, deja también vacías `BRAIN_DISPATCH_URL=` y `BRAIN_HEALTH_URL=`.

## 3. Dominio (pestaña Domains)

**Add Domain**:

| Campo | Valor |
|---|---|
| Service Name | `app` |
| Host | `crm.tudominio.com` (el mismo de `APP_BASE_URL`) |
| Path | `/` |
| Container Port | `3000` |
| HTTPS | activado |
| Certificate | Let's Encrypt |

## 4. Desplegar y comprobar

1. **Deploy**. El primer despliegue tarda varios minutos (instala dependencias
   y compila Next.js). Sigue el progreso en **Deployments → logs**.
2. Las migraciones de la base corren solas al arrancar el contenedor.
3. Comprueba la salud: `https://crm.tudominio.com/api/health` debe responder
   `{"ok":true, ...}`.
4. Abre `https://crm.tudominio.com`: verás el login de **Engentfy CRM**. Crea
   la cuenta del dueño.
5. Sigue la **Guía de inicio** del CRM: WhatsApp (Ajustes → WhatsApp), IA
   (Ajustes → IA) y, si quieres, la marca del cliente (Ajustes → Marca).

## Actualizar

Cada cambio que se sube a la rama `engentfy` se publica con **Deploy** (o
activa *Auto Deploy* en la pestaña General para que Dokploy despliegue en cada
push).

## Si algo falla

| Síntoma | Causa probable |
|---|---|
| El build se corta o el servidor se congela | Falta RAM para `next build`: agrega swap (2–4 GB) o usa un servidor más grande. |
| 404 o 502 en el dominio | El dominio no apunta a `app:3000`, o la app aún no pasa su healthcheck: revisa los logs del servicio `app`. |
| `password authentication failed` en los logs | Cambiaste `POSTGRES_PASSWORD` después del primer arranque (ver notas de arriba). |
| La app no arranca y menciona una variable | Falta una variable mínima o tiene mal formato (`ENCRYPTION_KEY` debe ser base64 de 32 bytes; `APP_BASE_URL` con `https://`). |
| El agente no contesta | `BOT_API_KEY` vacía, o el servicio `nea` no está sano: revisa sus logs. |

Más detalle de cada pieza (WhatsApp, canales, IA, FAQ): [README-upstream.md](README-upstream.md).
