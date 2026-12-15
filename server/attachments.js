export async function attachment(file, extractPdf = pdfText) {
  if (!file) return {};
  const { mime, data } = file;
  if (
    !["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(
      mime,
    ) ||
    typeof data !== "string" ||
    data.length > 5600000 ||
    !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)
  ) {
    throw new Error("Selecciona un PDF, PNG, JPEG o WebP de hasta 4 MB.");
  }
  const buffer = Buffer.from(data, "base64");
  if (buffer.length > 4 * 1024 * 1024)
    throw new Error("El archivo supera 4 MB.");
  if (mime === "application/pdf") {
    if (buffer.subarray(0, 5).toString() !== "%PDF-")
      throw new Error("PDF inválido.");
    return { document: await extractPdf(buffer) };
  }
  const valid =
    mime === "image/png"
      ? buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
      : mime === "image/jpeg"
        ? buffer.subarray(0, 3).toString("hex") === "ffd8ff"
        : buffer.subarray(0, 4).toString() === "RIFF" &&
          buffer.subarray(8, 12).toString() === "WEBP";
  if (!valid) throw new Error("La imagen no coincide con el formato indicado.");
  return {
    image: { mime, base64: data, url: "data:" + mime + ";base64," + data },
  };
}

async function pdfText(data) {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(data) });
  try {
    const { text } = await parser.getText({ first: 15 });
    if (!text.trim()) throw new Error("El PDF no tiene texto seleccionable.");
    return text.trim().slice(0, 20000);
  } finally {
    await parser.destroy();
  }
}
