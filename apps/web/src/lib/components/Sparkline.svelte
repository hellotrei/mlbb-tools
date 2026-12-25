<script lang="ts">
  export let delta = 0;
  export let width = 54;
  export let height = 18;
  export let mode: "auto" | "up" | "down" | "ban" = "auto";

  $: resolvedMode =
    mode !== "auto"
      ? mode
      : delta > 0.4
        ? "up"
        : delta < -0.4
          ? "down"
          : "flat";

  $: stroke =
    resolvedMode === "up"
      ? "var(--accent-emerald)"
      : resolvedMode === "down"
        ? "var(--accent-crimson)"
        : resolvedMode === "ban"
          ? "var(--accent-gold)"
          : "var(--text-muted)";

  $: points = (() => {
    if (resolvedMode === "up") return "2,15 14,13 24,14 35,8 44,9 52,3";
    if (resolvedMode === "down") return "2,4 14,6 24,5 35,11 44,10 52,15";
    if (resolvedMode === "ban") return "2,14 14,12 24,10 34,9 44,5 52,2";
    return "2,10 14,9 24,11 35,9 44,10 52,9";
  })();
</script>

<svg
  class="spark"
  {width}
  {height}
  viewBox="0 0 54 18"
  fill="none"
  aria-hidden="true"
>
  <polyline
    {points}
    {stroke}
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
</svg>

<style>
  .spark {
    display: block;
    flex-shrink: 0;
  }
</style>
