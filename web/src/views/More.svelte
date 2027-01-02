<script lang="ts">
  import { tick } from 'svelte';
  import AccountSettings from '../components/AccountSettings.svelte';
  import ConnectedApp from '../components/ConnectedApp.svelte';
  import Icon from '../components/Icon.svelte';
  import LanguageChoice from '../components/LanguageChoice.svelte';
  import Sheet from '../components/Sheet.svelte';
  import SourceForm from '../components/SourceForm.svelte';
  import { api, type BookmarkExpiryDays, type FeedSource, type FeedType } from '../lib/api';
  import { ago } from '../lib/format';
  import { serverText, tr } from '../lib/i18n/index.svelte';
  import { isPackageName, LINK_APPS, type LinkAppId } from '../lib/linkApps';
  import { linkApps, setLinkApp } from '../lib/linkApps.svelte';
  import { router } from '../lib/router.svelte';
  import { THEME_OPTIONS } from '../lib/theme';
  import { TEXT_SIZE_OPTIONS } from '../lib/textSize';
  import { setTextSize, textSize } from '../lib/textSize.svelte';
  import { setTheme, theme } from '../lib/theme.svelte';

  const TYPES: FeedType[] = ['news', 'video', 'podcast'];
  const EXPIRY_OPTIONS: BookmarkExpiryDays[] = [7, 14, 30, null];

  let sources = $state<FeedSource[]>([]);
  let loaded = $state(false);
  let adding = $state(false);
  let version = $state('');
  let agent = $state<{ configured: boolean; model: string | null; reachable: boolean | null } | undefined>();
  let bookmarkExpiryDays = $state<BookmarkExpiryDays>(14);
  let savingExpiry = $state(false);
  /** Messages are functions, so they follow the language when it changes on this page. */
  let expiryMessage = $state<() => string>();
  let expiryError = $state<() => string>();
  let message = $state<() => string>();
  let error = $state<() => string>();
  let editingId = $state<number | null>(null);
  let edit = $state({ url: '', type: 'news' as FeedType, title: '' });
  let editError = $state<() => string>();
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
  let linkError = $state<Partial<Record<FeedType, boolean>>>({});

  async function checkScio(url: string, key?: string) {
    const { deckCount } = await api.checkScio(url, key);
    return () => tr.scio.found(deckCount);
  }

  async function checkBatzen(url: string, key?: string) {
    await api.checkBatzen(url, key);
    return () => tr.apps.ok;
  }

  function chooseLinkApp(type: FeedType, app: LinkAppId) {
    linkSelection[type] = app;
    linkError[type] = false;
    if (app !== 'custom') setLinkApp(type, { app });
    else if (isPackageName(customPackage[type].trim())) saveCustomPackage(type);
  }

  function saveCustomPackage(type: FeedType) {
    const value = customPackage[type].trim();
    if (!isPackageName(value)) {
      linkError[type] = true;
      return;
    }
    linkError[type] = false;
    setLinkApp(type, { app: 'custom', package: value });
  }

  async function load() {
    try {
      sources = (await api.sources()).items;
      error = undefined;
    } catch (e) {
      error = () => (e as Error).message;
    } finally {
      loaded = true;
    }
  }

  $effect(() => {
    void load();
    api.feedSettings().then((s) => (bookmarkExpiryDays = s.bookmarkExpiryDays), () => undefined);
    api.health().then((h) => (version = h.version), () => undefined);
    api.agentStatus().then((s) => (agent = s), () => undefined);
  });

  // `?oidc` from the central sign-in to the account, `?scio` and `?batzen` from Heute to that app, once the sources above it have their height.
  $effect(() => {
    const target = router.params.has('oidc') ? 'h-account' : router.params.has('scio') ? 'h-apps' : router.params.has('batzen') ? 'app-batzen' : undefined;
    if (!loaded || !target) return;
    void tick().then(() => {
      document.getElementById(target)?.scrollIntoView({ block: 'start' });
      router.go('/mehr', { replace: true });
    });
  });

  async function setBookmarkExpiry(days: BookmarkExpiryDays) {
    if (savingExpiry || days === bookmarkExpiryDays) return;
    savingExpiry = true;
    expiryError = undefined;
    expiryMessage = undefined;
    try {
      const updated = await api.updateFeedSettings({ bookmarkExpiryDays: days });
      bookmarkExpiryDays = updated.bookmarkExpiryDays;
      const set = updated.bookmarkExpiryDays;
      expiryMessage = () => (set === null ? tr.bookmarks.expiryOff : tr.bookmarks.expirySet(set));
    } catch (e) {
      expiryError = () => (e as Error).message;
    } finally {
      savingExpiry = false;
    }
  }

  async function added(source: FeedSource) {
    adding = false;
    message = () => tr.common.subscribed(source.title, source.itemCount, source.unreadCount);
    await load();
  }

  async function importOpml(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    message = undefined;
    error = undefined;
    if (file.size > 1024 * 1024) {
      error = () => tr.sources.opmlTooLarge;
      return;
    }
    try {
      const result = await api.importOpml(await file.text());
      message = () => tr.sources.imported(result.added, result.skipped, result.invalid);
      await load();
      setTimeout(() => void load(), 3000);
    } catch (e) {
      error = () => (e as Error).message;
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
    editError = undefined;
  }

  async function save(event: SubmitEvent, source: FeedSource) {
    event.preventDefault();
    editError = undefined;
    try {
      await api.updateSource(source.id, {
        title: edit.title,
        type: edit.type,
        url: edit.url === source.url ? undefined : edit.url,
      });
      editingId = null;
      await load();
    } catch (e) {
      editError = () => (e as Error).message;
    }
  }

  async function remove(source: FeedSource) {
    try {
      await api.deleteSource(source.id);
      confirmDelete = null;
      message = () => tr.sources.removed(source.title);
      await load();
    } catch (e) {
      error = () => (e as Error).message;
    }
  }
</script>

<header class="page-head">
  <h1>{tr.nav.more}</h1>
</header>

<section aria-labelledby="h-sources">
  <div class="section-head">
    <h2 id="h-sources">{tr.sources.title}</h2>
    <button class="text-action" type="button" onclick={() => (adding = true)}>{tr.sources.add}</button>
  </div>

  <Sheet bind:open={adding} title={tr.sources.add}>
    <SourceForm onadded={added} />
  </Sheet>

  <Sheet bind:open={menuOpen} title={menuSource?.title ?? tr.common.source}>
    {#if menuSource}
      {const source = $derived(menuSource)}
      <p class="meta url">{source.url}</p>
      <p class="meta">{source.lastFetchedAt ? tr.sources.fetched(ago(source.lastFetchedAt)) : tr.sources.neverFetched}</p>
      <ul class="menu-list">
        <li><button type="button" onclick={() => startEdit(source)}><Icon name="edit" />{tr.common.edit}</button></li>
        <li>
          <button
            class="danger"
            type="button"
            onclick={() => {
              menuOpen = false;
              confirmDelete = source.id;
            }}
          >
            <Icon name="trash" />{tr.common.remove}
          </button>
        </li>
      </ul>
    {/if}
  </Sheet>

  <p class="status" role="status">{message?.()}</p>
  {#if error}<p class="notice error" role="alert">{error()}</p>{/if}

  {#each TYPES as type (type)}
    {const group = $derived(sources.filter((s) => s.type === type))}
    {#if group.length}
      <section class="group" aria-labelledby="h-{type}">
        <h3 id="h-{type}">{tr.feeds.types[type]} <span>{group.length}</span></h3>
        <ul class="list">
          {#each group as source (source.id)}
            <li class="source" data-testid="source">
              {#if editingId === source.id}
                <form class="edit" onsubmit={(e) => save(e, source)}>
                  <label class="field">{tr.common.title}<input class="input" bind:value={edit.title} required maxlength="200" /></label>
                  <label class="field">{tr.common.address}<input class="input" type="url" bind:value={edit.url} required /></label>
                  <label class="field">
                    {tr.common.type}
                    <select class="input" bind:value={edit.type}>
                      {#each TYPES as t (t)}<option value={t}>{tr.feeds.typeOf[t]}</option>{/each}
                    </select>
                  </label>
                  <div class="toolbar">
                    <button class="button primary" type="submit">{tr.common.save}</button>
                    <button class="button quiet" type="button" onclick={() => (editingId = null)}>{tr.common.cancel}</button>
                  </div>
                  {#if editError}<p class="notice error" role="alert">{editError()}</p>{/if}
                </form>
              {:else}
                <div class="body">
                  <p class="title">{source.title}</p>
                  <p class="meta">
                    {tr.sources.entries(source.itemCount, source.unreadCount)}
                  </p>
                  {#if source.lastError}<p class="problem">{serverText(source.lastError, source.lastErrorDetail)}</p>{/if}
                  {#if confirmDelete === source.id}
                    <p class="meta confirm">{tr.sources.deleteAsk}</p>
                    <div class="toolbar">
                      <button class="button danger" type="button" onclick={() => remove(source)}>{tr.common.delete}</button>
                      <button class="button quiet" type="button" onclick={() => (confirmDelete = null)}>{tr.common.cancel}</button>
                    </div>
                  {/if}
                </div>
                <button class="icon-button" type="button" onclick={() => openMenu(source)} aria-label={tr.common.actionsFor(source.title)}>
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
    <p class="empty">{tr.sources.empty}</p>
  {/if}
  <label class="text-action import">
    {tr.sources.importOpml}
    <input class="visually-hidden" type="file" accept=".opml,.xml,text/xml,application/xml" onchange={importOpml} />
  </label>
</section>

<section aria-labelledby="h-appearance">
  <div class="section-head"><h2 id="h-appearance">{tr.appearance.title}</h2></div>
  <p class="meta">{tr.appearance.hint}</p>
  <div class="segments" role="group" aria-label={tr.appearance.title}>
    {#each THEME_OPTIONS as option (option)}
      <button type="button" aria-pressed={theme.choice === option} onclick={() => setTheme(option)}>{tr.appearance[option]}</button>
    {/each}
  </div>
  <p class="title setting">{tr.appearance.textSize}</p>
  <div class="segments" role="group" aria-label={tr.appearance.textSize}>
    {#each TEXT_SIZE_OPTIONS as option (option)}
      <button type="button" aria-pressed={textSize.choice === option} onclick={() => setTextSize(option)}>
        {tr.appearance[option]}
      </button>
    {/each}
  </div>
  <p class="title setting">{tr.language.title}</p>
  <LanguageChoice />
</section>

<section aria-labelledby="h-bookmarks">
  <div class="section-head"><h2 id="h-bookmarks">{tr.bookmarks.title}</h2></div>
  <p class="title">{tr.bookmarks.expiry}</p>
  <p class="meta">{tr.bookmarks.hint}</p>
  <div class="segments" role="group" aria-label={tr.bookmarks.expiry}>
    {#each EXPIRY_OPTIONS as option (option)}
      <button
        type="button"
        disabled={savingExpiry}
        aria-pressed={bookmarkExpiryDays === option}
        onclick={() => setBookmarkExpiry(option)}
      >
        {option === null ? tr.common.off : tr.bookmarks.days(option)}
      </button>
    {/each}
  </div>
  {#if expiryMessage}<p class="setting-status" role="status">{expiryMessage()}</p>{/if}
  {#if expiryError}<p class="notice error" role="alert">{expiryError()}</p>{/if}
</section>

<section aria-labelledby="h-links">
  <div class="section-head"><h2 id="h-links">{tr.links.title}</h2></div>
  <p class="meta">{tr.links.hint}</p>
  {#each TYPES as type (type)}
    <div class="link-row" data-testid="link-app-{type}">
      <label class="title" for="link-app-{type}">{tr.feeds.types[type]}</label>
      <select
        id="link-app-{type}"
        class="input"
        value={linkSelection[type]}
        onchange={(e) => chooseLinkApp(type, e.currentTarget.value as LinkAppId)}
      >
        {#each LINK_APPS[type] as app (app)}<option value={app}>{tr.links.apps[app]}</option>{/each}
      </select>
      {#if linkSelection[type] === 'custom'}
        <label class="field custom-package">
          {tr.links.package}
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
          <span class="meta">{tr.links.packageHint}</span>
        </label>
        {#if linkError[type]}<p class="notice error custom-package" role="alert">{tr.links.packageInvalid}</p>{/if}
      {/if}
    </div>
  {/each}
</section>

<section aria-labelledby="h-apps" data-testid="app-scio">
  <div class="section-head"><h2 id="h-apps">{tr.apps.title}</h2></div>
  <ConnectedApp
    name="Scio"
    description={tr.scio.description}
    placeholder="http://192.0.2.10:8001"
    keyLabel={tr.scio.key}
    keyHint={tr.scio.keyHint}
    enabledMessage={tr.scio.enabled}
    load={api.scioSettings}
    update={api.updateScioSettings}
    check={checkScio}
  />
</section>

<section class="next-app" id="app-batzen" aria-label={tr.apps.app('Batzen')} data-testid="app-batzen">
  <ConnectedApp
    name="Batzen"
    description={tr.batzen.description}
    placeholder="https://batzen.example.com"
    keyLabel={tr.batzen.key}
    keyHint={tr.batzen.keyHint}
    enabledMessage={tr.batzen.enabled}
    load={api.batzenSettings}
    update={api.updateBatzenSettings}
    check={checkBatzen}
  />
</section>

<AccountSettings />

<section aria-labelledby="h-info">
  <div class="section-head"><h2 id="h-info">{tr.info.title}</h2></div>
  <dl class="info">
    <div><dt>{tr.info.version}</dt><dd>{version || '–'}</dd></div>
    <div>
      <dt>{tr.common.agent}</dt>
      <dd>
        {#if !agent}–{:else if !agent.configured}{tr.info.notConfigured}{:else}{agent.model}, {agent.reachable ? tr.agent.reachable : tr.agent.unreachable}{/if}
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

  .next-app {
    margin-top: 2rem;
    padding-top: 1.5rem;
    border-top: 1px solid var(--line);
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
