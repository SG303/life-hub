import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '../../core/db.js';
import { HttpError } from '../../core/http.js';
import { log } from '../../core/log.js';
import { nowIso } from '../../core/time.js';
import { pdfAsText } from './pdf.js';

export type AttachmentKind = 'image' | 'pdf' | 'text';

/** Fixed limits for files sent to the agent with a chat message. */
export const ATTACHMENT_LIMITS = {
  perMessage: 4,
  imageBytes: 5 * 1024 * 1024,
  pdfBytes: 20 * 1024 * 1024,
  textBytes: 200 * 1024,
  /** All attachments of one message together, and of one agent request. */
  totalBytes: 20 * 1024 * 1024,
  name: 200,
};

/** Uploads that were never sent are removed after this. */
const UNSENT_TTL_MS = 24 * 60 * 60 * 1000;
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'csv', 'json']);

export interface ChatAttachment {
  id: number;
  name: string;
  kind: AttachmentKind;
  mime: string;
  size: number;
  /** Same-origin address of the file. */
  url: string;
}

interface AttachmentRow {
  id: number;
  message_id: number | null;
  name: string;
  kind: AttachmentKind;
  mime: string;
  size: number;
  created_at: string;
}

const MB = 1024 * 1024;

function toAttachment(row: AttachmentRow): ChatAttachment {
  return { id: row.id, name: row.name, kind: row.kind, mime: row.mime, size: row.size, url: `/api/v1/chat/attachments/${row.id}` };
}

/** Detects JPEG, PNG and WebP from their first bytes; anything else is not an accepted picture. */
function sniffImage(bytes: Buffer): string | undefined {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp';
  }
  return undefined;
}

function isUtf8Text(bytes: Buffer): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** File name as shown and sent to the agent: no path, no control characters, bounded. */
export function cleanFileName(raw: string | null | undefined): string {
  const base = (raw ?? '').split(/[\\/]/).at(-1) ?? '';
  // eslint-disable-next-line no-control-regex
  const name = base.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (!name) return 'Datei';
  return name.length <= ATTACHMENT_LIMITS.name ? name : name.slice(0, ATTACHMENT_LIMITS.name);
}

/** Classifies an upload by its content (and, for text, its extension) and enforces the per-type size limit. */
export function classify(bytes: Buffer, name: string): { kind: AttachmentKind; mime: string } {
  if (bytes.length === 0) throw new HttpError(400, 'empty_file', 'Die Datei ist leer.');
  const image = sniffImage(bytes);
  if (image) {
    if (bytes.length > ATTACHMENT_LIMITS.imageBytes) throw new HttpError(413, 'file_too_large', 'Bild zu gross (max. 5 MB).');
    return { kind: 'image', mime: image };
  }
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') {
    if (bytes.length > ATTACHMENT_LIMITS.pdfBytes) throw new HttpError(413, 'file_too_large', 'PDF zu gross (max. 20 MB).');
    return { kind: 'pdf', mime: 'application/pdf' };
  }
  const extension = name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : '';
  if (TEXT_EXTENSIONS.has(extension)) {
    if (bytes.length > ATTACHMENT_LIMITS.textBytes) throw new HttpError(413, 'file_too_large', 'Textdatei zu gross (max. 200 KB).');
    if (!isUtf8Text(bytes)) throw new HttpError(415, 'unsupported_file', 'Die Textdatei ist kein gültiger UTF-8-Text.');
    return { kind: 'text', mime: 'text/plain; charset=utf-8' };
  }
  throw new HttpError(
    415,
    'unsupported_file',
    'Dateityp nicht unterstützt. Erlaubt sind Bilder (JPEG, PNG, WebP), PDF und Textdateien (txt, md, csv, json).',
  );
}

/**
 * Files attached to chat messages. Rows live in `chat_attachments`, bytes in
 * `<dataDir>/chat-files/<id>`. Not part of the database backups.
 */
export class AttachmentStore {
  private readonly db: Db;
  readonly dir: string;
  /** Extracted PDF texts by attachment id: files never change and go along with every later turn. */
  private readonly pdfTexts = new Map<number, string>();

  constructor(db: Db, dataDir: string) {
    this.db = db;
    this.dir = path.join(dataDir, 'chat-files');
  }

  private file(id: number): string {
    return path.join(this.dir, String(id));
  }

  /** Stores an upload that is not attached to a message yet. */
  upload(bytes: Buffer, rawName: string | null, now = new Date()): ChatAttachment {
    const name = cleanFileName(rawName);
    const { kind, mime } = classify(bytes, name);
    fs.mkdirSync(this.dir, { recursive: true });
    const result = this.db
      .prepare('INSERT INTO chat_attachments (name, kind, mime, size, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(name, kind, mime, bytes.length, nowIso(now));
    const id = Number(result.lastInsertRowid);
    try {
      const tmp = `${this.file(id)}.tmp`;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, this.file(id));
    } catch (error) {
      this.db.prepare('DELETE FROM chat_attachments WHERE id = ?').run(id);
      log.error('chat attachment write failed', { error: String(error) });
      throw new HttpError(500, 'attachment_write_failed', 'Die Datei konnte nicht gespeichert werden.');
    }
    return this.get(id)!;
  }

  get(id: number): ChatAttachment | undefined {
    const row = this.db.prepare('SELECT * FROM chat_attachments WHERE id = ?').get(id) as AttachmentRow | undefined;
    return row ? toAttachment(row) : undefined;
  }

  read(id: number): Buffer | undefined {
    try {
      return fs.readFileSync(this.file(id));
    } catch {
      return undefined;
    }
  }

  /** Sent PDFs of a thread whose text was not extracted yet. */
  unreadPdfs(threadId: number): ChatAttachment[] {
    return [...this.forThread(threadId).values()].flat().filter((file) => file.kind === 'pdf' && !this.pdfTexts.has(file.id));
  }

  /** Extracts and keeps the text of PDFs, so that `pdfText` has it. */
  async readPdfs(files: ChatAttachment[]): Promise<void> {
    for (const file of files) {
      const bytes = this.read(file.id);
      if (bytes) this.pdfTexts.set(file.id, await pdfAsText(file.name, bytes));
    }
  }

  /** Text of a PDF for the agent, once `readPdfs` ran; undefined when the file is gone. */
  pdfText(id: number): string | undefined {
    return this.pdfTexts.get(id);
  }

  /** Removes an upload that was not sent yet; sent attachments go only with their chat. */
  discard(id: number): void {
    const row = this.db.prepare('SELECT * FROM chat_attachments WHERE id = ?').get(id) as AttachmentRow | undefined;
    if (!row) throw new HttpError(404, 'attachment_not_found', 'Anhang nicht gefunden.');
    if (row.message_id !== null) throw new HttpError(409, 'attachment_sent', 'Der Anhang wurde bereits gesendet.');
    this.db.prepare('DELETE FROM chat_attachments WHERE id = ?').run(id);
    this.removeFile(id);
  }

  /** Checks that the given uploads exist, are unsent and stay within the per-message limits. */
  requireUnsent(ids: number[]): ChatAttachment[] {
    if (ids.length > ATTACHMENT_LIMITS.perMessage) {
      throw new HttpError(400, 'too_many_attachments', `Höchstens ${ATTACHMENT_LIMITS.perMessage} Anhänge pro Nachricht.`);
    }
    if (new Set(ids).size !== ids.length) throw new HttpError(400, 'invalid_field', 'Ein Anhang ist doppelt.');
    const rows = ids.map((id) => this.db.prepare('SELECT * FROM chat_attachments WHERE id = ?').get(id) as AttachmentRow | undefined);
    if (rows.some((row) => !row || row.message_id !== null)) {
      throw new HttpError(400, 'attachment_not_found', 'Ein Anhang ist nicht mehr vorhanden. Bitte erneut anhängen.');
    }
    const total = rows.reduce((sum, row) => sum + row!.size, 0);
    if (total > ATTACHMENT_LIMITS.totalBytes) {
      throw new HttpError(413, 'attachments_too_large', `Anhänge zusammen zu gross (max. ${ATTACHMENT_LIMITS.totalBytes / MB} MB pro Nachricht).`);
    }
    return rows.map((row) => toAttachment(row!));
  }

  attach(messageId: number, ids: number[]): void {
    const update = this.db.prepare('UPDATE chat_attachments SET message_id = ?, position = ? WHERE id = ? AND message_id IS NULL');
    ids.forEach((id, position) => update.run(messageId, position, id));
  }

  /** Attachments of all messages in a thread, by message id, in the order they were sent. */
  forThread(threadId: number): Map<number, ChatAttachment[]> {
    const rows = this.db
      .prepare(
        `SELECT a.* FROM chat_attachments a JOIN chat_messages m ON m.id = a.message_id
         WHERE m.thread_id = ? ORDER BY a.message_id ASC, a.position ASC`,
      )
      .all(threadId) as unknown as AttachmentRow[];
    const byMessage = new Map<number, ChatAttachment[]>();
    for (const row of rows) {
      const list = byMessage.get(row.message_id!) ?? [];
      list.push(toAttachment(row));
      byMessage.set(row.message_id!, list);
    }
    return byMessage;
  }

  /** Ids of the attachment files of a thread, collected before the thread is deleted. */
  idsOfThread(threadId: number): number[] {
    return (
      this.db
        .prepare('SELECT a.id FROM chat_attachments a JOIN chat_messages m ON m.id = a.message_id WHERE m.thread_id = ?')
        .all(threadId) as unknown as { id: number }[]
    ).map((row) => row.id);
  }

  /** Attachments whose name contains `needle` (case-insensitive), by thread id, newest first. */
  searchNames(needle: string): Map<number, { messageId: number; name: string; kind: AttachmentKind }[]> {
    const rows = this.db
      .prepare(
        `SELECT m.thread_id AS threadId, a.message_id AS messageId, a.name AS name, a.kind AS kind
         FROM chat_attachments a JOIN chat_messages m ON m.id = a.message_id ORDER BY a.id DESC`,
      )
      .all() as unknown as { threadId: number; messageId: number; name: string; kind: AttachmentKind }[];
    const lower = needle.toLowerCase();
    const hits = new Map<number, { messageId: number; name: string; kind: AttachmentKind }[]>();
    for (const row of rows) {
      if (!row.name.toLowerCase().includes(lower)) continue;
      hits.set(row.threadId, [...(hits.get(row.threadId) ?? []), { messageId: row.messageId, name: row.name, kind: row.kind }]);
    }
    return hits;
  }

  removeFiles(ids: number[]): void {
    for (const id of ids) this.removeFile(id);
  }

  private removeFile(id: number): void {
    fs.rmSync(this.file(id), { force: true });
    this.pdfTexts.delete(id);
  }

  /** Deletes uploads never sent within a day, and files without a row (e.g. after a deleted chat or a crash). */
  prune(now = Date.now()): number {
    const cutoff = new Date(now - UNSENT_TTL_MS).toISOString();
    const stale = (
      this.db.prepare('SELECT id FROM chat_attachments WHERE message_id IS NULL AND created_at < ?').all(cutoff) as unknown as { id: number }[]
    ).map((row) => row.id);
    for (const id of stale) this.db.prepare('DELETE FROM chat_attachments WHERE id = ?').run(id);
    const known = new Set(
      (this.db.prepare('SELECT id FROM chat_attachments').all() as unknown as { id: number }[]).map((row) => String(row.id)),
    );
    let removed = 0;
    let names: string[];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return 0;
    }
    for (const name of names) {
      if (known.has(name)) continue;
      fs.rmSync(path.join(this.dir, name), { force: true });
      removed++;
    }
    return removed;
  }
}

export const KIND_LABEL: Record<AttachmentKind, string> = { image: 'Bild', pdf: 'PDF', text: 'Textdatei' };
