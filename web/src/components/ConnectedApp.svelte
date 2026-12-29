<script lang="ts">
  import type { AppSettings, AppSettingsPatch } from '../lib/api';

  /** Address and API key of another app under «Mehr → Verbundene Apps». */
  let {
    name,
    description,
    placeholder,
    keyLabel,
    keyHint,
    enabledMessage,
    load,
    update,
    check,
  }: {
    name: string;
    description: string;
    placeholder: string;
    keyLabel: string;
    keyHint: string;
    /** After saving with the connection on: what to expect now. */
    enabledMessage: string;
    load: () => Promise<AppSettings>;
    update: (patch: AppSettingsPatch) => Promise<AppSettings>;
    /** Tests the connection and says what was found. */
    check: (url: string, key?: string) => Promise<string>;
  } = $props();

  let settings = $state<AppSettings>({ enabled: false, url: null, hasKey: false });
  let url = $state('');
  /** Only what is being typed; a stored key never comes back from the server. */
  let key = $state('');
  /** The stored key belongs to the stored address and is dropped with it. */
  const moves = $derived(settings.hasKey && url.trim().replace(/\/+$/, '') !== settings.url);
  let busy = $state(false);
  let message = $state('');
  let error = $state('');

  $effect(() => {
    load().then(
      (s) => {
        settings = s;
        // A slow answer must not overwrite what is already being typed.
        url ||= s.url ?? '';
      },
      () => undefined,
    );
  });

  async function run(action: () => Promise<string>) {
    if (busy) return;
    busy = true;
    message = '';
    error = '';
    try {
      message = await action();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  function save(enabled: boolean) {
    return run(async () => {
      const address = url.trim();
      settings = await update(address ? { url: address, enabled, key: key.trim() || undefined } : { url: null, enabled: false });
      url = settings.url ?? '';
      key = '';
      if (!settings.url) return `${name} ist getrennt.`;
      return settings.enabled ? `Gespeichert. ${enabledMessage}` : `${name} ist ausgeschaltet.`;
    });
  }

  function removeKey() {
    return run(async () => {
      settings = await update({ key: null });
      key = '';
      return 'Schlüssel entfernt.';
    });
  }
</script>

<p class="title">{name}</p>
<p class="meta">{description}</p>
<div class="segments" role="group" aria-label={name}>
  <button type="button" disabled={busy} aria-pressed={settings.enabled} onclick={() => save(true)}>An</button>
  <button type="button" disabled={busy} aria-pressed={!settings.enabled} onclick={() => save(false)}>Aus</button>
</div>
<form
  onsubmit={(e) => {
    e.preventDefault();
    void save(true);
  }}
>
  <label class="field">
    Adresse von {name}
    <input class="input" type="url" bind:value={url} {placeholder} autocapitalize="off" autocomplete="off" spellcheck="false" />
    <span class="meta">Die Adresse, unter der du {name} im Browser öffnest, ohne «/api».</span>
  </label>
  <label class="field key">
    {keyLabel}
    <input
      class="input"
      type="password"
      bind:value={key}
      placeholder={settings.hasKey && !moves ? 'Hinterlegt' : ''}
      maxlength="500"
      autocapitalize="off"
      autocomplete="off"
      spellcheck="false"
    />
    <span class="meta">
      {#if moves}
        Der hinterlegte Schlüssel gilt nur für die bisherige Adresse und wird beim Speichern entfernt.
      {:else if settings.hasKey}
        Zum Ersetzen einen neuen eintragen.
      {:else}
        {keyHint}
      {/if}
    </span>
  </label>
  {#if settings.hasKey && !moves}
    <button class="text-action danger" type="button" disabled={busy} onclick={removeKey}>Schlüssel entfernen</button>
  {/if}
  <div class="actions">
    <button class="button" type="button" disabled={busy || !url.trim()} onclick={() => run(() => check(url.trim(), key.trim() || undefined))}>
      Verbindung prüfen
    </button>
    <button class="button primary" type="submit" disabled={busy}>Speichern</button>
  </div>
</form>
{#if message}<p class="status" role="status">{message}</p>{/if}
{#if error}<p class="notice error" role="alert">{error}</p>{/if}

<style>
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

  form {
    margin-top: 1.1rem;
  }

  .key {
    margin-top: 0.85rem;
  }

  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    margin-top: 0.85rem;
  }

  .actions .button {
    padding-inline: 0.5rem;
  }

  .status {
    margin: 0.65rem 0 0;
    color: var(--soft);
    font-size: var(--text-s);
  }
</style>
