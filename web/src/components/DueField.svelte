<script lang="ts">
  import { dueChoices, localToday } from '../lib/dates';

  /** Due date: one tap for the usual days, the calendar for everything else. */
  let { value = $bindable('') }: { value?: string } = $props();

  const choices = dueChoices(localToday());
</script>

<div class="due">
  <label class="field">Fällig<input class="input" type="date" bind:value name="dueDate" /></label>
  <div class="chips" role="group" aria-label="Schnellwahl Datum">
    {#each choices as choice (choice.label)}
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
