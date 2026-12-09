import type { PDFDocumentProxy } from "pdfjs-dist";

/**
 * Optional local OCR fallback using Tesseract.js for scanned PDF bank statements.
 * Runs 100% locally in the browser and is dynamically imported only when needed.
 */
export async function ocrPDFPages(
  pdf: PDFDocumentProxy,
  onProgress?: (message: string) => void
): Promise<string[]> {
  if (typeof document === "undefined") {
    return [];
  }

  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng");
  const lines: string[] = [];

  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      onProgress?.(`Running OCR on page ${i}/${pdf.numPages}...`);
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;

      await page.render({ canvasContext: ctx, viewport }).promise;
      const result = await worker.recognize(canvas);
      const pageLines = result.data.text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      lines.push(...pageLines);
    }
  } finally {
    await worker.terminate();
  }

  return lines;
}
