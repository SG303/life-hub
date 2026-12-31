<script lang="ts">
  import { api, type ApiKey, type KeyAccess } from '../lib/api';
  import { copyText } from '../lib/clipboard';
  import { lastUsed } from '../lib/format';
  import { tr } from '../lib/i18n/index.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  /** «Mehr → API-Schlüssel». */
  let { onsignedout }: { onsignedout: () => void } = $props();

  let keys = $state<ApiKey[]>();
  let error = $state<() => string>();
  /** Functions, so they follow the language. */
  let message = $state<() => string>();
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

  async function load() {
    try {
      keys = (await api.apiKeys()).items;
    } catch (e) {
      error = () => (e as Error).message;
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
    createError = '';
    message = error = undefined;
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
      createError = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  function open(key: ApiKey) {
    selected = key;
    message = error = undefined;
    showSelected = true;
  }

  async function revoke(key: ApiKey) {
    if (busy) return;
    busy = true;
    try {
      await api.revokeApiKey(key.id);
      message = () => tr.keys.revoked(key.name);
      // The key of this very device: its sign-in ended with it, as announced.
      if (key.device && (await api.session()).state !== 'signed_in') return onsignedout();
    } catch (e) {
      error = () => (e as Error).message;
    } finally {
      showSelected = false;
      busy = false;
    }
    await load();
  }
</script>

<section aria-labelledby="h-keys" data-testid="api-keys">
  <div class="section-head">
    <h2 id="h-keys">{tr.keys.title}</h2>
    <button class="text-action" type="button" onclick={openCreate}>{tr.keys.add}</button>
  </div>
  <p class="meta">
    {tr.keys.intro}
  </p>
  {#if keys?.length}
    <ul class="list">
      {#each keys as key (key.id)}
        <li>
          <div>
            <p class="name">{key.name}</p>
            <p class="meta">{tr.keys.accessOf[key.access]}, {lastUsed(key.lastUsedAt)}</p>
          </div>
          <button class="icon-button" type="button" onclick={() => open(key)} aria-label={tr.common.actionsFor(key.name)}><Icon name="more" size={20} /></button>
        </li>
      {/each}
    </ul>
  {/if}
  {#if message}<p class="status" role="status">{message()}</p>{/if}
  {#if error}<p class="notice error" role="alert">{error()}</p>{/if}

  <Sheet bind:open={creating} title={tr.keys.add}>
    <form onsubmit={create}>
      <label class="field">
        {tr.keys.name}
        <input class="input" bind:value={name} required maxlength="60" autocomplete="off" placeholder={tr.keys.namePlaceholder} />
      </label>
      <div class="field">
        {tr.keys.access}
        <div class="segments" role="group" aria-label={tr.keys.access}>
          <button type="button" aria-pressed={access === 'read'} onclick={() => (access = 'read')}>{tr.keys.readOnly}</button>
          <button type="button" aria-pressed={access === 'write'} onclick={() => (access = 'write')}>{tr.keys.readWrite}</button>
        </div>
      </div>
      <p class="meta">
        {tr.keys.scope(access === 'write')}
      </p>
      {#if createError}<p class="notice error" role="alert">{createError}</p>{/if}
      <button class="button primary" type="submit" disabled={busy}>{tr.keys.create}</button>
    </form>
  </Sheet>

  <Sheet bind:open={showCreated} title={created?.name ?? ''}>
    {#if created}
      {const key = $derived(created.key)}
      <div class="stack">
        <p class="meta">{tr.keys.copyNow}</p>
        <p class="secret" data-testid="new-key">{key}</p>
        <button class="button primary" type="button" onclick={async () => (copied = await copyText(key))}>
          <Icon name={copied ? 'check' : 'copy'} size={18} />{copied ? tr.common.copied : tr.keys.copy}
        </button>
        {#if copied === false}<p class="notice error" role="alert">{tr.keys.copyFailed}</p>{/if}
        <button class="button" type="button" onclick={() => (showCreated = false)}>{tr.keys.done}</button>
      </div>
    {/if}
  </Sheet>

  <Sheet bind:open={showSelected} title={selected?.name ?? ''}>
    {#if selected}
      {const key = $derived(selected)}
      <div class="stack">
        <p class="meta">{tr.keys.accessOf[key.access]}, {lastUsed(key.lastUsedAt)}.</p>
        <p class="ask">
          {key.device
            ? tr.keys.revokeDevice
            : tr.keys.revokeProgram}
        </p>
        <button class="button danger" type="button" disabled={busy} onclick={() => revoke(key)}>{tr.keys.revoke}</button>
        <button class="button" type="button" onclick={() => (showSelected = false)}>{tr.common.cancel}</button>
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
