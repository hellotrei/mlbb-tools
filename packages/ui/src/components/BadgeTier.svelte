<script lang="ts">
  type Tier = "SS" | "S" | "A" | "B" | "C" | "D";
  export let tier: Tier | string = "D";
  export let size: "xs" | "sm" | "md" = "sm";

  const colorMap: Record<string, string> = {
    SS: "var(--tier-ss, #F5B841)",
    S: "var(--tier-s, #FB923C)",
    A: "var(--tier-a, #2DD4BF)",
    B: "var(--tier-b, #60A5FA)",
    C: "var(--tier-c, #94A3B8)",
    D: "var(--tier-d, #64748B)"
  };

  $: normalized = String(tier || "D").toUpperCase();
  $: accent = colorMap[normalized] ?? colorMap.D;
</script>

<span class="badge size-{size}" style={`--tier:${accent}`}>{normalized}</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-display, "Barlow Condensed", sans-serif);
    font-weight: 800;
    line-height: 1;
    letter-spacing: 0.03em;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, var(--tier), transparent 52%);
    color: var(--tier);
    background: color-mix(in srgb, var(--tier), transparent 84%);
    flex-shrink: 0;
  }

  .size-xs {
    min-width: 22px;
    height: 16px;
    padding: 0 4px;
    font-size: 0.68rem;
  }

  .size-sm {
    min-width: 26px;
    height: 20px;
    padding: 0 6px;
    font-size: 0.78rem;
  }

  .size-md {
    min-width: 34px;
    height: 26px;
    padding: 0 8px;
    font-size: 0.96rem;
    border-radius: 8px;
  }
</style>
