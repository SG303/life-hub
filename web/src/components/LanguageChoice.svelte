<script lang="ts">
  import { language, LANGUAGES, setLanguage, tr } from '../lib/i18n/index.svelte';

  /** Language of this device. Each one stands under its own name, so it can be found without knowing the current one. */
</script>

<div class="segments" role="group" aria-label={tr.language.title}>
  {#each LANGUAGES as option (option.value)}
    <button type="button" lang={option.value} aria-pressed={language() === option.value} onclick={() => setLanguage(option.value)}>
      {option.label}
    </button>
  {/each}
</div>
