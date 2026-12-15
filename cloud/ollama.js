const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function bridgeOnline(env) {
  if (!env.OLLAMA_BRIDGE_KEY) return false;
  const row = await env.DB.prepare("SELECT seen FROM bridge WHERE id=?")
    .bind(1)
    .first();
  return Date.now() - (row?.seen ?? 0) < 35000;
}

export async function localModel(env, messages, image) {
  if (!(await bridgeOnline(env))) throw Error("Ollama está desconectado.");
  if (image) throw Error("El puente de prueba solo admite texto.");
  const id = crypto.randomUUID();
  try {
    await env.DB.prepare("INSERT INTO jobs(id,expires,input) VALUES(?,?,?)")
      .bind(id, Date.now() + 45000, JSON.stringify(messages))
      .run();
    for (let i = 0; i < 14; i++) {
      await wait(2500);
      const job = await env.DB.prepare("SELECT answer FROM jobs WHERE id=?")
        .bind(id)
        .first();
      if (job?.answer === null) continue;
      if (!job?.answer) throw Error("Ollama no generó una respuesta.");
      return job.answer;
    }
    throw Error("Ollama no respondió a tiempo.");
  } finally {
    await env.DB.prepare("DELETE FROM jobs WHERE id=?").bind(id).run();
  }
}

export async function bridge(env, body) {
  if (
    body.id &&
    typeof body.answer === "string" &&
    body.answer.length <= 16000
  ) {
    await env.DB.prepare(
      "UPDATE jobs SET answer=? WHERE id=? AND claimed=1 AND expires>?",
    )
      .bind(body.answer, body.id, Date.now())
      .run();
  }
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO bridge VALUES(1,?) ON CONFLICT(id) DO UPDATE SET seen=excluded.seen",
    ).bind(Date.now()),
    env.DB.prepare("DELETE FROM jobs WHERE expires<=?").bind(Date.now()),
  ]);
  const job = await env.DB.prepare(
    "UPDATE jobs SET claimed=1 WHERE id=(SELECT id FROM jobs WHERE expires>? AND claimed=0 ORDER BY expires LIMIT 1) RETURNING id,input",
  )
    .bind(Date.now())
    .first();
  return job ? { id: job.id, messages: JSON.parse(job.input) } : {};
}
