<script lang="ts">
  import { onMount } from 'svelte';
  import App from './App.svelte';
  import SessionSheet from './components/SessionSheet.svelte';
  import { api } from './lib/api';
  import { returnPath, signInPath } from './lib/returnTo';
  import { router } from './lib/router.svelte';
  import { session } from './lib/session.svelte';
  import Setup from './views/Setup.svelte';
  import SignIn from './views/SignIn.svelte';

  const accountPage = $derived(router.path === '/anmelden' || router.path === '/einrichten');

  onMount(() => {
    api.session().catch(() => {
      // Without an answer the app shows itself that Life Hub cannot be reached.
      session.state = 'unreachable';
    });
  });

  // The address follows what the server says about this browser. The Android app notices a sign-in
  // by the address leaving /anmelden.
  $effect(() => {
    if (session.state === 'setup' && router.path !== '/einrichten') router.go('/einrichten', { replace: true });
    if (session.state === 'signed_out' && router.path !== '/anmelden') {
      router.go(accountPage ? '/anmelden' : signInPath(router.path, window.location.search), { replace: true });
    }
    if (session.state === 'signed_in' && accountPage) {
      const target = returnPath(router.params.get('ziel'), window.location.origin);
      // A file (an attachment opened in its own tab) comes from the server, not from the app.
      if (target.startsWith('/api/')) window.location.replace(target);
      else router.go(target, { replace: true });
    }
  });
</script>

<!-- The account pages stand alone: no dock, and nothing of the app loads behind them. -->
{#if session.state === 'unknown'}
  <!-- One short question to the server; nothing to show yet. -->
{:else if router.path === '/anmelden'}
  <SignIn />
{:else if router.path === '/einrichten'}
  <Setup />
{:else if session.state === 'signed_in' || session.state === 'unreachable'}
  <App />
  <SessionSheet />
{/if}
