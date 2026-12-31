<script lang="ts">
  import { untrack } from 'svelte';
  import { api, type Task, type TaskPatch } from '../lib/api';
  import { tr } from '../lib/i18n/index.svelte';
  import DueField from './DueField.svelte';
  import Sheet from './Sheet.svelte';

  export interface TaskDraft {
    title?: string;
    dueDate?: string;
    category?: string;
    note?: string;
  }

  let {
    open = $bindable(false),
    categories = [],
    initial,
    keepCategory = false,
    create = api.createTask,
    oncreated,
  }: {
    open?: boolean;
    categories?: string[];
    initial?: TaskDraft;
    keepCategory?: boolean;
    /** Saves the task; defaults to a plain create (converting an agent entry passes its own). */
    create?: (task: TaskPatch) => Promise<Task>;
    oncreated: (task: Task) => void | Promise<void>;
  } = $props();

  let draft = $state({ title: '', dueDate: '', category: '', note: '' });
  let lastCategory = '';
  let saving = $state(false);
  let createError = $state('');

  $effect(() => {
    if (!open) return;
    const seed = untrack(() => initial);
    const keep = untrack(() => keepCategory);
    createError = '';
    draft = {
      title: seed?.title ?? '',
      dueDate: seed?.dueDate ?? '',
      category: seed?.category ?? (keep ? lastCategory : ''),
      note: seed?.note ?? '',
    };
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    saving = true;
    createError = '';
    try {
      const created = await create({
        title: draft.title,
        dueDate: draft.dueDate || null,
        category: draft.category || null,
        note: draft.note || null,
      });
      lastCategory = draft.category;
      await oncreated(created);
      open = false;
    } catch (e) {
      createError = (e as Error).message;
    } finally {
      saving = false;
    }
  }
</script>

<Sheet bind:open title={tr.tasks.add}>
  <form class="form" onsubmit={submit} aria-label={tr.tasks.add}>
    <label class="field">
      {tr.common.title}
      <!-- svelte-ignore a11y_autofocus -->
      <input class="input" bind:value={draft.title} required maxlength="200" autocomplete="off" name="title" autofocus />
    </label>
    <DueField bind:value={draft.dueDate} />
    <label class="field">{tr.common.list}<input class="input" bind:value={draft.category} maxlength="60" list="new-task-categories" name="category" /></label>
    <label class="field">{tr.tasks.noteOptional}<textarea class="input" bind:value={draft.note} maxlength="4000" name="note"></textarea></label>
    <datalist id="new-task-categories">
      {#each categories as c (c)}<option value={c}></option>{/each}
    </datalist>
    {#if createError}<p class="notice error" role="alert">{createError}</p>{/if}
    <button class="button primary" type="submit" disabled={saving}>{tr.tasks.submit}</button>
  </form>
</Sheet>

<style>
  .form {
    display: grid;
    gap: 0.85rem;
  }

  .form .notice {
    margin: 0;
  }
</style>
