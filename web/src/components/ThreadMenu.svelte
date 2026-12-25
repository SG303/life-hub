<script lang="ts">
  import { untrack } from 'svelte';
  import { api, type ChatThread, type ThreadPatch } from '../lib/api';
  import { localInputValue, snoozePresets, wakeLabel } from '../lib/snooze';
  import Icon from './Icon.svelte';

  /** Actions for one chat: pin, snooze, settle, auto-settle, rename, delete. Lives inside a Sheet. */
  let {
    thread,
    initialView = 'main',
    onchanged,
    ondeleted,
  }: {
    thread: ChatThread;
    initialView?: 'main' | 'snooze';
    onchanged: (thread: ChatThread) => void;
    ondeleted: (thread: ChatThread) => void;
  } = $props();

  let view = $state<'main' | 'snooze' | 'rename' | 'delete'>(untrack(() => initialView));
  let title = $state('');
  let custom = $state(localInputValue(new Date(Date.now() + 24 * 60 * 60 * 1000)));
  let busy = $state(false);
  let error = $state('');
  const presets = snoozePresets();

  async function run(action: () => Promise<void>) {
    busy = true;
    error = '';
    try {
      await action();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  const update = (patch: ThreadPatch) => run(async () => onchanged(await api.updateThread(thread.id, patch)));

  function snoozeCustom(event: SubmitEvent) {
    event.preventDefault();
    const until = new Date(custom);
    if (Number.isNaN(until.getTime())) return;
    void update({ snoozedUntil: until.toISOString() });
  }

  function rename(event: SubmitEvent) {
    event.preventDefault();
    void update({ title });
  }

  function remove() {
    void run(async () => {
      await api.deleteThread(thread.id);
      ondeleted(thread);
    });
  }

  function startRename() {
    title = thread.title;
    view = 'rename';
  }

  function startSnooze() {
    custom = localInputValue(new Date(Date.now() + 24 * 60 * 60 * 1000));
    view = 'snooze';
  }
</script>

{#if view === 'main'}
  <ul class="menu-list">
    <li>
      <button type="button" disabled={busy} onclick={() => update({ pinned: thread.state !== 'pinned' })}>
        <Icon name="pin" />{thread.state === 'pinned' ? 'Nicht mehr anheften' : 'Anheften'}
      </button>
    </li>
    {#if thread.state === 'snoozed'}
      <li>
        <button type="button" disabled={busy} onclick={() => update({ snoozedUntil: null })}>
          <Icon name="clock" />Aufwecken<span class="state">schlummert bis {wakeLabel(thread.snoozedUntil!)}</span>
        </button>
      </li>
    {/if}
    <li>
      <button type="button" disabled={busy} onclick={startSnooze}>
        <Icon name="clock" />{thread.state === 'snoozed' ? 'Schlummerzeit ändern …' : 'Schlummern …'}
      </button>
    </li>
    <li>
      {#if thread.state === 'settled'}
        <button type="button" disabled={busy} onclick={() => update({ settled: false })}><Icon name="undo" />Wieder aktivieren</button>
      {:else}
        <button type="button" disabled={busy} onclick={() => update({ settled: true })}><Icon name="check" />Erledigt</button>
      {/if}
    </li>
    <li>
      <button
        type="button"
        role="switch"
        aria-checked={thread.autoSettle}
        disabled={busy}
        onclick={() => update({ autoSettle: !thread.autoSettle })}
      >
        <Icon name="refresh" />Automatisch erledigen
        <span class="state">{thread.autoSettle ? 'nach 7 Tagen' : 'nie'}</span>
      </button>
    </li>
    <li><button type="button" disabled={busy} onclick={startRename}><Icon name="edit" />Umbenennen</button></li>
    <li>
      <button class="danger" type="button" disabled={busy || thread.pending} onclick={() => (view = 'delete')}>
        <Icon name="trash" />Löschen
      </button>
    </li>
  </ul>
{:else if view === 'snooze'}
  <p class="lead">Der Chat verschwindet aus «Aktiv» und kommt zur gewählten Zeit zurück.</p>
  <ul class="menu-list">
    {#each presets as preset (preset.label)}
      <li>
        <button type="button" disabled={busy} onclick={() => update({ snoozedUntil: preset.until.toISOString() })}>
          <Icon name="clock" />{preset.label}
        </button>
      </li>
    {/each}
  </ul>
  <form class="form" onsubmit={snoozeCustom}>
    <label class="field">Eigene Zeit<input class="input" type="datetime-local" bind:value={custom} required /></label>
    <div class="toolbar">
      <button class="button primary" type="submit" disabled={busy}>Schlummern</button>
      <button class="button quiet" type="button" onclick={() => (view = 'main')}>Zurück</button>
    </div>
  </form>
{:else if view === 'rename'}
  <form class="form" onsubmit={rename}>
    <!-- svelte-ignore a11y_autofocus -->
    <label class="field">Titel<input class="input" bind:value={title} required maxlength="120" autofocus /></label>
    <div class="toolbar">
      <button class="button primary" type="submit" disabled={busy}>Speichern</button>
      <button class="button quiet" type="button" onclick={() => (view = 'main')}>Zurück</button>
    </div>
  </form>
{:else}
  <p class="lead">Chat «{thread.title}» mit allen Nachrichten löschen?</p>
  <div class="toolbar">
    <button class="button danger" type="button" disabled={busy} onclick={remove}>
      <Icon name="trash" size={18} />Löschen
    </button>
    <button class="button quiet" type="button" onclick={() => (view = 'main')}>Abbrechen</button>
  </div>
{/if}

{#if error}<p class="notice error" role="alert">{error}</p>{/if}

<style>
  .lead {
    margin: 0 0 0.75rem;
    color: var(--soft);
  }

  .form {
    display: grid;
    gap: 0.85rem;
    margin-top: 0.75rem;
  }

  .notice {
    margin: 0.75rem 0 0;
  }
</style>
