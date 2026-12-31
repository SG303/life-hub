<script lang="ts">
  import { tr } from '../lib/i18n/index.svelte';
  import { gate, session } from '../lib/session.svelte';
  import Sheet from './Sheet.svelte';
  import SignInForm from './SignInForm.svelte';

  // Signed in in another tab meanwhile? Then there is nothing to ask.
  const look = () => void gate.lookAgain();
</script>

<svelte:window onfocus={look} />
<svelte:document onvisibilitychange={() => document.visibilityState === 'visible' && look()} />

<!-- Over the open page, so nothing that was typed there is lost. Closing it means «Später». -->
<Sheet bind:open={() => session.asking, (open) => !open && gate.later()} title={tr.session.title}>
  <p class="meta">{tr.session.text}</p>
  <SignInForm username={session.username}>
    <button class="button quiet later" type="button" onclick={() => gate.later()}>{tr.session.later}</button>
  </SignInForm>
</Sheet>

{#if session.expired && !session.asking}
  <div class="bar" role="status" data-testid="signed-out-bar">
    <span>{tr.session.signedOut}</span>
    <button type="button" onclick={() => gate.ask()}>{tr.account.signIn}</button>
  </div>
{/if}

<style>
  .meta {
    margin: 0;
  }

  .button.later {
    margin-top: -0.6rem;
  }

  /* Above the dock like the undo message, but never over the composer: in a chat that fills the
     phone below its header, on wide screens in the top right corner. */
  .bar {
    position: fixed;
    inset: auto 0.75rem calc(var(--dock-height) + 1rem + env(safe-area-inset-bottom, 0px));
    z-index: 7;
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
  }

  @media (max-width: 899px) {
    :global(body:has(.dock.chat-open)) .bar {
      inset: calc(4.5rem + env(safe-area-inset-top, 0px)) 0.75rem auto;
    }
  }

  @media (min-width: 900px) {
    .bar {
      inset: 1rem 1rem auto auto;
      width: 22rem;
    }
  }

  .bar button {
    flex: none;
    min-height: 2.75rem;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 4px;
    cursor: pointer;
  }

  .bar button:focus-visible {
    outline-color: currentColor;
  }
</style>
