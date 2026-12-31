<script lang="ts">
  import type { Snippet } from 'svelte';
  import LanguageChoice from './LanguageChoice.svelte';

  /** Page without the dock: signing in and creating the account. */
  let { title, intro, children }: { title: string; intro?: string; children: Snippet } = $props();
</script>

<svelte:head><title>{title} – Life Hub</title></svelte:head>

<main id="inhalt">
  <p class="brand"><img src="/icons/icon.svg" alt="" width="40" height="40" />Life Hub</p>
  <h1>{title}</h1>
  {#if intro}<p class="intro">{intro}</p>{/if}
  {@render children()}
  <div class="language"><LanguageChoice /></div>
</main>

<style>
  main {
    max-width: 26rem;
    margin: 0 auto;
    padding: calc(clamp(2rem, 11dvh, 8rem) + env(safe-area-inset-top, 0px)) var(--gutter)
      calc(2rem + env(safe-area-inset-bottom, 0px));
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin: 0 0 2.4rem;
    font-size: var(--text-row);
    font-weight: 600;
    letter-spacing: -0.045em;
  }

  .brand img {
    border-radius: var(--radius-m);
  }

  .intro {
    margin: 0.8rem 0 0;
    color: var(--soft);
  }

  .language {
    margin-top: 2.4rem;
  }
</style>
