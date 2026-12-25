<script lang="ts">
  export let imageKey = "";
  export let name = "Hero";
  export let size = 36;
  export let rounded: "sm" | "md" | "full" = "md";

  let imageError = false;
  let previousImageKey = "";

  $: if (imageKey !== previousImageKey) {
    previousImageKey = imageKey;
    imageError = false;
  }

  $: radiusValue =
    rounded === "full" ? "9999px" : rounded === "sm" ? "8px" : size >= 48 ? "12px" : "10px";
</script>

<div
  class="avatar"
  style={`width:${size}px;height:${size}px;border-radius:${radiusValue}`}
>
  {#if imageKey && !imageError}
    <img src={imageKey} alt={name} loading="lazy" decoding="async" on:error={() => (imageError = true)} />
  {:else}
    <span>{name.slice(0, 1).toUpperCase()}</span>
  {/if}
</div>

<style>
  .avatar {
    overflow: hidden;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
  }

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  span {
    color: var(--text-secondary);
    font-family: var(--font-display, "Barlow Condensed", sans-serif);
    font-weight: 800;
    font-size: 1rem;
  }
</style>
