<script lang="ts">
  import App from './App.svelte';
  import { router } from './lib/router.svelte';
  import Setup from './views/Setup.svelte';
  import SignIn from './views/SignIn.svelte';
</script>

<!-- The account pages stand alone: no dock, and nothing of the app loads behind them. -->
{#if router.path === '/anmelden'}
  <SignIn />
{:else if router.path === '/einrichten'}
  <Setup />
{:else}
  <App />
{/if}
