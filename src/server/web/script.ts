/**
 * 080 — El script que el negocio pega en su sitio (`GET /widget.js`).
 *
 * Por qué es una cadena y no un módulo compilado: lo ejecuta el navegador de
 * un sitio AJENO, sin el empaquetador de Next, así que tiene que ser un único
 * archivo autocontenido. Escrito a mano en JavaScript que entiende cualquier
 * navegador actual, sin dependencias. (Dentro de esta cadena no puede haber
 * comillas invertidas ni la secuencia de interpolación: rompería el literal.)
 *
 * Reglas que lo sostienen:
 *
 * - **Nada de `innerHTML` con datos.** Todo texto entra por `textContent` o
 *   `createTextNode`; los enlaces se arman con `createElement("a")` y solo
 *   con `http:`/`https:`; el color del acento se valida contra `#rrggbb`
 *   antes de tocar el CSS, y el logo solo si es una URL http(s). Un mensaje
 *   con `<script>` se ve como texto.
 * - **Shadow DOM**: el CSS del sitio no deforma el widget y el del widget no
 *   se derrama sobre el sitio.
 * - **Sin secretos**: la llave pública va en el snippet; el visitante guarda
 *   su id y su firma en `localStorage` (clave `vocero-widget:<llave>`), que
 *   solo sirven para su propia conversación.
 * - **Las respuestas llegan por espera larga** (`/api/widget/poll` con
 *   `wait`): el servidor sostiene la petición hasta que hay algo nuevo, así
 *   que la respuesta aparece al instante con unas pocas peticiones por
 *   minuto. Solo pregunta quien ya escribió y con la pestaña visible.
 * - **Idioma**: inglés por defecto, español si el navegador prefiere español
 *   (o `data-lang="es"` en el snippet).
 *
 * Para las pruebas: con `window.__voceroWidgetTest = true` el script expone
 * sus funciones puras en `window.__voceroWidgetCore` y no toca el DOM.
 */
export const WIDGET_JS = String.raw`(function () {
  "use strict";
  var w = window;
  var d = document;
  if (w.__voceroWidget) return;
  w.__voceroWidget = true;

  // ------------------------------------------------------------------ textos
  var TEXTOS = {
    en: {
      open: "Open chat",
      close: "Close chat",
      subtitle: "We usually reply in a few minutes",
      placeholder: "Write a message…",
      send: "Send",
      formIntro: "Before we start, how can we reach you?",
      name: "Your name",
      email: "Your email",
      start: "Start chat",
      skip: "Skip",
      needBoth: "Please enter your name and a valid email.",
      badEmail: "That email doesn't look right.",
      sending: "Sending…",
      failed: "Not sent · Retry",
      typing: "Typing…",
      tooLong: "That message is too long.",
      error: "Something went wrong. Please try again.",
      unread: "unread messages"
    },
    es: {
      open: "Abrir chat",
      close: "Cerrar chat",
      subtitle: "Normalmente respondemos en unos minutos",
      placeholder: "Escribe un mensaje…",
      send: "Enviar",
      formIntro: "Antes de empezar, ¿cómo podemos contactarte?",
      name: "Tu nombre",
      email: "Tu correo",
      start: "Iniciar chat",
      skip: "Omitir",
      needBoth: "Escribe tu nombre y un correo válido.",
      badEmail: "Ese correo no parece válido.",
      sending: "Enviando…",
      failed: "No se envió · Reintentar",
      typing: "Escribiendo…",
      tooLong: "El mensaje es demasiado largo.",
      error: "Algo salió mal. Inténtalo de nuevo.",
      unread: "mensajes sin leer"
    }
  };
  var MAX_TEXTO = 2000;

  // --------------------------------------------------------- funciones puras
  /** "es" si el primer idioma preferido es español; si no, inglés. */
  function idioma(preferidos) {
    for (var i = 0; i < preferidos.length; i++) {
      var l = String(preferidos[i] || "").toLowerCase();
      if (l) return l.indexOf("es") === 0 ? "es" : "en";
    }
    return "en";
  }

  function colorValido(c) {
    return typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c);
  }

  function correoValido(c) {
    return typeof c === "string" && c.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c);
  }

  function enlaceSeguro(href) {
    try {
      var u = new URL(href);
      return u.protocol === "https:" || u.protocol === "http:";
    } catch (e) {
      return false;
    }
  }

  /** Texto → trozos de texto y de enlace. Quien pinta usa textContent con cada uno. */
  function trozos(texto) {
    var s = String(texto == null ? "" : texto);
    var re = /\bhttps?:\/\/[^\s<>"']+|\bwww\.[^\s<>"']+/gi;
    var out = [];
    var ultimo = 0;
    var m;
    while ((m = re.exec(s))) {
      var crudo = m[0].replace(/[.,;:!?)\]}]+$/, "");
      if (!crudo) continue;
      if (m.index > ultimo) out.push({ t: "text", v: s.slice(ultimo, m.index) });
      var href = /^www\./i.test(crudo) ? "https://" + crudo : crudo;
      out.push(enlaceSeguro(href) && href.indexOf(".") > 0 ? { t: "link", v: crudo, href: href } : { t: "text", v: crudo });
      ultimo = m.index + crudo.length;
      re.lastIndex = ultimo;
    }
    if (ultimo < s.length) out.push({ t: "text", v: s.slice(ultimo) });
    return out;
  }

  /**
   * Junta lo que había con lo que mandó el servidor: descarta por id lo ya
   * visto y reemplaza la burbuja optimista del visitante por su eco (mismo
   * clientId). El orden es el de llegada: el servidor manda en orden.
   */
  function fusionar(lista, nuevos) {
    var res = lista.slice();
    var vistos = {};
    var i;
    for (i = 0; i < res.length; i++) if (res[i].id) vistos[res[i].id] = true;
    for (i = 0; i < nuevos.length; i++) {
      var n = nuevos[i];
      if (!n || typeof n.id !== "string" || vistos[n.id]) continue;
      var item = {
        id: n.id,
        clientId: typeof n.clientId === "string" ? n.clientId : null,
        from: n.from === "visitor" ? "visitor" : "agent",
        text: String(n.text == null ? "" : n.text),
        at: typeof n.at === "string" ? n.at : "",
        estado: "ok"
      };
      var j = -1;
      if (item.clientId) {
        for (var k = 0; k < res.length; k++) {
          if (!res[k].id && res[k].clientId === item.clientId) {
            j = k;
            break;
          }
        }
      }
      if (j >= 0) res[j] = item;
      else res.push(item);
      vistos[item.id] = true;
    }
    return res;
  }

  function nuevoId() {
    var abc = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    var bytes = new Uint8Array(16);
    if (w.crypto && w.crypto.getRandomValues) w.crypto.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    var s = "";
    for (var j = 0; j < bytes.length; j++) s += abc.charAt(bytes[j] % abc.length);
    return s;
  }

  if (w.__voceroWidgetTest) {
    w.__voceroWidgetCore = {
      TEXTOS: TEXTOS,
      idioma: idioma,
      colorValido: colorValido,
      correoValido: correoValido,
      enlaceSeguro: enlaceSeguro,
      trozos: trozos,
      fusionar: fusionar,
      nuevoId: nuevoId
    };
    return;
  }

  // ---------------------------------------------------------------- arranque
  var yo = d.currentScript;
  if (!yo || !yo.getAttribute("data-key")) {
    var scripts = d.querySelectorAll("script[data-key]");
    for (var s = 0; s < scripts.length; s++) {
      if (/\/widget\.js(\?|#|$)/.test(scripts[s].src)) yo = scripts[s];
    }
  }
  var KEY = yo && yo.getAttribute("data-key");
  if (!KEY) {
    if (w.console) console.warn("[widget] falta data-key en el script del chat");
    return;
  }
  var BASE;
  try {
    BASE = new URL(yo.src, w.location.href).origin;
  } catch (e) {
    return;
  }
  var langAttr = (yo.getAttribute("data-lang") || "").toLowerCase();
  var LANG = langAttr === "es" || langAttr === "en"
    ? langAttr
    : idioma((w.navigator && (w.navigator.languages || [w.navigator.language])) || []);
  var T = TEXTOS[LANG];
  var CLAVE = "vocero-widget:" + KEY;

  function leerEstado() {
    try {
      var v = JSON.parse(w.localStorage.getItem(CLAVE) || "null");
      return v && typeof v === "object" ? v : {};
    } catch (e) {
      return {};
    }
  }
  function guardarEstado() {
    try {
      w.localStorage.setItem(CLAVE, JSON.stringify(estado));
    } catch (e) {}
  }

  var estado = leerEstado();
  var config = null;
  var mensajes = [];
  var abierto = false;
  var sinLeer = 0;
  var escribiendo = false;
  var ultimoAt = null;
  var consultando = false;
  var detenido = false;
  var fallos = 0;
  var sesionEnCurso = null;
  var el = {};

  function api(ruta, metodo, cuerpo, ms) {
    var ctl = w.AbortController ? new AbortController() : null;
    var reloj = ctl ? setTimeout(function () { ctl.abort(); }, ms || 15000) : null;
    var opts = { method: metodo, mode: "cors", credentials: "omit", signal: ctl ? ctl.signal : undefined };
    if (cuerpo) {
      opts.headers = { "content-type": "application/json" };
      opts.body = JSON.stringify(cuerpo);
    }
    return fetch(BASE + "/api/widget/" + ruta + "?key=" + encodeURIComponent(KEY), opts).then(
      function (r) {
        if (reloj) clearTimeout(reloj);
        return r.json().catch(function () { return null; }).then(function (j) {
          return { status: r.status, ok: r.ok, json: j };
        });
      },
      function (err) {
        if (reloj) clearTimeout(reloj);
        throw err;
      }
    );
  }

  function credenciales() {
    return { visitorId: estado.v, token: estado.t };
  }

  function olvidarCredenciales() {
    delete estado.v;
    delete estado.t;
    delete estado.started;
    guardarEstado();
    ultimoAt = null;
  }

  function asegurarSesion() {
    if (estado.v && estado.t) return Promise.resolve(true);
    if (sesionEnCurso) return sesionEnCurso;
    sesionEnCurso = api("session", "POST", { visitorId: null, token: null }).then(
      function (r) {
        sesionEnCurso = null;
        if (r.ok && r.json && typeof r.json.visitorId === "string" && typeof r.json.token === "string") {
          estado.v = r.json.visitorId;
          estado.t = r.json.token;
          guardarEstado();
          return true;
        }
        return false;
      },
      function () {
        sesionEnCurso = null;
        return false;
      }
    );
    return sesionEnCurso;
  }

  // ------------------------------------------------------------------- DOM
  function crear(tag, clase, texto) {
    var n = d.createElement(tag);
    if (clase) n.className = clase;
    if (texto != null) n.textContent = texto;
    return n;
  }

  function icono(rutas) {
    var ns = "http://www.w3.org/2000/svg";
    var svg = d.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "22");
    svg.setAttribute("height", "22");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    for (var i = 0; i < rutas.length; i++) {
      var p = d.createElementNS(ns, "path");
      p.setAttribute("d", rutas[i]);
      svg.appendChild(p);
    }
    return svg;
  }
  var ICONO_CHAT = ["M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-5A8 8 0 1 1 21 12Z"];
  var ICONO_CERRAR = ["M18 6 6 18", "M6 6l12 12"];
  var ICONO_ENVIAR = ["M5 12h14", "M13 6l6 6-6 6"];

  var CSS = [
    ":host{all:initial}",
    ".root{position:fixed;right:20px;bottom:20px;z-index:2147483000;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.4;color:#16171b}",
    ".root *{box-sizing:border-box}",
    ".root [hidden]{display:none!important}",
    "button,input,textarea{font:inherit}",
    ".bubble{position:relative;width:58px;height:58px;border-radius:50%;border:0;cursor:pointer;background:var(--acc);color:var(--fg);box-shadow:0 8px 24px rgba(16,24,40,.22);display:flex;align-items:center;justify-content:center;transition:transform .15s}",
    ".bubble:hover{transform:scale(1.05)}",
    ".bubble svg{width:26px;height:26px}",
    ".badge{position:absolute;top:-3px;right:-3px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#dc2626;color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;border:2px solid #fff}",
    ".panel{position:absolute;right:0;bottom:74px;width:370px;height:580px;max-height:calc(100vh - 110px);background:#fff;border-radius:18px;box-shadow:0 16px 48px rgba(16,24,40,.24);display:flex;flex-direction:column;overflow:hidden}",
    ".panel[hidden]{display:none}",
    "@media (max-width:480px){.panel{position:fixed;inset:0;width:auto;height:auto;max-height:none;border-radius:0}.root.open .bubble{display:none}}",
    ".head{background:var(--acc);color:var(--fg);padding:14px 14px 14px 16px;display:flex;gap:11px;align-items:center}",
    ".logo{width:38px;height:38px;flex:none;border-radius:11px;background:rgba(255,255,255,.18);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:17px;overflow:hidden}",
    ".logo img{width:100%;height:100%;object-fit:cover}",
    ".titles{flex:1;min-width:0}",
    ".name{font-weight:700;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".sub{font-size:12px;opacity:.85}",
    ".x{background:transparent;border:0;color:inherit;cursor:pointer;width:34px;height:34px;border-radius:9px;display:flex;align-items:center;justify-content:center}",
    ".x:hover{background:rgba(255,255,255,.16)}",
    ".log{flex:1;overflow-y:auto;padding:16px 14px;background:#f5f6f8;display:flex;flex-direction:column;gap:8px}",
    ".msg{max-width:84%;display:flex;flex-direction:column}",
    ".msg.them{align-self:flex-start}",
    ".msg.me{align-self:flex-end;align-items:flex-end}",
    ".txt{padding:9px 12px;border-radius:15px;white-space:pre-wrap;overflow-wrap:anywhere}",
    ".them .txt{background:#fff;border:1px solid #e4e7ec;border-bottom-left-radius:5px}",
    ".me .txt{background:var(--acc);color:var(--fg);border-bottom-right-radius:5px}",
    ".txt a{color:inherit;text-decoration:underline}",
    ".them .txt a{color:var(--acc)}",
    ".meta{font-size:11px;color:#667085;margin-top:3px}",
    ".retry{color:#b42318;background:none;border:0;cursor:pointer;font-size:11px;padding:0;margin-top:3px;text-decoration:underline}",
    ".typing{align-self:flex-start;background:#fff;border:1px solid #e4e7ec;border-radius:15px;border-bottom-left-radius:5px;padding:10px 13px;display:flex;gap:4px}",
    ".typing i{width:6px;height:6px;border-radius:50%;background:#98a2b3;animation:vw-b 1.2s infinite ease-in-out}",
    ".typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}",
    "@keyframes vw-b{0%,80%,100%{opacity:.35;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}",
    ".compose{display:flex;gap:8px;padding:10px;border-top:1px solid #e4e7ec;background:#fff;align-items:flex-end}",
    ".compose textarea{flex:1;resize:none;border:1px solid #d0d5dd;border-radius:11px;padding:9px 11px;min-height:40px;max-height:120px;outline:none;color:#16171b;background:#fff}",
    ".compose textarea:focus,.form input:focus{border-color:var(--acc);box-shadow:0 0 0 3px rgba(16,24,40,.06)}",
    ".send{width:40px;height:40px;flex:none;border-radius:11px;border:0;background:var(--acc);color:var(--fg);cursor:pointer;display:flex;align-items:center;justify-content:center}",
    ".send:disabled{opacity:.45;cursor:default}",
    ".form{padding:14px;border-top:1px solid #e4e7ec;background:#fff;display:flex;flex-direction:column;gap:8px}",
    ".form p{margin:0 0 2px;font-size:13px;color:#344054}",
    ".form input{border:1px solid #d0d5dd;border-radius:11px;padding:9px 11px;color:#16171b;background:#fff;outline:none}",
    ".btn{background:var(--acc);color:var(--fg);border:0;border-radius:11px;padding:10px;font-weight:600;cursor:pointer}",
    ".btn:disabled{opacity:.6;cursor:default}",
    ".link{background:none;border:0;color:#475467;cursor:pointer;font-size:13px;text-decoration:underline;align-self:center}",
    ".err{color:#b42318;font-size:12px;margin:0}",
    ".err:empty{display:none}",
    "button:focus-visible,textarea:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid var(--acc);outline-offset:2px}"
  ].join("");

  function construir() {
    var host = crear("div");
    host.id = "vocero-chat-widget";
    var raiz = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    var estilo = crear("style");
    estilo.textContent = CSS;
    raiz.appendChild(estilo);

    var root = crear("div", "root");
    var acento = colorValido(config.accent) ? config.accent : "#2563eb";
    var tinta = colorValido(config.accentFg) ? config.accentFg : "#ffffff";
    root.style.setProperty("--acc", acento);
    root.style.setProperty("--fg", tinta);

    // Ventana
    var panel = crear("div", "panel");
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", String(config.name || ""));

    var head = crear("div", "head");
    var logo = crear("div", "logo");
    if (typeof config.logoUrl === "string" && /^https?:\/\//i.test(config.logoUrl)) {
      var img = crear("img");
      img.alt = "";
      img.src = config.logoUrl;
      logo.appendChild(img);
    } else {
      logo.textContent = String(config.name || "?").trim().charAt(0).toUpperCase() || "?";
    }
    var titles = crear("div", "titles");
    titles.appendChild(crear("div", "name", String(config.name || "")));
    titles.appendChild(crear("div", "sub", T.subtitle));
    var cerrar = crear("button", "x");
    cerrar.type = "button";
    cerrar.setAttribute("aria-label", T.close);
    cerrar.appendChild(icono(ICONO_CERRAR));
    cerrar.addEventListener("click", function () { alternar(false); });
    head.appendChild(logo);
    head.appendChild(titles);
    head.appendChild(cerrar);

    var log = crear("div", "log");
    log.setAttribute("role", "log");
    log.setAttribute("aria-live", "polite");

    // Formulario de contacto
    var form = crear("form", "form");
    form.noValidate = true;
    form.appendChild(crear("p", null, T.formIntro));
    var inNombre = crear("input");
    inNombre.type = "text";
    inNombre.name = "name";
    inNombre.maxLength = 80;
    inNombre.autocomplete = "name";
    inNombre.placeholder = T.name;
    inNombre.setAttribute("aria-label", T.name);
    var inCorreo = crear("input");
    inCorreo.type = "email";
    inCorreo.name = "email";
    inCorreo.maxLength = 200;
    inCorreo.autocomplete = "email";
    inCorreo.placeholder = T.email;
    inCorreo.setAttribute("aria-label", T.email);
    var errForm = crear("p", "err");
    errForm.setAttribute("role", "alert");
    var empezar = crear("button", "btn", T.start);
    empezar.type = "submit";
    var omitir = crear("button", "link", T.skip);
    omitir.type = "button";
    form.appendChild(inNombre);
    form.appendChild(inCorreo);
    form.appendChild(errForm);
    form.appendChild(empezar);
    form.appendChild(omitir);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      enviarContacto(inNombre.value, inCorreo.value);
    });
    omitir.addEventListener("click", function () {
      estado.contact = "skipped";
      guardarEstado();
      pintar();
      enfocar();
    });

    // Compositor
    var compose = crear("form", "compose");
    var area = crear("textarea");
    area.rows = 1;
    area.maxLength = MAX_TEXTO;
    area.placeholder = T.placeholder;
    area.setAttribute("aria-label", T.placeholder);
    var enviarBtn = crear("button", "send");
    enviarBtn.type = "submit";
    enviarBtn.setAttribute("aria-label", T.send);
    enviarBtn.appendChild(icono(ICONO_ENVIAR));
    compose.appendChild(area);
    compose.appendChild(enviarBtn);
    var errCompose = crear("p", "err");
    errCompose.setAttribute("role", "alert");
    compose.addEventListener("submit", function (e) {
      e.preventDefault();
      enviar(area.value);
    });
    area.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        enviar(area.value);
      }
    });
    area.addEventListener("input", function () {
      area.style.height = "auto";
      area.style.height = Math.min(area.scrollHeight, 120) + "px";
      enviarBtn.disabled = !area.value.trim();
    });
    enviarBtn.disabled = true;

    panel.appendChild(head);
    panel.appendChild(log);
    panel.appendChild(form);
    panel.appendChild(compose);
    panel.appendChild(errCompose);
    panel.addEventListener("keydown", function (e) {
      if (e.key === "Escape") alternar(false);
    });

    // Burbuja
    var burbuja = crear("button", "bubble");
    burbuja.type = "button";
    burbuja.setAttribute("aria-label", T.open);
    burbuja.setAttribute("aria-expanded", "false");
    burbuja.appendChild(icono(ICONO_CHAT));
    var badge = crear("span", "badge");
    badge.hidden = true;
    burbuja.appendChild(badge);
    burbuja.addEventListener("click", function () { alternar(!abierto); });

    root.appendChild(panel);
    root.appendChild(burbuja);
    raiz.appendChild(root);
    d.body.appendChild(host);

    el = {
      root: root, panel: panel, log: log, form: form, compose: compose, area: area,
      enviarBtn: enviarBtn, errCompose: errCompose, errForm: errForm, empezar: empezar,
      omitir: omitir, inNombre: inNombre, burbuja: burbuja, badge: badge
    };
  }

  function pideContacto() {
    return config.askContact !== "off" && !estado.contact;
  }

  function pintar() {
    if (!el.log) return;
    var abajo = el.log.scrollHeight - el.log.scrollTop - el.log.clientHeight < 40;
    while (el.log.firstChild) el.log.removeChild(el.log.firstChild);

    var greeting = config.greeting && config.greeting[LANG];
    if (greeting) el.log.appendChild(burbujaDe({ from: "agent", text: String(greeting), estado: "ok" }));
    for (var i = 0; i < mensajes.length; i++) el.log.appendChild(burbujaDe(mensajes[i]));
    if (escribiendo) {
      var t = crear("div", "typing");
      t.setAttribute("aria-label", T.typing);
      t.appendChild(crear("i"));
      t.appendChild(crear("i"));
      t.appendChild(crear("i"));
      el.log.appendChild(t);
    }
    if (abajo || abierto) el.log.scrollTop = el.log.scrollHeight;

    var formVisible = pideContacto();
    el.form.hidden = !formVisible;
    el.compose.hidden = formVisible;
    el.omitir.hidden = config.askContact !== "optional";

    el.badge.hidden = sinLeer === 0;
    el.badge.textContent = sinLeer > 9 ? "9+" : String(sinLeer);
    el.burbuja.setAttribute("aria-label", sinLeer ? T.open + " (" + sinLeer + " " + T.unread + ")" : T.open);
  }

  function burbujaDe(m) {
    var caja = crear("div", "msg " + (m.from === "visitor" ? "me" : "them"));
    var txt = crear("div", "txt");
    var partes = trozos(m.text);
    for (var i = 0; i < partes.length; i++) {
      var p = partes[i];
      if (p.t === "link") {
        var a = crear("a");
        a.href = p.href;
        a.textContent = p.v;
        a.target = "_blank";
        a.rel = "noopener noreferrer nofollow";
        txt.appendChild(a);
      } else {
        txt.appendChild(d.createTextNode(p.v));
      }
    }
    caja.appendChild(txt);
    if (m.estado === "enviando") caja.appendChild(crear("div", "meta", T.sending));
    if (m.estado === "fallo") {
      var r = crear("button", "retry", T.failed);
      r.type = "button";
      r.addEventListener("click", function () { mandar(m); });
      caja.appendChild(r);
    }
    return caja;
  }

  function enfocar() {
    setTimeout(function () {
      if (!abierto) return;
      if (pideContacto()) el.inNombre.focus();
      else el.area.focus();
    }, 30);
  }

  function alternar(abrir) {
    abierto = abrir;
    el.panel.hidden = !abrir;
    el.root.className = abrir ? "root open" : "root";
    el.burbuja.setAttribute("aria-expanded", abrir ? "true" : "false");
    if (abrir) {
      sinLeer = 0;
      consultar();
      enfocar();
    } else {
      el.burbuja.focus();
    }
    pintar();
  }

  // --------------------------------------------------------------- acciones
  function enviarContacto(nombre, correo) {
    nombre = String(nombre || "").trim();
    correo = String(correo || "").trim();
    el.errForm.textContent = "";
    var obligatorio = config.askContact === "required";
    if (obligatorio && (!nombre || !correoValido(correo))) {
      el.errForm.textContent = T.needBoth;
      return;
    }
    if (correo && !correoValido(correo)) {
      el.errForm.textContent = T.badEmail;
      return;
    }
    if (!nombre && !correo) {
      estado.contact = "skipped";
      guardarEstado();
      pintar();
      enfocar();
      return;
    }
    el.empezar.disabled = true;
    asegurarSesion()
      .then(function (ok) {
        if (!ok) throw new Error("sesion");
        var c = credenciales();
        c.name = nombre || null;
        c.email = correo || null;
        return api("contact", "POST", c);
      })
      .then(function (r) {
        if (r.status === 401) {
          olvidarCredenciales();
          throw new Error("sesion");
        }
        if (!r.ok) throw new Error(String(r.status));
        estado.contact = "done";
        guardarEstado();
        el.empezar.disabled = false;
        pintar();
        enfocar();
      })
      .catch(function () {
        el.empezar.disabled = false;
        el.errForm.textContent = T.error;
      });
  }

  function enviar(texto) {
    texto = String(texto || "").trim();
    el.errCompose.textContent = "";
    if (!texto) return;
    if (texto.length > MAX_TEXTO) {
      el.errCompose.textContent = T.tooLong;
      return;
    }
    el.area.value = "";
    el.area.style.height = "auto";
    el.enviarBtn.disabled = true;
    var m = { id: null, clientId: nuevoId(), from: "visitor", text: texto, at: "", estado: "enviando", intentos: 0 };
    mensajes.push(m);
    pintar();
    mandar(m);
  }

  function mandar(m) {
    m.estado = "enviando";
    pintar();
    asegurarSesion()
      .then(function (ok) {
        if (!ok) throw new Error("sesion");
        var c = credenciales();
        c.clientId = m.clientId;
        c.text = m.text;
        return api("messages", "POST", c);
      })
      .then(function (r) {
        if (r.status === 401 && m.intentos < 1) {
          m.intentos++;
          olvidarCredenciales();
          return mandar(m);
        }
        if (!r.ok) throw new Error(String(r.status));
        if (m.estado === "enviando") m.estado = "ok";
        estado.started = true;
        guardarEstado();
        pintar();
        consultar();
      })
      .catch(function () {
        m.estado = "fallo";
        pintar();
      });
  }

  function recibir(r) {
    var nuevos = Array.isArray(r.messages) ? r.messages : [];
    var antes = {};
    for (var i = 0; i < mensajes.length; i++) if (mensajes[i].id) antes[mensajes[i].id] = true;
    var delAgente = 0;
    for (var j = 0; j < nuevos.length; j++) {
      var n = nuevos[j];
      if (!n || typeof n.at !== "string") continue;
      if (!ultimoAt || n.at > ultimoAt) ultimoAt = n.at;
      if (n.from !== "visitor" && !antes[n.id]) delAgente++;
    }
    mensajes = fusionar(mensajes, nuevos);
    escribiendo = r.typing === true;
    if (delAgente && !abierto) sinLeer += delAgente;
    pintar();
  }

  /** La espera larga: una petición viva a la vez, solo con la pestaña visible. */
  function consultar() {
    if (consultando || detenido || !estado.started || !estado.v || d.hidden) return;
    consultando = true;
    var primera = ultimoAt === null;
    var c = credenciales();
    c.after = ultimoAt;
    c.wait = !primera;
    c.typing = escribiendo;
    api("poll", "POST", c, 35000)
      .then(function (r) {
        consultando = false;
        if (r.status === 401) {
          olvidarCredenciales();
          return;
        }
        if (r.status === 403 || r.status === 404) {
          detenido = true;
          return;
        }
        if (!r.ok || !r.json) throw new Error(String(r.status));
        fallos = 0;
        recibir(r.json);
        setTimeout(consultar, 0);
      })
      .catch(function () {
        consultando = false;
        fallos++;
        setTimeout(consultar, Math.min(30000, 1000 * Math.pow(2, fallos)));
      });
  }

  function iniciar() {
    api("config", "GET", null)
      .then(function (r) {
        if (!r.ok || !r.json) {
          if (w.console) console.warn("[widget] el chat no está disponible (" + r.status + ")");
          return;
        }
        config = r.json;
        construir();
        pintar();
        consultar();
        d.addEventListener("visibilitychange", function () {
          if (!d.hidden) consultar();
        });
      })
      .catch(function () {});
  }

  if (d.body) iniciar();
  else d.addEventListener("DOMContentLoaded", iniciar);
})();
`;
