<script lang="ts">
  import { api, ApiError, type ApiKey, type KeyAccess } from '../lib/api';
  import { copyText } from '../lib/clipboard';
  import { ago } from '../lib/format';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  /** «Mehr → API-Schlüssel», shown only while signed in. */
  let { onsignedout }: { onsignedout: () => void } = $props();

  let keys = $state<ApiKey[]>();
  let error = $state('');
  let message = $state('');
  let busy = $state(false);
  let creating = $state(false);
  let name = $state('');
  let access = $state<KeyAccess>('read');
  let createError = $state('');
  /** The new key, only until its sheet is closed. */
  let created = $state<{ name: string; key: string }>();
  let showCreated = $state(false);
  let copied = $state<boolean>();
  let selected = $state<ApiKey>();
  let showSelected = $state(false);

  const ACCESS_LABEL: Record<KeyAccess, string> = { read: 'Nur lesen', write: 'Lesen und schreiben' };
  const used = (key: ApiKey) => {
    if (!key.lastUsedAt) return 'noch nie benutzt';
    const when = ago(key.lastUsedAt);
    return when === 'gerade eben' ? 'gerade benutzt' : /^\d/.test(when) ? `zuletzt am ${when} benutzt` : `${when} benutzt`;
  };

  function failed(e: unknown): string {
    // Signed out in the meantime, e.g. from another device.
    if (e instanceof ApiError && e.status === 401) onsignedout();
    return (e as Error).message;
  }

  async function load() {
    try {
      keys = (await api.apiKeys()).items;
    } catch (e) {
      error = failed(e);
    }
  }

  $effect(() => void load());

  // The key leaves the page together with its sheet.
  $effect(() => {
    if (!showCreated) created = undefined;
  });

  function openCreate() {
    name = '';
    access = 'read';
    createError = message = error = '';
    creating = true;
  }

  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    createError = '';
    try {
      const { key } = await api.createApiKey({ name, access });
      created = { name: name.trim(), key };
      copied = undefined;
      creating = false;
      showCreated = true;
      await load();
    } catch (e) {
      createError = failed(e);
    } finally {
      busy = false;
    }
  }

  function open(key: ApiKey) {
    selected = key;
    message = error = '';
    showSelected = true;
  }

  async function revoke(key: ApiKey) {
    if (busy) return;
    busy = true;
    try {
      await api.revokeApiKey(key.id);
      message = `«${key.name}» widerrufen.`;
    } catch (e) {
      error = failed(e);
    } finally {
      showSelected = false;
      busy = false;
    }
    await load();
  }
</script>

<section aria-labelledby="h-keys" data-testid="api-keys">
  <div class="section-head">
    <h2 id="h-keys">API-Schlüssel</h2>
    <button class="text-action" type="button" onclick={openCreate}>Neuer Schlüssel</button>
  </div>
  <p class="meta">
    Damit greifen andere Programme auf Life Hub zu, ohne dein Passwort zu kennen. Vorerst geht das auch noch ohne Schlüssel.
  </p>
  {#if keys?.length}
    <ul class="list">
      {#each keys as key (key.id)}
        <li>
          <div>
            <p class="name">{key.name}</p>
            <p class="meta">{ACCESS_LABEL[key.access]}, {used(key)}</p>
          </div>
          <button class="icon-button" type="button" onclick={() => open(key)} aria-label="Aktionen: {key.name}"><Icon name="more" size={20} /></button>
        </li>
      {/each}
    </ul>
  {/if}
  {#if message}<p class="status" role="status">{message}</p>{/if}
  {#if error}<p class="notice error" role="alert">{error}</p>{/if}

  <Sheet bind:open={creating} title="Neuer Schlüssel">
    <form onsubmit={create}>
      <label class="field">
        Name
        <input class="input" bind:value={name} required maxlength="60" autocomplete="off" placeholder="Welches Programm?" />
      </label>
      <div class="field">
        Zugriff
        <div class="segments" role="group" aria-label="Zugriff">
          <button type="button" aria-pressed={access === 'read'} onclick={() => (access = 'read')}>Nur lesen</button>
          <button type="button" aria-pressed={access === 'write'} onclick={() => (access = 'write')}>Lesen, schreiben</button>
        </div>
      </div>
      <p class="meta">
        {access === 'write' ? 'Liest und ändert Aufgaben und Feeds.' : 'Liest Aufgaben und Feeds.'} Von Chats sieht der Schlüssel nur die Titel.
      </p>
      {#if createError}<p class="notice error" role="alert">{createError}</p>{/if}
      <button class="button primary" type="submit" disabled={busy}>Schlüssel erstellen</button>
    </form>
  </Sheet>

  <Sheet bind:open={showCreated} title={created?.name ?? ''}>
    {#if created}
      {const key = $derived(created.key)}
      <div class="stack">
        <p class="meta">Kopiere den Schlüssel jetzt. Er wird nur dieses eine Mal angezeigt.</p>
        <p class="secret" data-testid="new-key">{key}</p>
        <button class="button primary" type="button" onclick={async () => (copied = await copyText(key))}>
          <Icon name={copied ? 'check' : 'copy'} size={18} />{copied ? 'Kopiert' : 'Kopieren'}
        </button>
        {#if copied === false}<p class="notice error" role="alert">Kopieren geht hier nicht. Markiere den Schlüssel von Hand.</p>{/if}
        <button class="button" type="button" onclick={() => (showCreated = false)}>Fertig</button>
      </div>
    {/if}
  </Sheet>

  <Sheet bind:open={showSelected} title={selected?.name ?? ''}>
    {#if selected}
      {const key = $derived(selected)}
      <div class="stack">
        <p class="meta">{ACCESS_LABEL[key.access]}, {used(key)}.</p>
        <p class="ask">
          {key.device
            ? 'Widerrufen meldet auch die App auf dem Handy ab, samt Widget. Danach musst du dich dort neu anmelden.'
            : 'Nach dem Widerrufen kommt das Programm nicht mehr an Life Hub. Das lässt sich nicht rückgängig machen.'}
        </p>
        <button class="button danger" type="button" disabled={busy} onclick={() => revoke(key)}>Widerrufen</button>
        <button class="button" type="button" onclick={() => (showSelected = false)}>Abbrechen</button>
      </div>
    {/if}
  </Sheet>
</section>

<style>
  .meta,
  .name,
  .ask,
  .secret {
    margin: 0;
  }

  .name {
    font-weight: 500;
    overflow-wrap: anywhere;
  }

  .list {
    margin-top: 0.4rem;
  }

  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.75rem 0;
    border-bottom: 1px solid var(--line);
  }

  li .icon-button {
    margin-right: -0.7rem;
  }

  form,
  .stack {
    display: grid;
    gap: 1rem;
  }

  .input {
    border-color: var(--line-strong);
  }

  .input:focus {
    border-color: var(--accent);
  }

  .secret {
    padding: 0.85rem 0.9rem;
    border-radius: var(--radius-s);
    background: var(--surface-2);
    overflow-wrap: anywhere;
    user-select: all;
  }

  .status {
    margin: 0.65rem 0 0;
    color: var(--soft);
    font-size: var(--text-s);
  }
</style>
