<script lang="ts">
  import { dueChoices, localToday } from '../lib/dates';
  import { tr } from '../lib/i18n/index.svelte';

  /** Due date: one tap for the usual days, the calendar for everything else. */
  let { value = $bindable('') }: { value?: string } = $props();

  const today = localToday();
  const choices = $derived(dueChoices(today));
</script>

<div class="due">
  <label class="field">{tr.tasks.due}<input class="input" type="date" bind:value name="dueDate" /></label>
  <div class="chips" role="group" aria-label={tr.tasks.quickDue}>
    {#each choices as choice (choice.date)}
      <button
        class="chip"
        type="button"
        aria-pressed={value === choice.date}
        onclick={() => (value = value === choice.date ? '' : choice.date)}
      >
        {choice.label}
      </button>
    {/each}
  </div>
</div>

<style>
  .due {
    display: grid;
    gap: 0.5rem;
    align-content: start;
  }
</style>
