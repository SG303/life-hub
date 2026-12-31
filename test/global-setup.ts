import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Gives a whole test run its own temp directory and removes it afterwards, so no
 * test has to clean up. Workers start later and inherit TMPDIR; the teardown
 * runs after they have exited (with all their databases), also when tests fail.
 */
export default function globalSetup(): () => void {
  const previous = process.env.TMPDIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'life-hub-run-'));
  process.env.TMPDIR = dir;
  return () => {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  };
}
