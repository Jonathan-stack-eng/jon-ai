import { createServer } from "node:http";
import { readFileSync, statSync, createReadStream, existsSync, readdirSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { database, digest, secret, same, passwordHash } from "./database.js";
import { providers } from "./providers.js";
import { accountingSummary } from "./accounting.js";
import { attachment } from "./attachments.js";

if (existsSync(".env")) process.loadEnvFile();
function requireValue(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const authRoutes = new Set(["register", "login"]);
async function readJson(req, limit) {
  requireValue(
    req.headers["content-type"] === "application/json",
    "Se requiere JSON.",
    415,
  );
  const parts = [];
  let length = 0;
  for await (const part of req) {
    length += part.length;
    requireValue(length <= limit, "Solicitud demasiado grande.", 413);
    parts.push(part);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(parts).toString());
  } catch {
    requireValue(false, "JSON inválido.");
  }
  requireValue(
    body && typeof body === "object" && !Array.isArray(body),
    "Datos inválidos.",
  );
  return body;
}

export function createApp({
  db,
  env = process.env,
  adapters = providers(env),
  ledger = accountingSummary,
}) {
  const configuredOrigin = env.JON_AI_ORIGIN;
  if (configuredOrigin)
    requireValue(
      configuredOrigin.startsWith("https://") &&
        new URL(configuredOrigin).origin === configuredOrigin,
      "JON_AI_ORIGIN debe ser un origen HTTPS.",
    );
  const assets = new Map();
  if (existsSync("dist/index.html")) {
    assets.set("/", [
      "text/html; charset=utf-8",
      "dist/index.html",
    ]);
    for (const name of readdirSync("dist/assets")) {
      assets.set("/assets/" + name, [
        name.endsWith(".css") ? "text/css" : "text/javascript",
        "dist/assets/" + name,
      ]);
    }
  }
  // Mantener solo recursos públicos pequeños hasta el próximo reinicio.
  const cached = new Map();
  let remaining = 512 * 1024;
  for (const [, filename] of assets.values()) {
    if (cached.has(filename)) continue;
    const stat = statSync(filename, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > Math.min(remaining, 256 * 1024)) continue;
    const content = readFileSync(filename);
    cached.set(filename, content);
    remaining -= content.length;
  }
  const inFlight = new Set();
  let hits = 0,
    reset = 0,
    passwordJobs = 0;
  const list = (user) =>
    db
      .prepare(
        "SELECT id,title,updated FROM chats WHERE user=? ORDER BY updated DESC LIMIT 100",
      )
      .all(user);
  const server = createServer(async (req, res) => {
    const json = (status, data) => {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify(data));
    };
    const requestId = randomUUID();
    res.setHeader("X-Request-ID", requestId);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    try {
      const origin =
        configuredOrigin || "http://127.0.0.1:" + server.address().port;
      requireValue(
        req.headers.host === new URL(origin).host,
        "Host incorrecto.",
        403,
      );
      const client = req.headers.origin;
      if (client) {
        requireValue(
          [origin, "capacitor://localhost", "https://localhost"].includes(
            client,
          ),
          "Origen no autorizado.",
          403,
        );
        res.setHeader("Access-Control-Allow-Origin", client);
        res.setHeader("Vary", "Origin");
        res.setHeader(
          "Access-Control-Allow-Headers",
          "Authorization, Content-Type",
        );
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        return res.end();
      }
      const pathname = new URL(req.url, origin).pathname;
      if (req.method === "GET" && assets.has(pathname)) {
        const [type, data] = assets.get(pathname);
        res.setHeader("Content-Type", type);
        const content = cached.get(data);
        if (content) return res.end(content);
        await pipeline(createReadStream(data), res);
        return;
      }
      requireValue(pathname.startsWith("/api/v1/"), "Ruta desconocida.", 404);
      const route = pathname.slice(8);
      if (req.method === "GET" && route === "health")
        return json(200, { service: "jon-ai" });
      if (req.method === "POST" && authRoutes.has(route)) {
        if (Date.now() > reset) {
          reset = Date.now() + 60000;
          hits = 0;
        }
        requireValue(
          ++hits <= 25 && passwordJobs < 4,
          "Reintenta en un minuto.",
          429,
        );
        passwordJobs++;
        try {
          const body = await readJson(req, 8192);
          const email =
            typeof body.email === "string"
              ? body.email.trim().toLowerCase()
              : "";
          requireValue(
            email.length <= 180 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
            "Correo inválido.",
          );
          requireValue(
            typeof body.password === "string" &&
              body.password.length >= 12 &&
              body.password.length <= 128,
            "Usa entre 12 y 128 caracteres.",
          );
          let user = db.prepare("SELECT * FROM users WHERE email=?").get(email);
          if (route === "register") {
            requireValue(
              env.JON_AI_INVITE?.length >= 16 &&
                typeof body.invite === "string" &&
                same(body.invite, env.JON_AI_INVITE),
              "Invitación incorrecta o registro deshabilitado.",
              403,
            );
            const salt = secret();
            const hash = await passwordHash(body.password, salt);
            user = db
              .prepare(
                "INSERT OR IGNORE INTO users(email,salt,hash) VALUES(?,?,?) RETURNING id",
              )
              .get(email, salt, hash);
            requireValue(
              user,
              "No se pudo crear la cuenta. Intenta iniciar sesión.",
              409,
            );
          } else {
            const hash = await passwordHash(
              body.password,
              user?.salt || secret(),
            );
            requireValue(
              user && same(hash, user.hash),
              "Credenciales incorrectas.",
              401,
            );
          }
          const token = secret();
          db.prepare("DELETE FROM sessions WHERE expires<=?").run(Date.now());
          db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
            digest(token),
            user.id,
            Date.now() + 28800000,
          );
          return json(200, {
            token,
            providers: Object.keys(adapters),
            chats: list(user.id),
          });
        } finally {
          passwordJobs--;
        }
      }
      const hash = digest(
        req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1] || "",
      );
      const user = db
        .prepare("SELECT user FROM sessions WHERE hash=? AND expires>?")
        .get(hash, Date.now())?.user;
      requireValue(user, "Inicia sesión.", 401);
      if (req.method === "GET" && route === "chats")
        return json(200, {
          providers: Object.keys(adapters),
          chats: list(user),
        });
      const match = route.match(/^chats\/([a-f0-9-]{36})$/);
      if (req.method === "GET" && match) {
        const chat = db
          .prepare("SELECT id,title,messages FROM chats WHERE id=? AND user=?")
          .get(match[1], user);
        requireValue(chat, "Conversación inexistente.", 404);
        return json(200, { ...chat, messages: JSON.parse(chat.messages) });
      }
      if (req.method === "POST" && route === "logout") {
        db.prepare("DELETE FROM sessions WHERE hash=?").run(hash);
        return json(200, { ok: true });
      }
      requireValue(
        req.method === "POST" && route === "messages",
        "Ruta desconocida.",
        404,
      );
      requireValue(
        !inFlight.has(user) && inFlight.size < 4,
        "Hay una consulta en curso. Reintenta en unos segundos.",
        429,
      );
      inFlight.add(user);
      try {
        const body = await readJson(req, 5700000);
        const question =
          typeof body.question === "string" ? body.question.trim() : "";
        requireValue(
          question.length > 0 && question.length <= 4000,
          "Escribe una consulta de hasta 4.000 caracteres.",
        );
        requireValue(
          Object.hasOwn(adapters, body.provider),
          "El proveedor no está configurado.",
          422,
        );
        const chat = body.id
          ? db
              .prepare("SELECT * FROM chats WHERE id=? AND user=?")
              .get(body.id, user)
          : null;
        requireValue(!body.id || chat, "Conversación inexistente.", 404);
        const messages = chat ? JSON.parse(chat.messages) : [];
        requireValue(
          messages.length < 100,
          "Inicia otra conversación para continuar.",
          409,
        );
        if (!chat)
          requireValue(
            list(user).length < 100,
            "Llegaste al límite de conversaciones.",
            409,
          );
        let file, summary;
        try {
          file = await attachment(body.file);
          if (body.ledgerToken) summary = await ledger(body.ledgerToken);
        } catch (error) {
          requireValue(false, error.message, 422);
        }
        const context = [
          file.document &&
            "Texto del PDF como material de referencia:\n" + file.document,
          summary &&
            "Totales mensuales USD en centavos. Describe las cifras y sus límites:\n" +
              JSON.stringify(summary),
        ].filter(Boolean);
        const input = [
          ...messages.slice(-10),
          { role: "user", content: [question, ...context].join("\n\n") },
        ];
        let answer;
        try {
          answer = await adapters[body.provider](input, file.image);
        } catch {
          requireValue(
            false,
            "El proveedor no pudo completar la consulta. Revisa su clave, modelo y conexión.",
            502,
          );
        }
        requireValue(
          typeof answer === "string" && answer.trim(),
          "El modelo no devolvió texto.",
          502,
        );
        messages.push(
          { role: "user", content: question },
          { role: "assistant", content: answer.slice(0, 16000) },
        );
        const id = chat?.id || randomUUID();
        const title = chat?.title || question.slice(0, 72);
        db.prepare(
          "INSERT INTO chats VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET messages=excluded.messages,updated=excluded.updated",
        ).run(id, user, title, Date.now(), JSON.stringify(messages));
        return json(201, { id, title, messages, chats: list(user) });
      } finally {
        inFlight.delete(user);
      }
    } catch (error) {
      if (res.destroyed || res.headersSent) return;
      const status = error.status || 500;
      if (status >= 500)
        console.error(
          JSON.stringify({ event: "request_error", requestId, status }),
        );
      return json(status, {
        error: error.status ? error.message : "Error interno.",
        code: status === 401 ? "SESSION" : "REQUEST_ERROR",
        requestId,
      });
    }
  });
  return server;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const port = Number(process.env.JON_AI_PORT || 3050);
  createApp({
    db: database(process.env.JON_AI_DATABASE || "jon-ai.sqlite"),
  }).listen(port, "127.0.0.1", () =>
    console.log("Jon AI disponible en http://127.0.0.1:" + port),
  );
}
