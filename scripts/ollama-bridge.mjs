import { existsSync } from "node:fs";
if (existsSync(".env")) process.loadEnvFile();
const { JON_AI_ORIGIN, OLLAMA_BRIDGE_KEY, OLLAMA_MODEL } = process.env;
if (
  !JON_AI_ORIGIN?.startsWith("https://") ||
  !OLLAMA_BRIDGE_KEY ||
  !OLLAMA_MODEL
)
  throw Error(
    "Configura JON_AI_ORIGIN, OLLAMA_BRIDGE_KEY y OLLAMA_MODEL en .env.",
  );
let last = {};
async function checkModel() {
  const response = await fetch("http://127.0.0.1:11434/api/tags", {
    signal: AbortSignal.timeout(3000),
    redirect: "error",
  });
  const tag = OLLAMA_MODEL.includes(":") ? OLLAMA_MODEL : OLLAMA_MODEL + ":latest";
  if (!response.ok || !(await response.json()).models.some(m => m.name === tag))
    throw Error("Modelo local no disponible");
}
console.log(
  "Puente de Ollama activo. Mantén esta ventana abierta durante las pruebas.",
);
for (;;) {
  try {
    if (!last.id) await checkModel();
    const response = await fetch(JON_AI_ORIGIN + "/api/v1/bridge", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: "Bearer " + OLLAMA_BRIDGE_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(last),
    });
    if (!response.ok) throw Error("HTTP " + response.status);
    const job = await response.json();
    last = {};
    if (job.id) {
      last = { id: job.id, answer: "" };
      const result = await fetch("http://127.0.0.1:11434/api/chat", {
        method: "POST",
        signal: AbortSignal.timeout(29000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: OLLAMA_MODEL,
          messages: job.messages,
          stream: false,
          keep_alive: "10m",
          options: { num_gpu: 0, num_ctx: 512, num_predict: 96 },
        }),
      });
      if (!result.ok) throw Error("Ollama HTTP " + result.status);
      last.answer = ((await result.json()).message?.content || "").slice(
        0,
        16000,
      );
    }
  } catch (error) {
    console.error("Puente Ollama:", error.message);
  }
  await new Promise((resolve) => setTimeout(resolve, last.id ? 250 : 3500));
}
