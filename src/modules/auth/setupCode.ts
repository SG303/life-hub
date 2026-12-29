import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SETUP_CODE_FILE = 'setup-code';

/** Without characters that are easily confused (0/O, 1/I/L). */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * One-time code that proves access to the server when the account is created. It lives only in
 * memory and in a file in DATA_DIR that its owner alone can read; it is never logged.
 */
export class SetupCode {
  private readonly file: string;
  private code: string | undefined;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, SETUP_CODE_FILE);
  }

  /** Writes a fresh code and returns the path of the file. */
  create(): string {
    this.remove();
    const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    // `wx`: a new file, so the mode applies and nothing existing is written through.
    fs.writeFileSync(this.file, `${code.slice(0, 4)}-${code.slice(4)}\n`, { mode: 0o600, flag: 'wx' });
    this.code = code;
    return this.file;
  }

  /** The current code without separators; undefined once it was removed. */
  get value(): string | undefined {
    return this.code;
  }

  remove(): void {
    this.code = undefined;
    fs.rmSync(this.file, { force: true });
  }
}

/** Case, spaces and hyphens do not matter when typing the code. */
export function normalizeSetupCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}
