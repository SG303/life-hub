<script lang="ts">
  import { tick } from 'svelte';
  import AccountSettings from '../components/AccountSettings.svelte';
  import Icon from '../components/Icon.svelte';
  import Sheet from '../components/Sheet.svelte';
  import SourceForm from '../components/SourceForm.svelte';
  import { api, type BookmarkExpiryDays, type FeedSource, type FeedType, type ScioSettings } from '../lib/api';
  import { ago, TYPE_LABEL, TYPE_SINGULAR } from '../lib/format';
  import { isPackageName, LINK_APP_LABEL, LINK_APPS, type LinkAppId } from '../lib/linkApps';
  import { linkApps, setLinkApp } from '../lib/linkApps.svelte';
  import { router } from '../lib/router.svelte';
  import { THEME_OPTIONS } from '../lib/theme';
  import { TEXT_SIZE_OPTIONS } from '../lib/textSize';
  import { setTextSize, textSize } from '../lib/textSize.svelte';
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
  let menuSource = $state<FeedSource | undefined>();
  let menuOpen = $state(false);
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
  let scio = $state<ScioSettings>({ enabled: false, url: null, hasKey: false });
  let scioUrl = $state('');
  /** Only what is being typed; a stored key never comes back from the server. */
  let scioKey = $state('');
  /** The stored key belongs to the stored address and is dropped with it. */
  const scioMoves = $derived(scio.hasKey && scioUrl.trim().replace(/\/+$/, '') !== scio.url);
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
      const key = scioKey.trim() || undefined;
      scio = await api.updateScioSettings(url ? { url, enabled, key } : { url: null, enabled: false });
      scioUrl = scio.url ?? '';
      scioKey = '';
      if (!scio.url) return 'Scio ist getrennt.';
      return scio.enabled ? 'Gespeichert. Die fälligen Lernkarten erscheinen in «Heute».' : 'Scio ist ausgeschaltet.';
    });
  }

  function removeScioKey() {
    return scioRun(async () => {
      scio = await api.updateScioSettings({ key: null });
      scioKey = '';
      return 'Schlüssel entfernt.';
    });
  }

  function checkScio() {
    return scioRun(async () => {
      const { deckCount } = await api.checkScio(scioUrl.trim(), scioKey.trim() || undefined);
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
        // A slow answer must not overwrite what is already being typed.
        scioUrl ||= s.url ?? '';
      },
      () => undefined,
    );
    api.agentStatus().then((s) => (agent = s), () => undefined);
  });

  // `?konto` after signing in, `?scio` from the shelf in Heute: to that section, once the sources above it have their height.
  $effect(() => {
    const target = router.params.has('konto') ? 'h-account' : router.params.has('scio') ? 'h-apps' : undefined;
    if (!loaded || !target) return;
    void tick().then(() => {
      document.getElementById(target)?.scrollIntoView({ block: 'start' });
      router.go('/mehr', { replace: true });
    });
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

  function openMenu(source: FeedSource) {
    menuSource = source;
    menuOpen = true;
  }

  function startEdit(source: FeedSource) {
    menuOpen = false;
    confirmDelete = null;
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

<section aria-labelledby="h-sources">
  <div class="section-head">
    <h2 id="h-sources">Quellen</h2>
    <button class="text-action" type="button" onclick={() => (adding = true)}>Neue Quelle</button>
  </div>

  <Sheet bind:open={adding} title="Neue Quelle">
    <SourceForm onadded={added} />
  </Sheet>

  <Sheet bind:open={menuOpen} title={menuSource?.title ?? 'Quelle'}>
    {#if menuSource}
      {const source = $derived(menuSource)}
      <p class="meta url">{source.url}</p>
      <p class="meta">{source.lastFetchedAt ? `Zuletzt abgerufen ${ago(source.lastFetchedAt)}` : 'Noch nicht abgerufen'}</p>
      <ul class="menu-list">
        <li><button type="button" onclick={() => startEdit(source)}><Icon name="edit" />Bearbeiten</button></li>
        <li>
          <button
            class="danger"
            type="button"
            onclick={() => {
              menuOpen = false;
              confirmDelete = source.id;
            }}
          >
            <Icon name="trash" />Entfernen
          </button>
        </li>
      </ul>
    {/if}
  </Sheet>

  <p class="status" role="status">{message}</p>
  {#if error}<p class="notice error" role="alert">{error}</p>{/if}

  {#each TYPES as type (type)}
    {const group = $derived(sources.filter((s) => s.type === type))}
    {#if group.length}
      <section class="group" aria-labelledby="h-{type}">
        <h3 id="h-{type}">{TYPE_LABEL[type]} <span>{group.length}</span></h3>
        <ul class="list">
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
                  <p class="meta">
                    {source.itemCount === 1 ? '1 Eintrag' : `${source.itemCount} Einträge`}, {source.unreadCount} ungelesen
                  </p>
                  {#if source.lastError}<p class="problem">{source.lastError}</p>{/if}
                  {#if confirmDelete === source.id}
                    <p class="meta confirm">Quelle und ihre Einträge löschen?</p>
                    <div class="toolbar">
                      <button class="button danger" type="button" onclick={() => remove(source)}>Löschen</button>
                      <button class="button quiet" type="button" onclick={() => (confirmDelete = null)}>Abbrechen</button>
                    </div>
                  {/if}
                </div>
                <button class="icon-button" type="button" onclick={() => openMenu(source)} aria-label="Aktionen: {source.title}">
                  <Icon name="more" size={20} />
                </button>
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
  <label class="text-action import">
    OPML importieren
    <input class="visually-hidden" type="file" accept=".opml,.xml,text/xml,application/xml" onchange={importOpml} />
  </label>
</section>

<section aria-labelledby="h-appearance">
  <div class="section-head"><h2 id="h-appearance">Darstellung</h2></div>
  <p class="meta">Gilt nur auf diesem Gerät. «System» folgt der Einstellung des Geräts.</p>
  <div class="segments" role="group" aria-label="Darstellung">
    {#each THEME_OPTIONS as option (option.value)}
      <button type="button" aria-pressed={theme.choice === option.value} onclick={() => setTheme(option.value)}>{option.label}</button>
    {/each}
  </div>
  <p class="title setting">Schriftgrösse</p>
  <div class="segments" role="group" aria-label="Schriftgrösse">
    {#each TEXT_SIZE_OPTIONS as option (option.value)}
      <button type="button" aria-pressed={textSize.choice === option.value} onclick={() => setTextSize(option.value)}>
        {option.label}
      </button>
    {/each}
  </div>
</section>

<section aria-labelledby="h-bookmarks">
  <div class="section-head"><h2 id="h-bookmarks">Lesezeichen</h2></div>
  <p class="title">Ablauf-Frist</p>
  <p class="meta">Gemerkte Einträge fragen nach dieser Frist freundlich nach. Änderungen gelten für neue und verlängerte Lesezeichen.</p>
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
  {#if expiryMessage}<p class="setting-status" role="status">{expiryMessage}</p>{/if}
  {#if expiryError}<p class="notice error" role="alert">{expiryError}</p>{/if}
</section>

<section aria-labelledby="h-links">
  <div class="section-head"><h2 id="h-links">Links öffnen</h2></div>
  <p class="meta">Gilt nur auf diesem Gerät und nur unter Android. Ist die gewählte App nicht installiert, öffnet sich der Link im Browser.</p>
  {#each TYPES as type (type)}
    <div class="link-row" data-testid="link-app-{type}">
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
</section>

<section aria-labelledby="h-apps" data-testid="app-scio">
  <div class="section-head"><h2 id="h-apps">Verbundene Apps</h2></div>
  <p class="title">Scio</p>
  <p class="meta">Zeigt in «Heute», welche Lernkarten fällig sind. life-hub liest nur und ändert in Scio nichts.</p>
  <div class="segments" role="group" aria-label="Scio">
    <button type="button" disabled={scioBusy} aria-pressed={scio.enabled} onclick={() => saveScio(true)}>An</button>
    <button type="button" disabled={scioBusy} aria-pressed={!scio.enabled} onclick={() => saveScio(false)}>Aus</button>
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
    <label class="field scio-key">
      API-Schlüssel aus Scio (optional)
      <input
        class="input"
        type="password"
        bind:value={scioKey}
        placeholder={scio.hasKey && !scioMoves ? 'Hinterlegt' : ''}
        maxlength="500"
        autocapitalize="off"
        autocomplete="off"
        spellcheck="false"
      />
      <span class="meta">
        {#if scioMoves}
          Der hinterlegte Schlüssel gilt nur für die bisherige Adresse und wird beim Speichern entfernt.
        {:else if scio.hasKey}
          Zum Ersetzen einen neuen eintragen.
        {:else}
          Nur nötig, wenn Scio einen verlangt. «Nur lesen» genügt.
        {/if}
      </span>
    </label>
    {#if scio.hasKey && !scioMoves}
      <button class="text-action danger" type="button" disabled={scioBusy} onclick={removeScioKey}>Schlüssel entfernen</button>
    {/if}
    <div class="app-actions">
      <button class="button" type="button" disabled={scioBusy || !scioUrl.trim()} onclick={checkScio}>Verbindung prüfen</button>
      <button class="button primary" type="submit" disabled={scioBusy}>Speichern</button>
    </div>
  </form>
  {#if scioMessage}<p class="setting-status" role="status">{scioMessage}</p>{/if}
  {#if scioError}<p class="notice error" role="alert">{scioError}</p>{/if}
</section>

<AccountSettings />

<section aria-labelledby="h-info">
  <div class="section-head"><h2 id="h-info">Info</h2></div>
  <dl class="info">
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
  section:first-of-type > .section-head {
    margin-top: 0;
  }

  .meta,
  .title {
    margin: 0;
  }

  .title {
    font-weight: 500;
  }

  .segments {
    margin-top: 0.8rem;
  }

  .setting {
    margin-top: 1.3rem;
  }

  .status,
  .setting-status {
    margin: 0.65rem 0 0;
    color: var(--soft);
    font-size: var(--text-s);
  }

  .status:empty {
    margin: 0;
  }

  .group {
    margin-top: 0.9rem;
  }

  h3 {
    color: var(--soft);
    font-size: var(--text-s);
    font-weight: 400;
    letter-spacing: 0;
  }

  .source {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    padding: 0.75rem 0;
    border-bottom: 1px solid var(--line);
  }

  .source .icon-button {
    margin-right: -0.7rem;
  }

  .body {
    flex: 1;
    min-width: 0;
  }

  .problem {
    margin: 0.2rem 0 0;
    color: var(--warn);
    font-size: var(--text-s);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .url {
    overflow-wrap: anywhere;
  }

  .confirm {
    margin: 0.7rem 0 0.4rem;
  }

  .edit {
    display: grid;
    gap: 0.85rem;
    width: 100%;
    padding-bottom: 0.5rem;
  }

  .import {
    margin-top: 0.4rem;
  }

  /* The file input inside the label takes the focus; show it on the label. */
  .import:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-radius: 6px;
  }

  .link-row {
    display: grid;
    grid-template-columns: minmax(6rem, 1fr) minmax(0, 13rem);
    align-items: center;
    gap: 0.75rem;
    padding: 0.65rem 0;
    border-bottom: 1px solid var(--line);
  }

  .custom-package {
    grid-column: 1 / -1;
    margin: 0;
  }

  .app-form {
    margin-top: 1.1rem;
  }

  .scio-key {
    margin-top: 0.85rem;
  }

  .app-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    margin-top: 0.85rem;
  }

  .app-actions .button {
    padding-inline: 0.5rem;
  }

  .info {
    margin: 0;
  }

  .info div {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.85rem 0;
    border-bottom: 1px solid var(--line);
  }

  .info dt {
    color: var(--soft);
  }

  .info dd {
    margin: 0;
    text-align: right;
    overflow-wrap: anywhere;
  }
</style>
