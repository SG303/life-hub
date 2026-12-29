<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  /** Label, input, hint and error of one field in the account forms. */
  let {
    label,
    hint,
    error,
    value = $bindable(''),
    ...rest
  }: { label: string; hint?: string; error?: string; value?: string } & Omit<HTMLInputAttributes, 'value'> = $props();

  const id = $props.id();
  let input = $state<HTMLInputElement>();

  // The field with the error gets the focus, so it can be corrected right away.
  $effect(() => {
    if (error) input?.focus();
  });
</script>

<div class="field">
  <label for={id}>{label}</label>
  <input
    bind:this={input}
    bind:value
    {id}
    class="input"
    required
    aria-invalid={error ? 'true' : undefined}
    aria-describedby={error || hint ? `${id}-note` : undefined}
    {...rest}
  />
  {#if error}
    <p class="problem" id="{id}-note" role="alert">{error}</p>
  {:else if hint}
    <p id="{id}-note">{hint}</p>
  {/if}
</div>

<style>
  p {
    margin: 0;
  }

  .input {
    border-color: var(--line-strong);
  }

  .input:focus {
    border-color: var(--accent);
  }

  .problem {
    color: var(--warn);
    font-weight: 600;
  }
</style>
