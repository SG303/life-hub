<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import Sheet from '../components/Sheet.svelte';
  import SourceForm from '../components/SourceForm.svelte';
  import { api, type BookmarkExpiryDays, type FeedSource, type FeedType, type ScioSettings } from '../lib/api';
  import { ago, TYPE_LABEL, TYPE_SINGULAR } from '../lib/format';
  import { isPackageName, LINK_APP_LABEL, LINK_APPS, type LinkAppId } from '../lib/linkApps';
  import { linkApps, setLinkApp } from '../lib/linkApps.svelte';
  import { THEME_OPTIONS } from '../lib/theme';
  import { setTheme, theme } from '../lib/theme.svelte';

  const TYPES: FeedType[] = ['news', 'video', 'podcast'];
  const EXPIRY_OPTIONS: { value: BookmarkExpiryDays; label: string }[] = [
    { value: 7, label: '7 Tage' },
    { value: 14, label: '14 Tage' },
    { value: 30, label: '30 Tage' },
    { value: null, label: 'Aus' },
  ];

  let sources = $state<FeedSource[]>([]);
  let loaded = $state(false);
  let adding = $state(false);
  let version = $state('');
  let agent = $state<{ configured: boolean; model: string | null; reachable: boolean | null } | undefined>();
  let bookmarkExpiryDays = $state<BookmarkExpiryDays>(14);
  let savingExpiry = $state(false);
  let expiryMessage = $state('');
  let expiryError = $state('');
  let message = $state('');
  let error = $state('');
  let editingId = $state<number | null>(null);
  let edit = $state({ url: '', type: 'news' as FeedType, title: '' });
  let editError = $state('');
  let confirmDelete = $state<number | null>(null);
  let linkSelection = $state<Record<FeedType, LinkAppId>>({
    news: linkApps.news.app,
    video: linkApps.video.app,
    podcast: linkApps.podcast.app,
  });
  let customPackage = $state<Record<FeedType, string>>({
    news: linkApps.news.package ?? '',
    video: linkApps.video.package ?? '',
    podcast: linkApps.podcast.package ?? '',
  });
  let linkError = $state<Partial<Record<FeedType, string>>>({});
  let scio = $state<ScioSettings>({ enabled: false, url: null });
  let scioUrl = $state('');
  let scioBusy = $state(false);
  let scioMessage = $state('');
  let scioError = $state('');

  async function scioRun(action: () => Promise<string>) {
    if (scioBusy) return;
    scioBusy = true;
    scioMessage = '';
    scioError = '';
    try {
      scioMessage = await action();
    } catch (e) {
      scioError = (e as Error).message;
    } finally {
      scioBusy = false;
    }
  }

  function saveScio(enabled: boolean) {
    return scioRun(async () => {
      const url = scioUrl.trim();
      scio = await api.updateScioSettings(url ? { url, enabled } : { url: null, enabled: false });
      scioUrl = scio.url ?? '';
      if (!scio.url) return 'Scio ist getrennt.';
      return scio.enabled ? 'Gespeichert. Die fälligen Lernkarten erscheinen in «Heute».' : 'Scio ist ausgeschaltet.';
    });
  }

  function checkScio() {
    return scioRun(async () => {
      const { deckCount } = await api.checkScio(scioUrl.trim());
      return `Verbindung ok: ${deckCount === 1 ? '1 Deck' : `${deckCount} Decks`} gefunden.`;
    });
  }

  function chooseLinkApp(type: FeedType, app: LinkAppId) {
    linkSelection[type] = app;
    linkError[type] = '';
    if (app !== 'custom') setLinkApp(type, { app });
    else if (isPackageName(customPackage[type].trim())) saveCustomPackage(type);
  }

  function saveCustomPackage(type: FeedType) {
    const value = customPackage[type].trim();
    if (!isPackageName(value)) {
      linkError[type] = 'Bitte einen Paketnamen wie «org.example.app» eingeben.';
      return;
    }
    linkError[type] = '';
    setLinkApp(type, { app: 'custom', package: value });
  }

  async function load() {
    try {
      sources = (await api.sources()).items;
      error = '';
    } catch (e) {
      error = (e as Error).message;
    } finally {
      loaded = true;
    }
  }

  $effect(() => {
    void load();
    api.feedSettings().then((s) => (bookmarkExpiryDays = s.bookmarkExpiryDays), () => undefined);
    api.health().then((h) => (version = h.version), () => undefined);
    api.scioSettings().then(
      (s) => {
        scio = s;
        scioUrl = s.url ?? '';
      },
      () => undefined,
    );
    api.agentStatus().then((s) => (agent = s), () => undefined);
  });

  async function setBookmarkExpiry(days: BookmarkExpiryDays) {
    if (savingExpiry || days === bookmarkExpiryDays) return;
    savingExpiry = true;
    expiryError = '';
    expiryMessage = '';
    try {
      const updated = await api.updateFeedSettings({ bookmarkExpiryDays: days });
      bookmarkExpiryDays = updated.bookmarkExpiryDays;
      expiryMessage =
        updated.bookmarkExpiryDays === null
          ? 'Ablauf-Frist deaktiviert (gilt für neue Lesezeichen).'
          : `Standard-Frist auf ${updated.bookmarkExpiryDays} Tage gesetzt.`;
    } catch (e) {
      expiryError = (e as Error).message;
    } finally {
      savingExpiry = false;
    }
  }

  async function added(source: FeedSource) {
    adding = false;
    message = `«${source.title}» abonniert: ${source.itemCount} Einträge, davon ${source.unreadCount} ungelesen.`;
    await load();
  }

  async function importOpml(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    message = '';
    error = '';
    if (file.size > 1024 * 1024) {
      error = 'Die OPML-Datei ist grösser als 1 MB.';
      return;
    }
    try {
      const result = await api.importOpml(await file.text());
      message = `OPML importiert: ${result.added} neu, ${result.skipped} übersprungen (schon vorhanden)${
        result.invalid ? `, ${result.invalid} ungültig` : ''
      }. Neue Quellen werden im Hintergrund abgerufen.`;
      await load();
      setTimeout(() => void load(), 3000);
    } catch (e) {
      error = (e as Error).message;
    }
  }

  function startEdit(source: FeedSource) {
    editingId = source.id;
    edit = { url: source.url, type: source.type, title: source.title };
    editError = '';
  }

  async function save(event: SubmitEvent, source: FeedSource) {
    event.preventDefault();
    editError = '';
    try {
      await api.updateSource(source.id, {
        title: edit.title,
        type: edit.type,
        url: edit.url === source.url ? undefined : edit.url,
      });
      editingId = null;
      await load();
    } catch (e) {
      editError = (e as Error).message;
    }
  }

  async function remove(source: FeedSource) {
    try {
      await api.deleteSource(source.id);
      confirmDelete = null;
      message = `«${source.title}» entfernt.`;
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }
</script>

<header class="page-head">
  <h1>Mehr</h1>
</header>

<section class="block" aria-labelledby="h-sources">
  <div class="block-head">
    <h2 id="h-sources">Quellen</h2>
    <div class="toolbar">
      <label class="button small">
        <Icon name="upload" size={16} />OPML importieren
        <input class="visually-hidden" type="file" accept=".opml,.xml,text/xml,application/xml" onchange={importOpml} />
      </label>
      <button class="button primary small" type="button" onclick={() => (adding = true)}><Icon name="plus" size={16} />Neue Quelle</button>
    </div>
  </div>

  <Sheet bind:open={adding} title="Neue Quelle">
    <SourceForm onadded={added} />
  </Sheet>

  <p class="status" role="status">{message}</p>
  {#if error}<p class="notice error" role="alert">{error}</p>{/if}

  {#each TYPES as type (type)}
    {@const group = sources.filter((s) => s.type === type)}
    {#if group.length}
      <section class="group" aria-labelledby="h-{type}">
        <h3 id="h-{type}">{TYPE_LABEL[type]} <span class="meta">{group.length}</span></h3>
        <ul class="sheet">
          {#each group as source (source.id)}
            <li class="source" data-testid="source">
              {#if editingId === source.id}
                <form class="edit" onsubmit={(e) => save(e, source)}>
                  <label class="field">Titel<input class="input" bind:value={edit.title} required maxlength="200" /></label>
                  <label class="field">Adresse<input class="input" type="url" bind:value={edit.url} required /></label>
                  <label class="field">
                    Typ
                    <select class="input" bind:value={edit.type}>
                      {#each TYPES as t (t)}<option value={t}>{TYPE_SINGULAR[t]}</option>{/each}
                    </select>
                  </label>
                  <div class="toolbar">
                    <button class="button primary" type="submit">Speichern</button>
                    <button class="button quiet" type="button" onclick={() => (editingId = null)}>Abbrechen</button>
                  </div>
                  {#if editError}<p class="notice error" role="alert">{editError}</p>{/if}
                </form>
              {:else}
                <div class="body">
                  <p class="title">{source.title}</p>
                  <p class="meta url">{source.url}</p>
                  <p class="meta">
                    {source.itemCount} Einträge, {source.unreadCount} ungelesen.
                    {source.lastFetchedAt ? `Zuletzt abgerufen ${ago(source.lastFetchedAt)}.` : 'Noch nicht abgerufen.'}
                  </p>
                  {#if source.lastError}<p class="problem">{source.lastError}</p>{/if}
                </div>
                <div class="actions">
                  {#if confirmDelete === source.id}
                    <span class="meta">Quelle und ihre Einträge löschen?</span>
                    <button class="button danger" type="button" onclick={() => remove(source)}>Löschen</button>
                    <button class="button quiet" type="button" onclick={() => (confirmDelete = null)}>Abbrechen</button>
                  {:else}
                    <button class="button quiet" type="button" onclick={() => startEdit(source)} aria-label="Bearbeiten: {source.title}">
                      <Icon name="edit" size={18} />
                    </button>
                    <button
                      class="button quiet danger"
                      type="button"
                      onclick={() => (confirmDelete = source.id)}
                      aria-label="Entfernen: {source.title}"
                    >
                      <Icon name="trash" size={18} />
                    </button>
                  {/if}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  {/each}

  {#if loaded && sources.length === 0}
    <p class="empty">Noch keine Quellen. Mit «Neue Quelle» eine Feed-Adresse oder einen YouTube-Kanal abonnieren, oder eine OPML-Datei importieren.</p>
  {/if}
</section>

<section class="block" aria-labelledby="h-appearance">
  <h2 id="h-appearance">Darstellung</h2>
  <div class="sheet settings">
    <div class="setting-row">
      <div class="setting-copy">
        <p class="title">Hell oder dunkel</p>
        <p class="meta">«System» folgt der Einstellung des Geräts. Gilt nur auf diesem Gerät.</p>
      </div>
      <div class="segments" role="group" aria-label="Darstellung">
        {#each THEME_OPTIONS as option (option.value)}
          <button type="button" aria-pressed={theme.choice === option.value} onclick={() => setTheme(option.value)}>
            {option.label}
          </button>
        {/each}
      </div>
    </div>
  </div>
</section>

<section class="block" aria-labelledby="h-bookmarks">
  <h2 id="h-bookmarks">Lesezeichen</h2>
  <div class="sheet settings">
    <div class="setting-row">
      <div class="setting-copy">
        <p class="title">Ablauf-Frist</p>
        <p class="meta">Gemerkte Einträge fragen nach dieser Frist freundlich nach. Änderungen gelten für neue und verlängerte Lesezeichen.</p>
      </div>
      <div class="segments" role="group" aria-label="Ablauf-Frist">
        {#each EXPIRY_OPTIONS as option (option.label)}
          <button
            type="button"
            disabled={savingExpiry}
            aria-pressed={bookmarkExpiryDays === option.value}
            onclick={() => setBookmarkExpiry(option.value)}
          >
            {option.label}
          </button>
        {/each}
      </div>
    </div>
    {#if expiryMessage}<p class="setting-status" role="status">{expiryMessage}</p>{/if}
    {#if expiryError}<p class="notice error" role="alert">{expiryError}</p>{/if}
  </div>
</section>

<section class="block" aria-labelledby="h-links">
  <h2 id="h-links">Links öffnen</h2>
  <div class="sheet settings links">
    <p class="meta links-note">
      Gilt nur auf diesem Gerät und nur unter Android. Ist die gewählte App nicht installiert, öffnet sich der Link im Browser.
    </p>
    {#each TYPES as type (type)}
      <div class="setting-row link-row" data-testid="link-app-{type}">
        <label class="title" for="link-app-{type}">{TYPE_LABEL[type]}</label>
        <select
          id="link-app-{type}"
          class="input"
          value={linkSelection[type]}
          onchange={(e) => chooseLinkApp(type, e.currentTarget.value as LinkAppId)}
        >
          {#each LINK_APPS[type] as app (app)}<option value={app}>{LINK_APP_LABEL[app]}</option>{/each}
        </select>
        {#if linkSelection[type] === 'custom'}
          <label class="field custom-package">
            Paketname der App
            <input
              class="input"
              bind:value={customPackage[type]}
              onchange={() => saveCustomPackage(type)}
              placeholder="org.example.app"
              autocapitalize="off"
              autocomplete="off"
              spellcheck="false"
              aria-invalid={linkError[type] ? 'true' : undefined}
            />
            <span class="meta">Steht in der Play-Store-Adresse der App nach «id=».</span>
          </label>
          {#if linkError[type]}<p class="notice error custom-package" role="alert">{linkError[type]}</p>{/if}
        {/if}
      </div>
    {/each}
  </div>
</section>

<section class="block" aria-labelledby="h-apps">
  <h2 id="h-apps">Verbundene Apps</h2>
  <div class="sheet settings" data-testid="app-scio">
    <div class="setting-row">
      <div class="setting-copy">
        <p class="title">Scio</p>
        <p class="meta">Zeigt in «Heute», welche Lernkarten fällig sind. life-hub liest nur und ändert in Scio nichts.</p>
      </div>
      <div class="segments" role="group" aria-label="Scio">
        <button type="button" disabled={scioBusy} aria-pressed={scio.enabled} onclick={() => saveScio(true)}>An</button>
        <button type="button" disabled={scioBusy} aria-pressed={!scio.enabled} onclick={() => saveScio(false)}>Aus</button>
      </div>
    </div>
    <form
      class="app-form"
      onsubmit={(e) => {
        e.preventDefault();
        void saveScio(true);
      }}
    >
      <label class="field">
        Adresse von Scio
        <input
          class="input"
          type="url"
          bind:value={scioUrl}
          placeholder="http://192.0.2.10:8001"
          autocapitalize="off"
          autocomplete="off"
          spellcheck="false"
        />
        <span class="meta">Die Adresse, unter der du Scio im Browser öffnest, ohne «/api».</span>
      </label>
      <div class="app-actions">
        <button class="button small" type="button" disabled={scioBusy || !scioUrl.trim()} onclick={checkScio}>Verbindung prüfen</button>
        <button class="button primary small" type="submit" disabled={scioBusy}>Speichern</button>
      </div>
    </form>
    {#if scioMessage}<p class="setting-status" role="status">{scioMessage}</p>{/if}
    {#if scioError}<p class="notice error" role="alert">{scioError}</p>{/if}
  </div>
</section>

<section class="block" aria-labelledby="h-info">
  <h2 id="h-info">Info</h2>
  <dl class="sheet info">
    <div><dt>Version</dt><dd>{version || '–'}</dd></div>
    <div>
      <dt>Agent</dt>
      <dd>
        {#if !agent}–{:else if !agent.configured}Nicht konfiguriert{:else}{agent.model}, {agent.reachable ? 'erreichbar' : 'nicht erreichbar'}{/if}
      </dd>
    </div>
  </dl>
</section>

<style>
  .block + .block {
    margin-top: 2.5rem;
  }

  .block-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
  }

  .status {
    min-height: 1.5rem;
    margin: 0.75rem 0;
    color: var(--soft);
  }

  .group {
    margin-top: 1.25rem;
  }

  h3 {
    margin-bottom: 0.6rem;
  }

  #h-bookmarks,
  #h-links,
  #h-apps,
  #h-info {
    margin-bottom: 0.75rem;
  }

  .settings {
    padding-block: 0.9rem;
  }

  .setting-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1.25rem;
  }

  .setting-copy {
    flex: 1 1 16rem;
    min-width: 0;
  }

  .setting-copy .meta {
    margin: 0.15rem 0 0;
  }

  .settings .segments {
    background: var(--bg);
  }

  .setting-status {
    margin: 0.65rem 0 0;
    color: var(--soft);
    font-size: var(--step--1);
  }

  .app-form {
    margin-top: 0.9rem;
    padding-top: 0.9rem;
    border-top: 1px solid var(--line);
  }

  .app-form .field {
    margin: 0;
  }

  .app-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }

  .links-note {
    margin: 0 0 0.35rem;
  }

  .link-row {
    display: grid;
    grid-template-columns: minmax(6.5rem, 1fr) minmax(0, 15rem);
    padding-block: 0.6rem;
    border-top: 1px solid var(--line);
  }

  .links-note + .link-row {
    border-top: 0;
  }

  .custom-package {
    grid-column: 1 / -1;
    margin: 0;
  }

  .info {
    padding-block: 0.25rem;
  }

  .info div {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.8rem 0;
    border-top: 1px solid var(--line);
  }

  .info div:first-child {
    border-top: 0;
  }

  .info dt {
    color: var(--soft);
  }

  .info dd {
    margin: 0;
    text-align: right;
    overflow-wrap: anywhere;
  }

  .source {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    padding: 0.85rem 0;
    border-top: 1px solid var(--line);
  }

  .body {
    flex: 1 1 18rem;
    min-width: 0;
  }

  .title {
    margin: 0;
    font-weight: 650;
  }

  .url {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .body .meta {
    margin: 0.1rem 0 0;
  }

  .problem {
    margin: 0.35rem 0 0;
    padding-left: 0.6rem;
    border-left: 3px solid var(--warn);
    color: var(--warn);
    font-size: var(--step--1);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
  }

  .edit {
    display: grid;
    gap: 0.75rem;
    width: 100%;
    max-width: 40rem;
  }
</style>
