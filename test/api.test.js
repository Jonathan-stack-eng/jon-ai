import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/index.js";
import { database } from "../server/database.js";
import { accountingSummary } from "../server/accounting.js";
import { providers } from "../server/providers.js";

test("Registro, historial privado y contexto contable temporal", async (t) => {
  const db = database(":memory:");
  let used;
  const app = createApp({
    db,
    env: { JON_AI_INVITE: "testing-invitation" },
    adapters: {
      openai: async (messages) => {
        used = messages;
        return "Resultado";
      },
    },
    ledger: async () => [
      { month: "2026-12", incomeCents: 123, expenseCents: 5 },
    ],
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    app.close();
    db.close();
  });
  const base = "http://127.0.0.1:" + app.address().port;
  async function call(path, status, body, token = "", origin = base) {
    const r = await fetch(base + "/api/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + token,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(r.status, status);
    return r.json();
  }
  await call("health", 403, null, "", "https://foreign.example");
  await call("register", 403, {
    email: "a@example.org",
    password: "password-testing",
  });
  const register = (email) =>
    call("register", 200, {
      email,
      password: "password-testing",
      invite: "testing-invitation",
    });
  const a = await register("a@example.org");
  const b = await register("b@example.org");
  const chat = await call(
    "messages",
    201,
    {
      provider: "openai",
      question: "Mis ingresos",
      ledgerToken: "transitorio",
    },
    a.token,
  );
  assert.match(used.at(-1).content, /incomeCents/);
  assert.equal(chat.messages[0].content, "Mis ingresos");
  await call("chats/" + chat.id, 404, null, b.token);
  await call(
    "messages",
    404,
    { id: chat.id, provider: "openai", question: "Editar" },
    b.token,
  );
  await call("logout", 200, {}, a.token);
  await call("chats", 401, null, a.token);
});
test("Jon Contabilidad devuelve totales y no exporta contactos", async () => {
  const rows = {
    accounts: [
      { code: "1", kind: "Activo" },
      { code: "4", kind: "Ingreso" },
    ],
    entries: [
      {
        date: "2026-12-01",
        debit: "1",
        credit: "4",
        cents: 400,
        note: "dato privado",
      },
      { date: "2026-12-02", debit: "4", credit: "1", cents: 100 },
    ],
    contacts: [{ name: "No compartir" }],
  };
  const summary = await accountingSummary("a".repeat(64), async () =>
    Response.json(rows),
  );
  assert.deepEqual(summary, [
    { month: "2026-12", incomeCents: 300, expenseCents: 0 },
  ]);
});
test("Los adaptadores envían la imagen según el formato de cada API", async () => {
  const seen = [];
  const models = providers(
    { OPENAI_API_KEY: "mock", GEMINI_API_KEY: "mock", OLLAMA_MODEL: "mock" },
    async (url, options) => {
      seen.push(options);
      return Response.json(
        url.includes("openai")
          ? { output: [{ content: [{ type: "output_text", text: "A" }] }] }
          : url.includes("google")
            ? { candidates: [{ content: { parts: [{ text: "B" }] } }] }
            : { message: { content: "C" } },
      );
    },
  );
  const input = [{ role: "user", content: "describe" }],
    image = {
      mime: "image/png",
      base64: "test",
      url: "data:image/png;base64,test",
    };
  assert.deepEqual(
    await Promise.all(Object.values(models).map((call) => call(input, image))),
    ["A", "B", "C"],
  );
  assert.equal(
    JSON.parse(seen[0].body).input[0].content[1].image_url,
    image.url,
  );
  assert.equal(
    JSON.parse(seen[1].body).contents[0].parts[1].inline_data.data,
    "test",
  );
  assert.deepEqual(JSON.parse(seen[2].body).messages[0].images, ["test"]);
});
