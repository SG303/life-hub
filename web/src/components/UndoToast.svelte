<script lang="ts">
  import { tr } from '../lib/i18n/index.svelte';
  let {
    id,
    message,
    duration = 5000,
    onundo,
    ondismiss,
  }: {
    id: number;
    message: string;
    duration?: number;
    onundo: () => void | Promise<void>;
    ondismiss: () => void;
  } = $props();

  let undoing = $state(false);

  $effect(() => {
    void id;
    undoing = false;
    const timer = setTimeout(() => ondismiss(), duration);
    return () => clearTimeout(timer);
  });

  async function handleUndo() {
    if (undoing) return;
    undoing = true;
    try {
      await onundo();
    } finally {
      undoing = false;
      ondismiss();
    }
  }
</script>

<div class="undo-toast" role="status" aria-live="polite" data-testid="undo-toast">
  <span class="label">{message}</span>
  <button type="button" disabled={undoing} onclick={handleUndo}>{tr.common.undo}</button>
</div>

<style>
  /* Sits where the floating create button is, so nothing else moves while it shows. */
  .undo-toast {
    position: fixed;
    inset: auto 0.75rem calc(var(--dock-height) + 1rem + env(safe-area-inset-bottom, 0px));
    z-index: 6;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    max-width: 30rem;
    min-height: 3.25rem;
    margin-inline: auto;
    padding: 0.2rem 1rem;
    border-radius: 12px;
    background: var(--fill);
    color: var(--fill-on);
    box-shadow: var(--shadow);
    font-size: 0.875rem;
    animation: toast-in 160ms ease-out;
  }

  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  button {
    flex: none;
    min-height: 2.75rem;
    padding: 0;
    border: 0;
    background: none;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 4px;
    cursor: pointer;
  }

  button:focus-visible {
    outline-color: currentColor;
  }

  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translateY(0.75rem);
    }
  }
</style>
