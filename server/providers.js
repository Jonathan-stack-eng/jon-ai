export function providers(env, request = fetch) {
  const adapters = {};
  async function post(url, headers, body) {
    const response = await request(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(45000),
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok)
      throw new Error("El proveedor respondió con HTTP " + response.status);
    return response.json();
  }
  if (env.OPENAI_API_KEY)
    adapters.openai = async (messages, image) => {
      const input = messages.map(({ role, content }, i) => ({
        role,
        content:
          image && i === messages.length - 1
            ? [
                { type: "input_text", text: content },
                { type: "input_image", image_url: image.url, detail: "auto" },
              ]
            : content,
      }));
      const result = await post(
        "https://api.openai.com/v1/responses",
        { Authorization: "Bearer " + env.OPENAI_API_KEY },
        {
          model: env.OPENAI_MODEL || "gpt-4.1-mini",
          input,
          store: false,
          max_output_tokens: 1500,
        },
      );
      return result.output
        ?.flatMap((item) => item.content || [])
        .filter(
          (part) => part.type === "output_text" || part.type === "refusal",
        )
        .map((part) => part.text || part.refusal)
        .join("\n");
    };
  if (env.GEMINI_API_KEY)
    adapters.gemini = async (messages, image) => {
      const contents = messages.map(({ role, content }, i) => ({
        role: role === "assistant" ? "model" : "user",
        parts: [
          { text: content },
          ...(image && i === messages.length - 1
            ? [{ inline_data: { mime_type: image.mime, data: image.base64 } }]
            : []),
        ],
      }));
      const model = encodeURIComponent(env.GEMINI_MODEL || "gemini-2.5-flash");
      const result = await post(
        "https://generativelanguage.googleapis.com/v1beta/models/" +
          model +
          ":generateContent",
        { "x-goog-api-key": env.GEMINI_API_KEY },
        { contents, generationConfig: { maxOutputTokens: 2048 } },
      );
      return result.candidates?.[0]?.content?.parts
        ?.filter((p) => !p.thought)
        .map((p) => p.text)
        .join("\n");
    };
  if (env.OLLAMA_MODEL) {
    const origin = new URL(env.OLLAMA_ORIGIN || "http://127.0.0.1:11434");
    if (!["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))
      throw new Error("Ollama debe escuchar en la interfaz local.");
    adapters.ollama = async (messages, image) => {
      const input = messages.map((m, i) =>
        image && i === messages.length - 1
          ? { ...m, images: [image.base64] }
          : m,
      );
      const result = await post(
        origin.origin + "/api/chat",
        {},
        {
          model: env.OLLAMA_MODEL,
          messages: input,
          stream: false,
          options: { num_predict: 1500 },
        },
      );
      return result.message?.content;
    };
  }
  return adapters;
}
