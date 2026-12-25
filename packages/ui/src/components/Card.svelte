<script lang="ts">
  export let title = "";
</script>

<section class="card">
  {#if title}
    <h3>{title}</h3>
  {/if}
  <slot />
</section>

<style>
  .card {
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    padding: 14px;
  }

  h3 {
    margin: 0 0 10px;
    font-size: 0.95rem;
    font-weight: 700;
    color: var(--text-primary);
  }
</style>
