<script lang="ts">
  import { invoke } from '@tauri-apps/api/core'

  let eventName = 'kickoff'
  let status = ''

  async function addEvent() {
    try {
      await invoke('add_event', { name: eventName, value: null })
      status = `Evento "${eventName}" guardado en la base local.`
    } catch (err) {
      status = `Error: ${err}`
    }
  }
</script>

<main>
  <h1>Tobby Analytics</h1>
  <p>Scaffold inicial: esto llama al comando <code>add_event</code> en Rust, que escribe en SQLite via <code>core-db</code>.</p>

  <input bind:value={eventName} placeholder="nombre del evento" />
  <button on:click={addEvent}>Guardar evento</button>

  {#if status}
    <p>{status}</p>
  {/if}
</main>

<style>
  main {
    max-width: 480px;
    margin: 4rem auto;
    font-family: system-ui, sans-serif;
    text-align: center;
  }
  input {
    margin-right: 0.5rem;
    padding: 0.4rem 0.6rem;
  }
  button {
    padding: 0.4rem 0.8rem;
  }
</style>
