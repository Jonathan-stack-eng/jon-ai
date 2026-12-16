import React, { useState, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import "./style.css";
import { cloudPassword, extractPdf, Recovery } from "./recovery.jsx";

const native = Capacitor.isNativePlatform();
const names = { openai: "OpenAI", gemini: "Gemini", ollama: "Ollama" };
const ideas = [
  "¿Qué puedo hacer con Nimbo AI?",
  "Resume los puntos clave de mi PDF",
  "Compara ingresos y gastos del último trimestre",
];
const Messages = React.memo(function Messages({ messages, connected }) {
  const assistant = connected ? "Nimbo AI" : "Nimbo AI · Demostración";
  return messages.map((message, index) => (
    <article className={message.role} key={index}>
      <b>{message.role === "user" ? "Tú" : assistant}</b>
      <p>{message.content}</p>
    </article>
  ));
});

const blank = () => ({ id: null, messages: [] });
function localAnswer(question) {
  if (/pdf|documento/i.test(question))
    return "Conecta un proveedor e inicia sesión para adjuntar un PDF. Nimbo AI extrae el texto de las primeras 15 páginas y lo usa como referencia.";
  if (/gasto|contab|ingreso/i.test(question))
    return "En una sesión, abre Contabilidad y autoriza la lectura con un token de Jon Contabilidad. El asistente recibe totales mensuales en USD. Aquí estás viendo una respuesta de demostración.";
  return "Estás en la demostración de Nimbo AI. Puedes explorar la interfaz y abrir una conversación nueva. Inicia sesión con una API configurada para consultar OpenAI, Gemini u Ollama.";
}
function fileData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error("No se pudo leer el archivo."));
    reader.onload = () =>
      resolve({ mime: file.type, data: reader.result.split(",")[1] });
    reader.readAsDataURL(file);
  });
}
function App() {
  const [connection, setConnection] = useState(null),
    [chat, setChat] = useState(blank);
  const [server, setServer] = useState(
    () =>
      localStorage.getItem("jon-ai.origin") ||
      import.meta.env.VITE_API_ORIGIN ||
      "",
  );
  const [provider, setProvider] = useState(""),
    [question, setQuestion] = useState(""),
    [file, setFile] = useState(null);
  const [showLedger, setShowLedger] = useState(false),
    [ledgerToken, setLedgerToken] = useState("");
  const [account, setAccount] = useState(false),
    [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const upload = useRef(),
    bottom = useRef();
  useEffect(
    () => bottom.current?.scrollIntoView({ block: "nearest" }),
    [chat.messages],
  );
  async function api(
    route,
    { body, token = connection?.token, base = connection?.base || "" } = {},
  ) {
    const response = await fetch(base + "/api/v1/" + route, {
      redirect: "error",
      signal: AbortSignal.timeout(60000),
      method: body ? "POST" : "GET",
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) {
      const detail =
        result?.error || "El servidor devolvió una respuesta inesperada.";
      const error = Error(
        result?.requestId ? detail + " Referencia " + result.requestId : detail,
      );
      error.code = result?.code;
      throw error;
    }
    return result;
  }
  const [networkError, setNetworkError] = useState(false);
  useEffect(() => {
    if (!connection?.cloud) return;
    let stopped = false;
    let timer;
    async function refresh() {
      try {
        const health = await api("health", { token: null, base: connection.base });
        if (stopped) return;
        const providers = Object.keys(names).filter(key => health[key] === true);
        setConnection(current => current?.token === connection.token
          ? { ...current, providers } : current);
        setProvider(current => providers.includes(current) ? current : providers[0] || "");
        setNetworkError(false);
      } catch {
        if (!stopped) setNetworkError(true);
      } finally {
        if (!stopped) timer = setTimeout(refresh, 20000);
      }
    }
    timer = setTimeout(refresh, 20000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [connection?.token, connection?.base]);
  async function action(work) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (e.code === "SESSION") {
        setConnection(null);
        setChat(blank());
        setAccount(true);
      }
      setError(
        e instanceof TypeError || e.name === "TimeoutError"
          ? "No se pudo conectar con la API."
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  function reset() {
    setChat(blank());
    setQuestion("");
    setFile(null);
    setLedgerToken("");
    setShowLedger(false);
    setError("");
  }
  function authenticate(e) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    action(async () => {
      let base = "";
      if (native) {
        const url = new URL(server.trim());
        if (
          url.protocol !== "https:" ||
          url.username ||
          url.password ||
          url.pathname !== "/" ||
          url.search ||
          url.hash
        )
          throw Error("Escribe el origen HTTPS de tu servidor.");
        base = url.origin;
      }
      const health = await api("health", { base });
      if (native && health.service !== "jon-ai")
        throw Error("El servidor indicado no es Nimbo AI.");
      if (health.auth === "cloud-v1")
        body.password = await cloudPassword(body.email, body.password);
      const result = await api(register ? "register" : "login", { body, base });
      result.cloud = health.auth === "cloud-v1";
      if (native) localStorage.setItem("jon-ai.origin", base);
      reset();
      setNetworkError(false);
      setConnection({ ...result, base });
      setProvider(result.providers[0] || "");
      setAccount(false);
    });
  }
  function send(e) {
    e.preventDefault();
    const input = question.trim();
    if (!input || (connection && !provider)) return;
    if (connection && provider === "ollama" && file?.type.startsWith("image/")) {
      setError("Ollama admite texto y PDF. Quita la imagen para continuar.");
      return;
    }
    action(async () => {
      if (connection) {
        const result = await api("messages", {
          body: {
            id: chat.id,
            question: input,
            provider,
            file: file
              ? connection.cloud && file.type === "application/pdf"
                ? await extractPdf(file)
                : await fileData(file)
              : undefined,
            ledgerToken: showLedger ? ledgerToken.trim() : undefined,
          },
        });
        setChat(result);
        setConnection({ ...connection, chats: result.chats });
        setFile(null);
        setLedgerToken("");
        setShowLedger(false);
      } else {
        setChat({
          ...chat,
          messages: [
            ...chat.messages,
            { role: "user", content: input },
            { role: "assistant", content: localAnswer(input) },
          ],
        });
      }
      setQuestion("");
    });
  }
  return (
    <div className="app">
      <aside>
        <div className="brand">
          <span>J</span> Nimbo AI
        </div>
        <button className="new" disabled={busy} onClick={reset}>
          ＋ Nueva conversación
        </button>
        {connection?.chats.length > 0 && (
          <div className="history">
            <small>HISTORIAL</small>
            {connection.chats.map((item) => (
              <button
                key={item.id}
                aria-current={chat.id === item.id ? "page" : undefined}
                disabled={busy}
                onClick={() =>
                  action(async () => {
                    const saved = await api("chats/" + item.id);
                    reset();
                    setChat(saved);
                    setAccount(false);
                  })
                }
              >
                {item.title}
              </button>
            ))}
          </div>
        )}
        <footer>Jonathan Cabrera</footer>
      </aside>
      <main>
        <header>
          <strong>{account ? "Tu cuenta" : "Espacio de trabajo"}</strong>
          <div>
            {connection ? (
              <button
                disabled={busy}
                onClick={() =>
                  action(async () => {
                    await api("logout", { body: {} });
                    setConnection(null);
                    reset();
                  })
                }
              >
                Salir
              </button>
            ) : (
              <button
                disabled={busy}
                onClick={() => {
                  setAccount(!account);
                  setError("");
                }}
              >
                {account ? "Volver al chat" : "Iniciar sesión"}
              </button>
            )}
          </div>
        </header>
        {account && !connection ? (
          <form className="login" onSubmit={authenticate}>
            <h1>{register ? "Crear cuenta" : "Iniciar sesión"}</h1>
            {native && (
              <label>
                Servidor HTTPS
                <input
                  required
                  type="url"
                  value={server}
                  onChange={(e) => setServer(e.target.value)}
                  placeholder="https://tu-servidor.example"
                />
              </label>
            )}
            <label>
              Correo
              <input required name="email" type="email" autoComplete="email" />
            </label>
            <label>
              Contraseña
              <input
                required
                name="password"
                type="password"
                minLength={12}
                maxLength={128}
                autoComplete={register ? "new-password" : "current-password"}
              />
            </label>
            {register && (
              <label>
                Invitación
                <input
                  required
                  name="invite"
                  type="password"
                  autoComplete="off"
                />
              </label>
            )}
            <button className="primary" disabled={busy}>
              {busy ? "Conectando…" : register ? "Registrarme" : "Entrar"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setRegister(!register)}
            >
              {register ? "Ya tengo cuenta" : "Crear cuenta con invitación"}
            </button>
          </form>
        ) : (
          <>
            <section className="thread" aria-label="Conversación">
              {chat.messages.length === 0 && (
                <div className="welcome">
                  <small>
                    {connection ? "TU ASISTENTE" : "MODO DEMOSTRACIÓN"}
                  </small>
                  <h1>¿En qué estás trabajando?</h1>
                  <p>
                    Haz una consulta, revisa un documento o explora tus cifras.
                  </p>
                  <div className="ideas">
                    {ideas.map((idea) => (
                      <button
                        key={idea}
                        type="button"
                        onClick={() => setQuestion(idea)}
                      >
                        {idea} <span>↗</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <Messages messages={chat.messages} connected={Boolean(connection)} />
              <div ref={bottom} />
            </section>
            <form className="compose" onSubmit={send}>
              {connection?.cloud && networkError && (
                <p role="status">Sin conexión con la API. Reintentando…</p>
              )}
              {connection && !provider && !networkError && (
                <p>
                  {connection.cloud
                    ? "Ollama sin conexión. Comprueba que tu PC esté encendida y con la sesión iniciada. Reconectando…"
                    : "Configura un proveedor en el servidor para enviar mensajes."}
                </p>
              )}
              {showLedger && (
                <label>
                  Token de Jon Contabilidad para esta consulta
                  <input
                    type="password"
                    value={ledgerToken}
                    onChange={(e) => setLedgerToken(e.target.value)}
                    autoComplete="off"
                    required
                    minLength={64}
                    maxLength={64}
                  />
                  <small>
                    El modelo recibirá hasta doce meses de ingresos y gastos
                    agregados.
                  </small>
                </label>
              )}
              <textarea
                aria-label="Mensaje"
                placeholder="Escribe una pregunta…"
                required
                maxLength={4000}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <div className="actions">
                {connection && (
                  <>
                    <select
                      aria-label="Modelo"
                      value={provider}
                      onChange={(e) => setProvider(e.target.value)}
                    >
                      {connection.providers.map((p) => (
                        <option value={p} key={p}>
                          {p === "ollama" ? "Ollama · en línea" : names[p]}
                        </option>
                      ))}
                    </select>
                    <input
                      type="file"
                      hidden
                      ref={upload}
                      accept="application/pdf,image/png,image/jpeg,image/webp"
                      onChange={(e) => {
                        const selected = e.target.files[0];
                        e.target.value = "";
                        if (selected?.size > 4194304) {
                          setError("Tamaño máximo de 4 MB.");
                          return;
                        }
                        setFile(selected || null);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => upload.current.click()}
                    >
                      Adjuntar
                    </button>
                    <button
                      type="button"
                      aria-pressed={showLedger}
                      onClick={() => {
                        setShowLedger(!showLedger);
                        setLedgerToken("");
                      }}
                    >
                      Contabilidad
                    </button>
                  </>
                )}
                <button
                  className="primary send"
                  disabled={busy || (connection && !provider)}
                >
                  {busy ? "Consultando…" : "Enviar ↑"}
                </button>
              </div>
              {file && (
                <button type="button" onClick={() => setFile(null)}>
                  Quitar {file.name}
                </button>
              )}
            </form>
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")).render(
  <Recovery>
    <App />
  </Recovery>,
);
