<script lang="ts">
  import { onDestroy } from 'svelte';
  import AgentItemRow from '../components/AgentItemRow.svelte';
  import Icon from '../components/Icon.svelte';
  import Sheet from '../components/Sheet.svelte';
  import TaskCreateSheet from '../components/TaskCreateSheet.svelte';
  import TaskItem from '../components/TaskItem.svelte';
  import UndoToast from '../components/UndoToast.svelte';
  import { api, type AgentItem, type Task, type TaskPatch } from '../lib/api';
  import { nextMonday } from '../lib/dates';
  import { tr } from '../lib/i18n/index.svelte';
  import { lastSeen } from '../lib/lastSeen';
  import { router } from '../lib/router.svelte';

  type Status = 'open' | 'done' | 'all';
  const STATUS: Status[] = ['open', 'done', 'all'];
  const statusLabel = (value: Status) => (value === 'all' ? tr.common.all : tr.tasks[value]);

  let status = $state<Status>('open');
  let category = $state('');
  let tasks = $state<Task[]>(lastSeen.tasks?.items ?? []);
  let categories = $state<string[]>(lastSeen.tasks?.categories ?? []);
  let today = $state(lastSeen.tasks?.today ?? new Date().toISOString().slice(0, 10));
  let loaded = $state(lastSeen.tasks !== undefined);
  let error = $state('');
  let creating = $state(false);
  let choosingList = $state(false);
  let openSwipeId = $state<number | null>(null);
  let undo = $state<{ id: number; message: string; onundo: () => Promise<void>; ondismiss?: () => void } | undefined>();
  let undoSeq = 0;
  let agentItems = $state<AgentItem[]>(lastSeen.tasks?.agentItems ?? []);
  let struck = $state<number[]>([]);
  let converting = $state<AgentItem | undefined>();
  let convertOpen = $state(false);
  // A struck entry is deleted only once its Undo toast is gone, so «Rückgängig» needs no restore.
  let pendingStrike: { itemId: number; cancelled: boolean } | undefined;

  const visibleAgent = $derived(agentItems.filter((item) => !struck.includes(item.id)));
  const openAgent = $derived(visibleAgent.filter((item) => item.status === 'open'));
  const closedAgent = $derived(visibleAgent.filter((item) => item.status !== 'open'));

  async function load() {
    const unfiltered = status === 'open' && !category;
    try {
      const [list, cats, agent] = await Promise.all([api.tasks({ status, category }), api.categories(), api.agentItems()]);
      tasks = list.items;
      categories = cats.items;
      agentItems = agent.items;
      today = list.today;
      if (unfiltered) lastSeen.tasks = { items: list.items, categories: cats.items, agentItems: agent.items, today: list.today };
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
    if (lastSeen.tasks) lastSeen.tasks.agentItems = lastSeen.tasks.agentItems.filter((item) => item.id !== pending.itemId);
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
      message: tr.agentList.struck,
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

  /** Saves a change and offers to take it back. */
  async function changeTask(task: Task, patch: TaskPatch, message: string, revert: TaskPatch) {
    void flushStrike();
    openSwipeId = null;
    error = '';
    try {
      await api.updateTask(task.id, patch);
      await load();
      undo = {
        id: ++undoSeq,
        message,
        onundo: async () => {
          try {
            await api.updateTask(task.id, revert);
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

  function toggleDone(task: Task) {
    void changeTask(task, { done: !task.done }, task.done ? tr.tasks.reopened : tr.tasks.completed, { done: task.done });
  }

  function postpone(task: Task, dueDate: string) {
    const message = dueDate === nextMonday(today) ? tr.tasks.movedToMonday : tr.tasks.movedToTomorrow;
    void changeTask(task, { dueDate }, message, { dueDate: task.dueDate });
  }

  function chooseList(value: string) {
    category = value;
    choosingList = false;
  }
</script>

<header class="page-head">
  <h1>{tr.nav.tasks}</h1>
  <div class="icons">
    {#if categories.length}
      <button
        class="icon-button"
        type="button"
        aria-label={tr.tasks.chooseList}
        title={tr.tasks.chooseList}
        aria-pressed={category !== ''}
        onclick={() => (choosingList = true)}
      >
        <Icon name="filter" size={22} />
      </button>
    {/if}
  </div>
</header>

<button class="create" type="button" onclick={() => (creating = true)}><Icon name="plus" size={21} />{tr.tasks.add}</button>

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

<Sheet bind:open={choosingList} title={tr.common.list}>
  <ul class="menu-list">
    {#each ['', ...categories] as option (option)}
      <li>
        <button type="button" aria-pressed={category === option} onclick={() => chooseList(option)}>
          {option || tr.tasks.allLists}
          {#if category === option}<span class="state"><Icon name="check" size={20} /></span>{/if}
        </button>
      </li>
    {/each}
  </ul>
</Sheet>

<div class="tabs" role="group" aria-label={tr.common.status}>
  {#each STATUS as option (option)}
    <button type="button" aria-pressed={status === option} onclick={() => (status = option)}>{statusLabel(option)}</button>
  {/each}
</div>

{#if category}
  <button class="chip active-filter" type="button" aria-label={tr.common.clearFilter(category)} onclick={() => (category = '')}>
    {category}<Icon name="close" size={15} />
  </button>
{/if}

{#if error}<p class="notice error" role="alert">{error}</p>{/if}

{#if tasks.length}
  <ul class="list bleed">
    {#each tasks as task (task.id)}
      <TaskItem
        {task}
        {today}
        {categories}
        swipeOpen={openSwipeId === task.id}
        onswipeopen={(isOpen) => (openSwipeId = isOpen ? task.id : openSwipeId === task.id ? null : openSwipeId)}
        onswiperight={toggleDone}
        onpostpone={postpone}
        onchange={load}
      />
    {/each}
  </ul>
{:else if loaded}
  <p class="empty">
    {status === 'done' ? tr.tasks.noneDone : tr.tasks.noneOpen}
  </p>
{/if}

{#if visibleAgent.length}
  <section class="agent" aria-labelledby="h-agent">
    <div class="section-head"><h2 id="h-agent">{tr.common.agent}</h2></div>
    <p class="meta note">{tr.agentList.intro}</p>
    {#if openAgent.length}
      <ul class="list">
        {#each openAgent as item (item.id)}
          <AgentItemRow {item} {today} onconvert={startConvert} onstrike={strike} />
        {/each}
      </ul>
    {:else}
      <p class="empty">{tr.agentList.empty}</p>
    {/if}
    {#if closedAgent.length}
      <details class="closed">
        <summary>{tr.agentList.closed(closedAgent.length)}</summary>
        <ul class="list">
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
  .active-filter {
    margin-bottom: 0.6rem;
  }

  .note {
    margin: 0 0 0.35rem;
  }

  .closed summary {
    width: fit-content;
    min-height: 2.75rem;
    padding: 0.7rem 0;
    color: var(--soft);
    font-size: 0.875rem;
    cursor: pointer;
  }

  /* Room to scroll the last rows clear of the floating button. */
  @media (max-width: 899px) {
    :global(main):has(.create) {
      padding-bottom: calc(var(--dock-space) + 4rem + env(safe-area-inset-bottom, 0px));
    }
  }
</style>
