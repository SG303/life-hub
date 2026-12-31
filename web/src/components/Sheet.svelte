<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import { tr } from '../lib/i18n/index.svelte';

  /** Modal window: a bottom sheet on phones, a centred card on wide screens. */
  let {
    open = $bindable(false),
    title,
    children,
  }: { open?: boolean; title: string; children: Snippet } = $props();

  /** Still in the page: from opening until the dialog has closed and given the focus back. */
  let shown = $state(false);
  let dialog = $state<HTMLDialogElement>();
  let closeButton = $state<HTMLButtonElement>();
  const id = $props.id();

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      shown = true;
      dialog.showModal();
      // Without a field to type into, focus the sheet itself rather than ringing the close button.
      if (document.activeElement === closeButton) dialog.focus();
    }
    if (!open && dialog.open) dialog.close();
  });

  function closed() {
    open = false;
    shown = false;
  }

  function backdrop(event: MouseEvent) {
    // A click on the dialog element itself (not its content) is a click on the backdrop.
    if (event.target === dialog) open = false;
  }
</script>

<!-- Long lists have a sheet per row, so a closed one costs nothing: it is not in the page at all. -->
{#if open || shown}
  <dialog bind:this={dialog} tabindex="-1" aria-labelledby={id} onclose={closed} onclick={backdrop}>
    <div class="panel">
      <header>
        <h2 {id}>{title}</h2>
        <button bind:this={closeButton} class="icon-button close" type="button" onclick={() => (open = false)} aria-label={tr.common.close}>
          <Icon name="close" size={20} />
        </button>
      </header>
      {#if open}{@render children()}{/if}
    </div>
  </dialog>
{/if}

<style>
  dialog {
    width: 100%;
    max-width: 100%;
    max-height: calc(100dvh - 2rem);
    margin: auto auto 0;
    padding: 0;
    border: 0;
    border-top: 1px solid var(--line);
    border-radius: var(--radius-l) var(--radius-l) 0 0;
    background: var(--surface);
    color: var(--ink);
  }

  dialog:focus {
    outline: none;
  }

  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }

  dialog[open] {
    animation: rise 180ms ease-out;
  }

  .panel {
    padding: 0.9rem var(--gutter) calc(1.25rem + env(safe-area-inset-bottom, 0px));
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 0.6rem;
  }

  h2 {
    min-width: 0;
    font-size: 1.125rem;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .close {
    margin-right: -0.7rem;
  }

  @keyframes rise {
    from {
      transform: translateY(1.5rem);
      opacity: 0;
    }
  }

  @media (min-width: 640px) {
    dialog {
      max-width: 32rem;
      margin: auto;
      border-radius: var(--radius-l);
    }

    .panel {
      padding: 1.25rem 1.5rem 1.5rem;
    }
  }
</style>
