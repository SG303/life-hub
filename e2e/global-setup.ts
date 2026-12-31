import fs from 'node:fs';
import { saveSignedIn, SIGNED_IN } from './support.ts';
import { startHarness, type AppMode } from '../test/harness/harness.ts';

export default async function globalSetup(): Promise<() => Promise<void>> {
  const mode = (process.env.E2E_APP ?? 'node') as AppMode;
  const harness = await startHarness(mode, process.env.IMAGE ?? 'life-hub:test');
  await saveSignedIn();
  return async () => {
    await harness.stop();
    fs.rmSync(SIGNED_IN, { force: true });
  };
}
