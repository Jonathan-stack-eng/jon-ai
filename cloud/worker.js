import { providers } from "../server/providers.js";
import { accountingSummary } from "../server/accounting.js";
import { bridge, bridgeOnline, localModel } from "./ollama.js";

const bytes = new TextEncoder();
const hex = (data) =>
  Array.from(new Uint8Array(data), (x) => x.toString(16).padStart(2, "0")).join(
    "",
  );
const secret = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async (value) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.encode(value)));
async function equal(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
async function passwordHash(password, salt, pepper) {
  const key = await crypto.subtle.importKey(
    "raw",
    bytes.encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    await crypto.subtle.sign("HMAC", key, bytes.encode(salt + ":" + password)),
  );
}
function check(ok, status, code, message) {
  if (!ok) throw Object.assign(Error(message), { status, code });
}
async function readJson(req, limit) {
  check(
    req.headers.get("content-type")?.split(";")[0] === "application/json",
    415,
    "JSON_REQUIRED",
    "La solicitud debe ser JSON.",
  );
  const reader = req.body?.getReader();
  check(reader, 400, "BODY_REQUIRED", "Faltan datos.");
  const decoder = new TextDecoder();
  let len = 0,
    text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    len += value.length;
    if (len > limit) {
      await reader.cancel();
      check(false, 413, "BODY_LIMIT", "El archivo o mensaje supera el límite.");
    }
    text += decoder.decode(value, { stream: true });
  }
  let result;
  try {
    result = JSON.parse(text + decoder.decode());
  } catch {
    check(false, 400, "BAD_JSON", "JSON inválido.");
  }
  check(
    result && typeof result === "object" && !Array.isArray(result),
    400,
    "BAD_JSON",
    "Datos inválidos.",
  );
  return result;
}
async function handle(req, env, ctx, headers) {
  const { pathname, origin } = new URL(req.url);
  const client = req.headers.get("Origin");
  const json = (value, status = 200) =>
    Response.json(value, { status, headers });
  if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
  if (client) {
    check(
      [origin, "capacitor://localhost", "https://localhost"].includes(client),
      403,
      "BAD_ORIGIN",
      "Origen no autorizado.",
    );
    headers.set("Access-Control-Allow-Origin", client);
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Vary", "Origin");
  }
  if (req.method === "OPTIONS")
    return new Response(null, { status: 204, headers });
  const route = pathname.startsWith("/api/v1/") ? pathname.slice(8) : "";
  if (route === "health" && req.method === "GET") {
    return json({
      service: "jon-ai",
      auth: "cloud-v1",
      openai: !!env.OPENAI_API_KEY,
      gemini: !!env.GEMINI_API_KEY,
      ollama: await bridgeOnline(env),
    });
  }
  const db = env.DB;
  const bearer = req.headers
    .get("Authorization")
    ?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (route === "bridge" && req.method === "POST") {
    check(
      env.OLLAMA_BRIDGE_KEY && (await equal(bearer, env.OLLAMA_BRIDGE_KEY)),
      403,
      "BRIDGE_AUTH",
      "Puente no autorizado.",
    );
    return json(await bridge(env, await readJson(req, 70000)));
  }
  check(
    env.JON_AI_PEPPER?.length >= 32,
    503,
    "SERVICE_SETUP",
    "El servidor necesita configuración.",
  );
  const models = providers({
    OPENAI_API_KEY: env.OPENAI_API_KEY,
    OPENAI_MODEL: env.OPENAI_MODEL,
    GEMINI_API_KEY: env.GEMINI_API_KEY,
    GEMINI_MODEL: env.GEMINI_MODEL,
  });
  async function enableOllama() {
    if (await bridgeOnline(env))
      models.ollama = (messages, image) => localModel(env, messages, image);
  }
  const list = async (uid) =>
    (
      await db
        .prepare(
          "SELECT id,title,updated FROM chats WHERE uid=? ORDER BY updated DESC LIMIT 100",
        )
        .bind(uid)
        .all()
    ).results;
  if (req.method === "POST" && ["register", "login"].includes(route)) {
    const key = "auth:" + req.headers.get("CF-Connecting-IP");
    check(
      (await env.LIMIT.limit({ key })).success,
      429,
      "RATE_LIMIT",
      "Demasiados intentos. Reintenta en un minuto.",
    );
    const b = await readJson(req, 8192);
    const email =
      typeof b.email === "string" ? b.email.toLowerCase().trim() : "";
    check(
      email.length <= 180 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
        typeof b.password === "string" &&
        /^[a-f0-9]{64}$/.test(b.password),
      400,
      "BAD_CREDENTIALS",
      "Revisa el correo y actualiza la aplicación.",
    );
    if (route === "login") {
      const key = "auth-account:" + hex(await digest(email));
      check(
        (await env.LIMIT.limit({ key })).success,
        429,
        "RATE_LIMIT",
        "Demasiados intentos. Reintenta en un minuto.",
      );
    }
    let uid;
    if (route === "register") {
      check(
        typeof env.JON_AI_INVITE === "string" &&
          (await equal(b.invite, env.JON_AI_INVITE)),
        403,
        "INVITE",
        "Código de invitación incorrecto.",
      );
      uid = crypto.randomUUID();
      const salt = secret();
      const saved = await db
        .prepare("INSERT OR IGNORE INTO users VALUES(?,?,?,?)")
        .bind(
          uid,
          email,
          salt,
          await passwordHash(b.password, salt, env.JON_AI_PEPPER),
        )
        .run();
      check(
        saved.meta.changes === 1,
        409,
        "ACCOUNT_EXISTS",
        "No se pudo registrar. Prueba iniciar sesión.",
      );
    } else {
      const row = await db
        .prepare("SELECT * FROM users WHERE email=?")
        .bind(email)
        .first();
      const hash = await passwordHash(
        b.password,
        row?.salt || secret(),
        env.JON_AI_PEPPER,
      );
      check(
        row && (await equal(hash, row.hash)),
        401,
        "BAD_LOGIN",
        "Correo o contraseña incorrectos.",
      );
      uid = row.id;
    }
    const token = secret();
    await db
      .prepare("INSERT INTO sessions VALUES(?,?,?)")
      .bind(hex(await digest(token)), uid, Date.now() + 28800000)
      .run();
    ctx.waitUntil(
      db
        .prepare("DELETE FROM sessions WHERE expires<=?")
        .bind(Date.now())
        .run(),
    );
    await enableOllama();
    return json({
      token,
      providers: Object.keys(models),
      chats: await list(uid),
    });
  }
  check(bearer, 401, "SESSION", "Inicia sesión.");
  const hash = hex(await digest(bearer));
  if (route === "chats" && req.method === "GET") {
    // Una lectura de D1 para la sesión, el puente y los 100 títulos más recientes.
    const row = await db.prepare(`
      SELECT b.seen, (
        SELECT json_group_array(json_object('id', id, 'title', title, 'updated', updated))
        FROM (SELECT id, title, updated FROM chats
              WHERE uid = s.uid ORDER BY updated DESC LIMIT 100)
      ) AS chats
      FROM sessions s LEFT JOIN bridge b ON b.id = 1
      WHERE s.hash = ? AND s.expires > ?
    `).bind(hash, Date.now()).first();
    check(row, 401, "SESSION", "La sesión expiró. Inicia sesión de nuevo.");
    const available = Object.keys(models);
    if (env.OLLAMA_BRIDGE_KEY && Date.now() - (row.seen ?? 0) < 35000)
      available.push("ollama");
    headers.set("Content-Type", "application/json");
    return new Response(`{"providers":${JSON.stringify(available)},"chats":${row.chats}}`, { headers });
  }
  const session = await db
    .prepare("SELECT uid FROM sessions WHERE hash=? AND expires>?")
    .bind(hash, Date.now())
    .first();
  check(session, 401, "SESSION", "La sesión expiró. Inicia sesión de nuevo.");
  const { uid } = session;
  if (route === "logout" && req.method === "POST") {
    await db.prepare("DELETE FROM sessions WHERE hash=?").bind(hash).run();
    return json({ ok: true });
  }
  const select = db.prepare(
    "SELECT id,title,messages,revision FROM chats WHERE id=? AND uid=?",
  );
  const chatRoute = route.match(/^chats\/([a-f0-9-]{36})$/);
  if (chatRoute && req.method === "GET") {
    const chat = await select.bind(chatRoute[1], uid).first();
    check(chat, 404, "CHAT_NOT_FOUND", "Conversación inexistente.");
    return json({
      id: chat.id,
      title: chat.title,
      messages: JSON.parse(chat.messages),
    });
  }
  check(
    route === "messages" && req.method === "POST",
    404,
    "NOT_FOUND",
    "Ruta inexistente.",
  );
  check(
    (await env.LIMIT.limit({ key: "chat:" + uid })).success,
    429,
    "RATE_LIMIT",
    "Espera un minuto antes de enviar más consultas.",
  );
  const b = await readJson(req, 5700000);
  if (b.provider === "ollama") await enableOllama();
  const question = typeof b.question === "string" ? b.question.trim() : "";
  check(
    question.length > 0 && question.length <= 4000,
    400,
    "QUESTION",
    "Escribe entre 1 y 4.000 caracteres.",
  );
  check(
    typeof b.provider === "string" && Object.hasOwn(models, b.provider),
    503,
    "PROVIDER_OFFLINE",
    "Ese proveedor está desconectado o sin configurar.",
  );
  check(
    !b.id || typeof b.id === "string",
    400,
    "CHAT_ID",
    "Identificador inválido.",
  );
  const chat = b.id ? await select.bind(b.id, uid).first() : null;
  check(!b.id || chat, 404, "CHAT_NOT_FOUND", "Conversación inexistente.");
  const history = chat ? JSON.parse(chat.messages) : [];
  check(
    history.length <= 98 && (chat || !(await db
      .prepare("SELECT 1 AS full FROM chats WHERE uid=? LIMIT 1 OFFSET 99")
      .bind(uid)
      .first())),
    409,
    "CHAT_LIMIT",
    "Llegaste al límite del historial.",
  );
  let context = "",
    image;
  if (b.file) {
    if (b.file.mime === "application/pdf") {
      check(
        typeof b.file.text === "string" &&
          b.file.text.length > 0 &&
          b.file.text.length <= 20000,
        422,
        "PDF_TEXT",
        "No se encontró texto válido en el PDF.",
      );
      context += "\n\nTexto de referencia del PDF:\n" + b.file.text;
    } else {
      check(
        b.provider !== "ollama",
        422,
        "VISION_PROVIDER",
        "El puente de Ollama admite texto. Elige OpenAI o Gemini para imágenes.",
      );
      const { mime, data } = b.file;
      const prefixes = {
        "image/png": "iVBOR",
        "image/jpeg": "/9j/",
        "image/webp": "UklGR",
      };
      check(
        Object.hasOwn(prefixes, mime) &&
          typeof data === "string" &&
          data.length <= 5592410 &&
          data.startsWith(prefixes[mime]) &&
          !/[^A-Za-z0-9+/=]/.test(data),
        422,
        "IMAGE_FORMAT",
        "Selecciona un PNG, JPEG o WebP de hasta 4 MB.",
      );
      image = { mime, base64: data, url: "data:" + mime + ";base64," + data };
    }
  }
  if (b.ledgerToken) {
    try {
      context +=
        "\n\nTotales mensuales en centavos de USD:\n" +
        JSON.stringify(await accountingSummary(b.ledgerToken));
    } catch {
      check(
        false,
        422,
        "LEDGER",
        "No se pudo leer Jon Contabilidad. Verifica el token y vuelve a intentar.",
      );
    }
  }
  let answer;
  try {
    answer = await models[b.provider](
      [...history.slice(-10), { role: "user", content: question + context }],
      image,
    );
  } catch (error) {
    const upstream = String(error.message).match(/HTTP (\d{3})/)?.[1];
    console.warn(
      JSON.stringify({
        event: "provider_failure",
        provider: b.provider,
        upstream,
        requestId: headers.get("X-Request-ID"),
      }),
    );
    const reason =
      upstream === "429"
        ? "El proveedor alcanzó su cuota o límite temporal."
        : ["401", "403"].includes(upstream)
          ? "El proveedor rechazó las credenciales del servidor."
          : b.provider === "ollama"
            ? "Ollama tardó demasiado o perdió conexión con la PC."
            : "El proveedor no pudo completar la consulta.";
    check(false, 502, "PROVIDER_FAILURE", reason);
  }
  check(
    typeof answer === "string" && answer.trim(),
    502,
    "NO_OUTPUT",
    "El modelo no devolvió texto.",
  );
  history.push(
    { role: "user", content: question },
    { role: "assistant", content: answer.slice(0, 16000) },
  );
  const id = chat?.id ?? crypto.randomUUID();
  const title = chat?.title ?? question.slice(0, 72);
  const data = JSON.stringify(history);
  const write = chat
    ? await db
        .prepare(
          "UPDATE chats SET updated=?,messages=?,revision=revision+1 WHERE id=? AND uid=? AND revision=?",
        )
        .bind(Date.now(), data, id, uid, chat.revision)
        .run()
    : await db
        .prepare(
          "INSERT INTO chats(id,uid,title,updated,messages) VALUES(?,?,?,?,?)",
        )
        .bind(id, uid, title, Date.now(), data)
        .run();
  check(
    write.meta.changes === 1,
    409,
    "CHAT_CHANGED",
    "Cambió el historial en otro dispositivo. Vuelve a abrir la conversación.",
  );
  return json({ id, title, messages: history, chats: await list(uid) }, 201);
}

export default {
  async fetch(req, env, ctx) {
    const requestId = crypto.randomUUID();
    const headers = new Headers({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Request-ID": requestId,
    });
    try {
      return await handle(req, env, ctx, headers);
    } catch (error) {
      const status = error.status || 500,
        code = error.code || "INTERNAL";
      if (status >= 500)
        console.error(
          JSON.stringify({ event: "request_error", status, code, requestId }),
        );
      return Response.json(
        {
          error: error.status
            ? error.message
            : "Error inesperado del servidor.",
          code,
          requestId,
        },
        { status, headers },
      );
    }
  },
};
