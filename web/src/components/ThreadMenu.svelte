<script lang="ts">
  import { untrack } from 'svelte';
  import { api, type ChatThread, type ThreadPatch } from '../lib/api';
  import { tr } from '../lib/i18n/index.svelte';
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
  const opened = new Date();
  const presets = $derived(snoozePresets(opened));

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
        <Icon name="pin" />{thread.state === 'pinned' ? tr.chat.unpinMenu : tr.chat.pin}
      </button>
    </li>
    {#if thread.state === 'snoozed'}
      <li>
        <button type="button" disabled={busy} onclick={() => update({ snoozedUntil: null })}>
          <Icon name="clock" />{tr.chat.wake}<span class="state">{tr.chat.snoozedUntil(wakeLabel(thread.snoozedUntil!))}</span>
        </button>
      </li>
    {/if}
    <li>
      <button type="button" disabled={busy} onclick={startSnooze}>
        <Icon name="clock" />{thread.state === 'snoozed' ? tr.chat.changeSnooze : tr.chat.snoozeMenu}
      </button>
    </li>
    <li>
      {#if thread.state === 'settled'}
        <button type="button" disabled={busy} onclick={() => update({ settled: false })}><Icon name="undo" />{tr.chat.reactivate}</button>
      {:else}
        <button type="button" disabled={busy} onclick={() => update({ settled: true })}><Icon name="check" />{tr.chat.settle}</button>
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
        <Icon name="refresh" />{tr.chat.autoSettle}
        <span class="state">{thread.autoSettle ? tr.chat.afterDays : tr.chat.never}</span>
      </button>
    </li>
    <li><button type="button" disabled={busy} onclick={startRename}><Icon name="edit" />{tr.chat.rename}</button></li>
    <li>
      <button class="danger" type="button" disabled={busy || thread.pending} onclick={() => (view = 'delete')}>
        <Icon name="trash" />{tr.common.delete}
      </button>
    </li>
  </ul>
{:else if view === 'snooze'}
  <p class="lead">{tr.chat.snoozeIntro}</p>
  <ul class="menu-list">
    {#each presets as preset (preset.until)}
      <li>
        <button type="button" disabled={busy} onclick={() => update({ snoozedUntil: preset.until.toISOString() })}>
          <Icon name="clock" />{preset.label}
        </button>
      </li>
    {/each}
  </ul>
  <form class="form" onsubmit={snoozeCustom}>
    <label class="field">{tr.chat.customTime}<input class="input" type="datetime-local" bind:value={custom} required /></label>
    <div class="toolbar">
      <button class="button primary" type="submit" disabled={busy}>{tr.chat.snooze}</button>
      <button class="button quiet" type="button" onclick={() => (view = 'main')}>{tr.common.back}</button>
    </div>
  </form>
{:else if view === 'rename'}
  <form class="form" onsubmit={rename}>
    <!-- svelte-ignore a11y_autofocus -->
    <label class="field">{tr.common.title}<input class="input" bind:value={title} required maxlength="120" autofocus /></label>
    <div class="toolbar">
      <button class="button primary" type="submit" disabled={busy}>{tr.common.save}</button>
      <button class="button quiet" type="button" onclick={() => (view = 'main')}>{tr.common.back}</button>
    </div>
  </form>
{:else}
  <p class="lead">{tr.chat.deleteAsk(thread.title)}</p>
  <div class="toolbar">
    <button class="button danger" type="button" disabled={busy} onclick={remove}>
      <Icon name="trash" size={18} />{tr.common.delete}
    </button>
    <button class="button quiet" type="button" onclick={() => (view = 'main')}>{tr.common.cancel}</button>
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
