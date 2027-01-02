<script lang="ts">
  import { api } from '../lib/api';
  import { centralProblem } from '../lib/centralSignIn';
  import { tr } from '../lib/i18n/index.svelte';
  import { router } from '../lib/router.svelte';

  /** The second way on the sign-in page. It leaves the page, so the sheet over an open page does not offer it. */
  const problem = centralProblem(router.params.get('oidc'));
  let error = $state<(() => string) | undefined>(problem && (() => tr.central.problems[problem]));
  let busy = $state(false);

  async function start() {
    if (busy) return;
    busy = true;
    error = undefined;
    try {
      const { url } = await api.beginCentralSignIn(router.params.get('ziel') ?? '/');
      window.location.assign(url);
    } catch (e) {
      error = () => (e as Error).message;
      busy = false;
    }
  }
</script>

<!-- Back from the other site, the browser may show this page as it was left. -->
<svelte:window onpageshow={() => (busy = false)} />

<div>
  <button class="button" type="button" disabled={busy} onclick={start}>{tr.central.continue}</button>
  {#if error}<p class="notice error" role="alert">{error()}</p>{/if}
</div>

<style>
  /* Closer to the button above than the fields are to each other. */
  div {
    display: grid;
    gap: 1.1rem;
    margin-top: -0.75rem;
  }

  p {
    margin: 0;
  }
</style>
