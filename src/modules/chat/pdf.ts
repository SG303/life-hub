import { extractText, getDocumentProxy } from 'unpdf';
import { log } from '../../core/log.js';

/** Bounds for the text of one PDF; agents such as Hermes cut longer text parts themselves, without saying so. */
export const PDF_TEXT_LIMITS = {
  chars: 60_000,
  pages: 300,
  /** All PDFs of one agent request together, newest first. */
  requestChars: 250_000,
};

/**
 * Text of a PDF as sent to the agent. PDFs go as text because many agents (Hermes among them)
 * reject the `file` content part. When there is nothing to read, a note tells the agent why,
 * so it does not answer as if it had seen the document. Never throws.
 */
export async function pdfAsText(name: string, bytes: Uint8Array): Promise<string> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  try {
    // A copy: PDF.js takes over the buffer it is given.
    pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    const pages: string[] = [];
    let chars = 0;
    let read = 0;
    while (read < pdf.numPages && read < PDF_TEXT_LIMITS.pages && chars < PDF_TEXT_LIMITS.chars) {
      read++;
      const { text } = await extractText(pdf, { pages: [read] });
      const page = (text[0] ?? '').trim();
      if (!page) continue;
      pages.push(`[Seite ${read}]\n${page}`);
      chars += page.length;
    }
    if (pages.length === 0) {
      return `[PDF: ${name}]\n[Kein lesbarer Text: Das PDF enthält vermutlich nur Bilder oder ist gescannt. Der Inhalt liegt dir nicht vor.]`;
    }
    const text = pages.join('\n\n');
    const partial = read < pdf.numPages || text.length > PDF_TEXT_LIMITS.chars;
    const note = partial ? `\n[Gekürzt: Das PDF hat ${pdf.numPages} Seiten, hier steht nur der Anfang bis höchstens Seite ${read}.]` : '';
    return `[PDF: ${name}]\n${text.slice(0, PDF_TEXT_LIMITS.chars)}${note}`;
  } catch (error) {
    log.warn('pdf text extraction failed', { reason: (error as Error).name });
    return `[PDF: ${name}]\n[Das PDF konnte nicht gelesen werden, es ist beschädigt oder mit einem Passwort geschützt. Der Inhalt liegt dir nicht vor.]`;
  } finally {
    await pdf?.loadingTask.destroy().catch(() => {});
  }
}
