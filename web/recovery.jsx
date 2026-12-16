import React from "react";

export async function cloudPassword(email, password) {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    bytes.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const hash = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations: 600000,
      salt: bytes.encode("jon-ai-v1:" + email.trim().toLowerCase()),
    },
    key,
    256,
  );
  return Array.from(new Uint8Array(hash), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}

export async function extractPdf(file) {
  try {
    const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }] =
      await Promise.all([
        import("pdfjs-dist"),
        import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
      ]);
    GlobalWorkerOptions.workerSrc = workerUrl;
    const task = getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      isEvalSupported: false,
    });
    try {
      const pdf = await task.promise;
      let text = "";
      for (
        let i = 1;
        i <= Math.min(pdf.numPages, 15) && text.length < 20000;
        i++
      ) {
        const page = await pdf.getPage(i);
        const contents = await page.getTextContent();
        text += contents.items.map((item) => item.str || "").join(" ") + "\n";
      }
      if (!text.trim()) throw Error("empty");
      return { mime: "application/pdf", text: text.trim().slice(0, 20000) };
    } finally {
      await task.destroy();
    }
  } catch {
    throw Error(
      "No se pudo extraer texto. Verifica que el PDF abra, tenga texto seleccionable y permita la lectura.",
    );
  }
}

export class Recovery extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="login">
        <h1>Nimbo AI se interrumpió</h1>
        <p role="alert">Vuelve a abrir la aplicación para continuar.</p>
        <button onClick={() => location.reload()}>Recargar</button>
      </main>
    );
  }
}
