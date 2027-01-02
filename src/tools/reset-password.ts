/**
 * Sets a new random password for the account, signs out every device and disconnects the central sign-in:
 *
 *   docker compose exec life-hub node dist/server/tools/reset-password.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { DB_FILE, openDatabase } from '../core/db.js';
import { AuthService } from '../modules/auth/index.js';

async function main(): Promise<number> {
  const { dataDir, backupKeep } = loadConfig();
  if (!fs.existsSync(path.join(dataDir, DB_FILE))) {
    console.error(`Keine Datenbank in ${dataDir} gefunden.`);
    return 2;
  }
  const db = openDatabase(dataDir, { backupKeep });
  try {
    const result = await new AuthService(db, dataDir).resetPassword();
    if (!result) {
      console.error('Es gibt noch kein Konto. Richte es in Life Hub unter «Mehr → Konto» ein.');
      return 1;
    }
    console.log(`Benutzername:   ${result.username}`);
    console.log(`Neues Passwort: ${result.password}`);
    if (result.unlinked) console.log('Der zentrale Login ist getrennt. Verbinde ihn bei Bedarf unter «Mehr → Konto» neu.');
    console.log('Alle Geräte sind abgemeldet. Ändere das Passwort nach dem Anmelden unter «Mehr → Konto».');
    return 0;
  } finally {
    db.close();
  }
}

if (import.meta.main) process.exitCode = await main();
