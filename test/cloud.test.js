import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../cloud/worker.js";

test("HTTPS API handles native clients, private sessions and reported errors", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(
    readFileSync(new URL("../cloud/schema.sql", import.meta.url), "utf8"),
  );
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => sqlite.prepare(sql).get(...args),
            all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
            run: async () => ({ meta: sqlite.prepare(sql).run(...args) }),
          };
        },
      };
    },
    async batch(commands) {
      return Promise.all(commands.map((cmd) => cmd.run()));
    },
  };
  const env = {
    DB,
    JON_AI_PEPPER: "e".repeat(64),
    JON_AI_INVITE: "invitation-test-2026",
    OLLAMA_BRIDGE_KEY: "b".repeat(64),
    LIMIT: { limit: async () => ({ success: true }) },
  };
  const background = [];
  t.after(async () => {
    await Promise.all(background);
    sqlite.close();
  });
  async function call(
    path,
    status,
    body,
    token,
    origin = "capacitor://localhost",
  ) {
    const req = new Request("https://example.test/api/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: body && JSON.stringify(body),
    });
    const response = await worker.fetch(req, env, {
      waitUntil(p) {
        background.push(p);
      },
    });
    const data = await response.json();
    assert.equal(response.status, status);
    if (status >= 400) {
      assert.match(data.requestId, /^[a-f0-9-]{36}$/);
      assert.equal(data.requestId, response.headers.get("X-Request-ID"));
      assert.ok(data.code);
    }
    return data;
  }
  await call("health", 403, null, null, "https://unrelated.example");
  const pwd = "a".repeat(64),
    credentials = { email: "cloud@example.invalid", password: pwd };
  await call("register", 403, credentials);
  const session = await call("register", 200, {
    ...credentials,
    invite: env.JON_AI_INVITE,
  });
  assert.equal(
    (
      await call(
        "messages",
        503,
        { question: "prueba", provider: "gemini" },
        session.token,
      )
    ).code,
    "PROVIDER_OFFLINE",
  );
  assert.equal(
    (
      await call(
        "chats/11111111-1111-1111-1111-111111111111",
        404,
        null,
        session.token,
      )
    ).code,
    "CHAT_NOT_FOUND",
  );
  assert.deepEqual((await call("chats", 200, null, session.token)).chats, []);
  const { id } = sqlite.prepare("SELECT id FROM users WHERE email=?").get(credentials.email);
  sqlite.exec("INSERT INTO users VALUES ('other','other@example.invalid','s','h')");
  const add = sqlite.prepare("INSERT INTO chats VALUES (?,?,?,?,'[]',0)");
  add.run("other", "other", "Privado", 999);
  for (let i = 0; i < 105; i++) add.run(String(i), id, 'Título "A"', i);
  const history = await call("chats", 200, null, session.token);
  assert.equal(history.chats.length, 100);
  assert.deepEqual(history.chats[0], { id: "104", title: 'Título "A"', updated: 104 });
  assert.equal(history.chats.at(-1).id, "5");
  assert.ok(!history.providers.includes("ollama"));
  await call("bridge", 403, {}, pwd);
  await call("bridge", 200, {}, env.OLLAMA_BRIDGE_KEY);
  assert.equal((await call("health", 200)).ollama, true);
  assert.ok((await call("chats", 200, null, session.token)).providers.includes("ollama"));
  const limits = [];
  env.LIMIT.limit = async ({ key }) => {
    limits.push(key);
    return { success: !key.startsWith("auth-account:") };
  };
  await call("login", 429, credentials);
  assert.match(limits[0], /^auth:/);
  assert.match(limits[1], /^auth-account:[a-f0-9]{64}$/);
  await call("logout", 200, {}, session.token);
  await call("chats", 401, null, session.token);
});
