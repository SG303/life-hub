<script lang="ts">
  import { onDestroy } from 'svelte';
  import AgentItemRow from '../components/AgentItemRow.svelte';
  import Icon from '../components/Icon.svelte';
  import TaskCreateSheet from '../components/TaskCreateSheet.svelte';
  import TaskItem from '../components/TaskItem.svelte';
  import UndoToast from '../components/UndoToast.svelte';
  import { api, type AgentItem, type Task, type TaskPatch } from '../lib/api';
  import { router } from '../lib/router.svelte';

  type Status = 'open' | 'done' | 'all';
  const STATUS: { value: Status; label: string }[] = [
    { value: 'open', label: 'Offen' },
    { value: 'done', label: 'Erledigt' },
    { value: 'all', label: 'Alle' },
  ];

  let status = $state<Status>('open');
  let category = $state('');
  let tasks = $state<Task[]>([]);
  let categories = $state<string[]>([]);
  let today = $state(new Date().toISOString().slice(0, 10));
  let loaded = $state(false);
  let error = $state('');
  let creating = $state(false);
  let openSwipeId = $state<number | null>(null);
  let undo = $state<{ id: number; message: string; onundo: () => Promise<void>; ondismiss?: () => void } | undefined>();
  let undoSeq = 0;
  let agentItems = $state<AgentItem[]>([]);
  let struck = $state<number[]>([]);
  let converting = $state<AgentItem | undefined>();
  let convertOpen = $state(false);
  // A struck entry is deleted only once its Undo toast is gone, so «Rückgängig» needs no restore.
  let pendingStrike: { itemId: number; cancelled: boolean } | undefined;

  const visibleAgent = $derived(agentItems.filter((item) => !struck.includes(item.id)));
  const openAgent = $derived(visibleAgent.filter((item) => item.status === 'open'));
  const closedAgent = $derived(visibleAgent.filter((item) => item.status !== 'open'));

  async function load() {
    try {
      const [list, cats, agent] = await Promise.all([api.tasks({ status, category }), api.categories(), api.agentItems()]);
      tasks = list.items;
      categories = cats.items;
      agentItems = agent.items;
      today = list.today;
      if (category && !categories.includes(category)) category = '';
      error = '';
    } catch (e) {
      error = (e as Error).message;
    } finally {
      loaded = true;
    }
  }

  $effect(() => {
    void status;
    void category;
    openSwipeId = null;
    void flushStrike();
    undo = undefined;
    void load();
  });

  onDestroy(() => void flushStrike());

  async function flushStrike() {
    const pending = pendingStrike;
    pendingStrike = undefined;
    if (!pending || pending.cancelled) return;
    try {
      await api.deleteAgentItem(pending.itemId);
    } catch (e) {
      error = (e as Error).message;
    }
    struck = struck.filter((id) => id !== pending.itemId);
    agentItems = agentItems.filter((item) => item.id !== pending.itemId);
  }

  function strike(item: AgentItem) {
    void flushStrike();
    const pending = { itemId: item.id, cancelled: false };
    pendingStrike = pending;
    struck = [...struck, item.id];
    undo = {
      id: ++undoSeq,
      message: 'Eintrag gestrichen',
      onundo: async () => {
        pending.cancelled = true;
        struck = struck.filter((id) => id !== item.id);
      },
      ondismiss: () => void flushStrike(),
    };
  }

  function startConvert(item: AgentItem) {
    converting = item;
    convertOpen = true;
  }

  async function convert(task: TaskPatch): Promise<Task> {
    return (await api.convertAgentItem(converting!.id, task)).task;
  }

  // «Neue Aufgabe» from the home-screen shortcut: open the form once, then drop the flag
  // so a reload or «Zurück» does not open it again.
  if (router.params.has('neu')) {
    creating = true;
    router.go('/aufgaben', { replace: true });
  }

  async function swipeToggleDone(task: Task) {
    void flushStrike();
    openSwipeId = null;
    error = '';
    const targetDone = !task.done;
    try {
      await api.updateTask(task.id, { done: targetDone });
      await load();
      const token = ++undoSeq;
      undo = {
        id: token,
        message: targetDone ? 'Aufgabe erledigt' : 'Aufgabe wieder geöffnet',
        onundo: async () => {
          try {
            await api.updateTask(task.id, { done: !targetDone });
            await load();
          } catch (e) {
            error = (e as Error).message;
          }
        },
      };
    } catch (e) {
      error = (e as Error).message;
    }
  }
</script>

<header class="page-head">
  <h1>Aufgaben</h1>
  <button class="button primary small" type="button" onclick={() => (creating = true)}><Icon name="plus" size={16} />Neue Aufgabe</button>
</header>

<TaskCreateSheet bind:open={creating} {categories} keepCategory oncreated={load} />
<TaskCreateSheet
  bind:open={convertOpen}
  {categories}
  initial={converting
    ? { title: converting.title, note: converting.note ?? undefined, dueDate: converting.followUpDate ?? undefined }
    : undefined}
  create={convert}
  oncreated={load}
/>

<div class="toolbar filters">
  <div class="segments" role="group" aria-label="Status">
    {#each STATUS as option (option.value)}
      <button type="button" aria-pressed={status === option.value} onclick={() => (status = option.value)}>{option.label}</button>
    {/each}
  </div>
  {#if categories.length}
    <label class="visually-hidden" for="category-filter">Liste</label>
    <select id="category-filter" class="input select" bind:value={category}>
      <option value="">Alle Listen</option>
      {#each categories as c (c)}<option value={c}>{c}</option>{/each}
    </select>
  {/if}
</div>

{#if error}<p class="notice error" role="alert">{error}</p>{/if}

{#if tasks.length}
  <ul class="sheet swipe-list">
    {#each tasks as task (task.id)}
      <TaskItem
        {task}
        {today}
        {categories}
        swipeOpen={openSwipeId === task.id}
        onswipeopen={(isOpen) => (openSwipeId = isOpen ? task.id : openSwipeId === task.id ? null : openSwipeId)}
        onswiperight={swipeToggleDone}
        onchange={load}
      />
    {/each}
  </ul>
{:else if loaded}
  <p class="empty">
    {status === 'done' ? 'Noch nichts erledigt.' : 'Keine offenen Aufgaben. Mit «Neue Aufgabe» eine erfassen.'}
  </p>
{/if}

{#if visibleAgent.length}
  <section class="agent" aria-labelledby="h-agent">
    <div class="agent-head">
      <h2 id="h-agent">Agent</h2>
      <p class="meta">Was sich der Agent für dich merkt</p>
    </div>
    {#if openAgent.length}
      <ul class="sheet">
        {#each openAgent as item (item.id)}
          <AgentItemRow {item} {today} onconvert={startConvert} onstrike={strike} />
        {/each}
      </ul>
    {:else}
      <p class="empty">Gerade nichts offen.</p>
    {/if}
    {#if closedAgent.length}
      <details class="closed">
        <summary>Abgeschlossen ({closedAgent.length})</summary>
        <ul class="sheet">
          {#each closedAgent as item (item.id)}
            <AgentItemRow {item} {today} onconvert={startConvert} onstrike={strike} />
          {/each}
        </ul>
      </details>
    {/if}
  </section>
{/if}

{#if undo}
  <UndoToast
    id={undo.id}
    message={undo.message}
    onundo={undo.onundo}
    ondismiss={() => {
      undo?.ondismiss?.();
      undo = undefined;
    }}
  />
{/if}

<style>
  .filters {
    margin-bottom: 0.5rem;
  }

  .agent {
    margin-top: 2rem;
  }

  .agent-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.75rem;
    margin: 0 0 0.6rem 0.25rem;
  }

  .agent-head h2,
  .agent-head p {
    margin: 0;
  }

  .closed {
    margin-top: 0.75rem;
  }

  .closed summary {
    width: fit-content;
    min-height: 2.75rem;
    padding: 0.6rem 0.25rem;
    color: var(--soft);
    font-weight: 600;
    cursor: pointer;
  }

  .select {
    width: auto;
    min-height: 2.5rem;
    border-radius: 999px;
  }
</style>
