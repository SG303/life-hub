<script lang="ts">
  import { api, type Task } from '../lib/api';
  import { addDays, nextMonday } from '../lib/dates';
  import { isOverdue, taskMeta } from '../lib/format';
  import { tr } from '../lib/i18n/index.svelte';
  import { askAgent } from '../lib/router.svelte';
  import DueField from './DueField.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import SwipeRow from './SwipeRow.svelte';

  let {
    task,
    today,
    categories = [],
    compact = false,
    swipeOpen = false,
    onswipeopen,
    onswiperight,
    ontoggle,
    onpostpone,
    onchange,
  }: {
    task: Task;
    today: string;
    categories?: string[];
    compact?: boolean;
    swipeOpen?: boolean;
    onswipeopen?: (open: boolean) => void;
    onswiperight?: (task: Task) => void;
    /** Replaces the checkbox's own done toggle, e.g. to offer an undo. */
    ontoggle?: (task: Task) => void;
    /** Moves the due date; offered for open tasks. */
    onpostpone?: (task: Task, dueDate: string) => void;
    onchange: () => void;
  } = $props();

  let editing = $state(false);
  let menuOpen = $state(false);
  let confirmDelete = $state(false);
  let cancelDelete = $state<HTMLButtonElement>();

  // Keep keyboard focus inside the row when the trash button is swapped for the confirmation.
  $effect(() => {
    if (confirmDelete) cancelDelete?.focus();
  });
  let error = $state('');
  let draft = $state({ title: '', note: '', dueDate: '', category: '' });

  const overdue = $derived(!task.done && isOverdue(task.dueDate, today));
  const meta = $derived(taskMeta(task, today, compact));

  const tomorrow = $derived(addDays(today, 1));
  const nextWeek = $derived(nextMonday(today));
  const postponeTo = $derived(
    !onpostpone || task.done
      ? []
      : [
          { label: tr.tasks.tomorrow, menuLabel: tr.tasks.toTomorrow, date: tomorrow },
          // On a Sunday tomorrow already is next week.
          ...(nextWeek === tomorrow ? [] : [{ label: tr.tasks.nextWeek, menuLabel: tr.tasks.toNextWeek, date: nextWeek }]),
        ].filter((choice) => choice.date !== task.dueDate),
  );

  async function run(action: () => Promise<unknown>) {
    error = '';
    try {
      await action();
      onchange();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  /** Closes the action sheet first so the inline form or confirmation is what gets focus. */
  function fromMenu(action: () => void) {
    menuOpen = false;
    action();
  }

  function startEdit() {
    draft = { title: task.title, note: task.note ?? '', dueDate: task.dueDate ?? '', category: task.category ?? '' };
    editing = true;
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    await run(async () => {
      await api.updateTask(task.id, {
        title: draft.title,
        note: draft.note || null,
        dueDate: draft.dueDate || null,
        category: draft.category || null,
      });
      editing = false;
    });
  }
</script>

{#snippet inner()}
  <label class="check">
    <input
      type="checkbox"
      checked={task.done}
      onchange={() => (ontoggle ? ontoggle(task) : void run(() => api.updateTask(task.id, { done: !task.done })))}
    />
    <span class="ring" aria-hidden="true"><Icon name="check" size={16} /></span>
    <span class="visually-hidden">{task.done ? tr.tasks.markOpen(task.title) : tr.tasks.markDone(task.title)}</span>
  </label>

  <div class="body">
    {#if editing}
      <form class="edit" onsubmit={save}>
        <label class="field">{tr.common.title}<input class="input" bind:value={draft.title} required maxlength="200" /></label>
        <DueField bind:value={draft.dueDate} />
        <label class="field">{tr.common.list}<input class="input" bind:value={draft.category} maxlength="60" list="task-categories" /></label>
        <label class="field">{tr.tasks.note}<textarea class="input" bind:value={draft.note} maxlength="4000"></textarea></label>
        <div class="toolbar">
          <button class="button primary" type="submit">{tr.common.save}</button>
          <button class="button quiet" type="button" onclick={() => (editing = false)}>{tr.common.cancel}</button>
        </div>
        <datalist id="task-categories">
          {#each categories as category (category)}<option value={category}></option>{/each}
        </datalist>
      </form>
    {:else}
      <p class="title">{task.title}</p>
      {#if meta.due || meta.rest}
        <p class="meta">{#if meta.due}<span class="due">{meta.due}</span>{/if}{meta.due && meta.rest ? ', ' : ''}{meta.rest}</p>
      {/if}
      {#if task.note && !compact}<p class="note">{task.note}</p>{/if}
    {/if}
    {#if error}<p class="notice error" role="alert">{error}</p>{/if}
  </div>

  {#if confirmDelete}
    <div class="actions">
      <span class="confirm">{tr.tasks.deleteAsk}</span>
      <button class="button danger" type="button" onclick={() => run(() => api.deleteTask(task.id))}>{tr.common.delete}</button>
      <button class="button quiet" type="button" bind:this={cancelDelete} onclick={() => (confirmDelete = false)}>{tr.common.cancel}</button>
    </div>
  {:else if !editing && !compact}
    <button class="icon-button menu" type="button" onclick={() => (menuOpen = true)} aria-label={tr.common.actionsFor(task.title)}>
      <Icon name="more" size={20} />
    </button>
    <Sheet bind:open={menuOpen} title={task.title}>
      <ul class="menu-list">
        {#each postponeTo as choice (choice.date)}
          <li>
            <button type="button" onclick={() => fromMenu(() => onpostpone?.(task, choice.date))}><Icon name="clock" />{choice.menuLabel}</button>
          </li>
        {/each}
        <li>
          <button type="button" onclick={() => fromMenu(() => askAgent('task', task.id))}><Icon name="chat" />{tr.common.askAgent}</button>
        </li>
        <li><button type="button" onclick={() => fromMenu(startEdit)}><Icon name="edit" />{tr.common.edit}</button></li>
        <li>
          <button class="danger" type="button" onclick={() => fromMenu(() => (confirmDelete = true))}><Icon name="trash" />{tr.common.delete}</button>
        </li>
      </ul>
    </Sheet>
  {/if}
{/snippet}

<SwipeRow
  testid="task"
  enabled={!editing && !confirmDelete && !menuOpen}
  open={swipeOpen}
  onopen={onswipeopen}
  right={{
    label: task.done ? tr.tasks.reopen : tr.tasks.done,
    icon: task.done ? 'undo' : 'check',
    onclick: () =>
      onswiperight
        ? onswiperight(task)
        : ontoggle
          ? ontoggle(task)
          : void run(() => api.updateTask(task.id, { done: !task.done })),
  }}
  left={compact
    ? postponeTo.map((choice) => ({ label: choice.label, icon: 'clock', tone: 'neutral', onclick: () => onpostpone?.(task, choice.date) }))
    : [
        { label: tr.common.edit, icon: 'edit', tone: 'neutral', onclick: startEdit },
        { label: tr.common.delete, icon: 'trash', tone: 'danger', onclick: () => (confirmDelete = true) },
      ]}
>
  <div class={['task', { done: task.done, overdue }]}>
    {@render inner()}
  </div>
</SwipeRow>

<style>
  .task {
    display: grid;
    grid-template-columns: 1.65rem minmax(0, 1fr) auto;
    gap: 0 0.95rem;
    padding: 0.6rem var(--gutter);
  }

  .menu {
    align-self: start;
    margin: -0.55rem -0.7rem -0.55rem 0;
  }

  /* The ring is small, its tap area reaches the page edge. */
  .check {
    position: relative;
    display: grid;
    place-items: center;
    width: 1.65rem;
    height: 1.65rem;
    cursor: pointer;
  }

  .check input {
    position: absolute;
    inset: -0.6rem;
    width: 2.85rem;
    height: 2.85rem;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .ring {
    display: grid;
    place-items: center;
    width: 1.65rem;
    height: 1.65rem;
    border: 1.6px solid var(--accent);
    border-radius: 50%;
    color: transparent;
    pointer-events: none;
    transition: background-color 180ms ease;
  }

  .ring :global(svg) {
    stroke-width: 2.6;
  }

  /* Not on touch screens, where the hover would stick to the next task. */
  @media (hover: hover) {
    .task:not(.done) .check:hover .ring {
      background: var(--accent-wash);
    }
  }

  .check input:focus-visible + .ring {
    outline: 2px solid var(--accent);
    outline-offset: 3px;
  }

  .done .ring {
    background: var(--accent);
    color: var(--accent-on);
  }

  .body {
    min-width: 0;
    align-self: center;
  }

  .title {
    margin: 0;
    font-weight: 500;
    line-height: 1.36;
    overflow-wrap: anywhere;
  }

  .done .title {
    color: var(--soft);
    text-decoration: line-through;
    text-decoration-thickness: 1px;
  }

  .meta {
    margin: 0.1rem 0 0;
  }

  .overdue .due {
    color: var(--warn);
    font-weight: 600;
  }

  .note {
    margin: 0.35rem 0 0;
    color: var(--soft);
    font-size: var(--text-s);
    white-space: pre-line;
    overflow-wrap: anywhere;
    max-width: 65ch;
  }

  .actions {
    grid-column: 2 / -1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin-top: 0.4rem;
  }

  .confirm {
    flex-basis: 100%;
    color: var(--soft);
    font-size: var(--text-s);
  }

  .edit {
    display: grid;
    gap: 0.85rem;
    max-width: 40rem;
    padding-bottom: 0.5rem;
  }
</style>
