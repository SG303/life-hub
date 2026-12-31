/**
 * Public interface of the integrations module: read-only connections to other
 * self-hosted apps («Verbundene Apps»): Scio and Batzen.
 */
import type { Db } from '../../core/db.js';
import { HttpError, input, Router } from '../../core/http.js';
import { say } from '../../core/messages.js';
import { safeFetch, type Fetcher } from '../feeds/index.js';
import { BatzenService } from './batzen.js';
import type { AppSettings, AppSettingsPatch } from './connection.js';
import { ScioService } from './scio.js';

export type { BatzenData, BatzenSummary } from './batzen.js';
export { BatzenService } from './batzen.js';
export type { ScioData, ScioDeck, ScioSummary } from './scio.js';
export { ScioService } from './scio.js';

export interface IntegrationsModule {
  scio: ScioService;
  batzen: BatzenService;
  routes: Router;
}

/** Address and key of one app, only for the signed-in user. */
function settingsRoutes(app: {
  getSettings(): AppSettings;
  setSettings(patch: AppSettingsPatch): AppSettings;
  check(url: unknown, key?: string): Promise<unknown>;
}): Router {
  return new Router()
    .get('/settings', () => app.getSettings())
    .patch('/settings', ({ body }) => {
      const data = input.object(body);
      if (data.url !== undefined && data.url !== null && typeof data.url !== 'string') {
        throw new HttpError(400, 'invalid_field', say('field_invalid', { field: 'url' }));
      }
      return app.setSettings({
        enabled: input.boolean(data.enabled, 'enabled'),
        url: data.url as string | null | undefined,
        key: data.key === null ? null : input.string(data.key, 'apiKey', 1000),
      });
    })
    .post('/check', ({ body }) => {
      const data = input.object(body);
      return app.check(data.url, input.string(data.key, 'apiKey', 1000));
    });
}

export function createIntegrationsModule(db: Db, fetcher: Fetcher = safeFetch, timeZone = 'Europe/Zurich'): IntegrationsModule {
  const scio = new ScioService(db, fetcher);
  const batzen = new BatzenService(db, fetcher, timeZone);
  const routes = new Router()
    .get('/scio', () => scio.summary(), 'read')
    .mount('/scio', settingsRoutes(scio))
    // Finance data: no level on purpose, so no API key of Life Hub reaches it, nor the widget or the agent.
    .get('/batzen', () => batzen.summary())
    .mount('/batzen', settingsRoutes(batzen));
  return { scio, batzen, routes };
}
