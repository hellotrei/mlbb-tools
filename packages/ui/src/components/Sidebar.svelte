<script context="module" lang="ts">
  export type NavIconKey =
    | "home"
    | "meta"
    | "hero-tier"
    | "hero-statistics"
    | "radar"
    | "hero-counter"
    | "draft-master"
    | "tournament";

  export type NavItem = {
    href: string;
    label: string;
    iconKey: NavIconKey;
    matchPrefixes?: string[];
    featured?: boolean;
  };
</script>

<script lang="ts">
  export let items: NavItem[] = [];
  export let mobileItems: NavItem[] = [];
  export let currentPath = "/";

  let collapsed = false;

  const BRAND_MARK_SRC = "/branding/draft-arena-mark.png";

  function isActive(item: NavItem, path: string): boolean {
    if (item.href === "/") return path === "/";
    if (path === item.href) return true;
    if (item.matchPrefixes?.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
      return true;
    }
    return path.startsWith(`${item.href}/`);
  }

  $: desktopList = items;
  $: bottomList = mobileItems.length > 0 ? mobileItems : items.slice(0, 5);
</script>

<!-- Desktop Collapsible Left Rail (>= 1024px) -->
<aside class="sidebar" class:collapsed aria-label="Primary navigation">
  <button
    class="collapse-trigger"
    type="button"
    aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
    aria-expanded={!collapsed}
    on:click={() => { collapsed = !collapsed; }}
  >
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {#if collapsed}
        <polyline points="9 18 15 12 9 6" />
      {:else}
        <polyline points="15 18 9 12 15 6" />
      {/if}
    </svg>
  </button>

  <a class="brand-link" href="/" aria-label="DraftArenaX Home">
    <img class="brand-mark" src={BRAND_MARK_SRC} alt="DraftArenaX" />
    {#if !collapsed}
      <span class="brand-wordmark">DRAFTARENA<span class="brand-x">X</span></span>
    {/if}
  </a>

  <nav class="desktop-nav">
    {#each desktopList as item}
      {@const active = isActive(item, currentPath)}
      <a
        href={item.href}
        class="desktop-link"
        class:active
        class:featured={item.featured}
        title={item.label}
        aria-current={active ? "page" : undefined}
      >
        <span class="nav-svg" aria-hidden="true">
          {#if item.iconKey === "home"}
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
            </svg>
          {:else if item.iconKey === "meta" || item.iconKey === "hero-tier"}
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 22 12 18.56 5.82 22 7 14.14 2 9.27l7.1-1.01z" />
            </svg>
          {:else if item.iconKey === "hero-statistics"}
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="20" x2="18" y2="10" />
              <line x1="12" y1="20" x2="12" y2="4" />
              <line x1="6" y1="20" x2="6" y2="14" />
            </svg>
          {:else if item.iconKey === "radar"}
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 12l5-5" />
              <circle cx="12" cy="12" r="4" />
              <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
            </svg>
          {:else if item.iconKey === "radar"}
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={active ? "2.4" : "1.9"} stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 12l5-5" />
            <circle cx="12" cy="12" r="4" />
            <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
          </svg>
        {:else if item.iconKey === "hero-counter"}
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <path d="M9 12l2 2 4-4" />
            </svg>
          {:else if item.iconKey === "draft-master"}
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="12 2 2 7 12 12 22 7 12 2" />
              <polyline points="2 17 12 22 22 17" />
              <polyline points="2 12 12 17 22 12" />
            </svg>
          {:else}
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
              <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
              <path d="M4 22h16" />
              <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
              <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
              <path d="M18 2H6v7a6 6 0 0 0 12 0V2z" />
            </svg>
          {/if}
        </span>
        {#if !collapsed}
          <span class="nav-label">{item.label}</span>
        {/if}
      </a>
    {/each}
  </nav>

  {#if !collapsed}
    <div class="desktop-footer">
      <slot name="footer" />
    </div>
  {/if}
</aside>

<!-- Mobile Thumb-Zone Bottom Navigation (< 1024px) -->
<nav class="bottom-nav" aria-label="Bottom navigation">
  {#each bottomList as item}
    {@const active = isActive(item, currentPath)}
    <a
      href={item.href}
      class="bottom-link"
      class:active
      class:featured={item.featured}
      aria-current={active ? "page" : undefined}
    >
      <span class="bottom-icon-wrap" aria-hidden="true">
        {#if item.iconKey === "home"}
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={active ? "2.4" : "1.9"} stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
          </svg>
        {:else if item.iconKey === "meta" || item.iconKey === "hero-tier"}
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={active ? "2.4" : "1.9"} stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 22 12 18.56 5.82 22 7 14.14 2 9.27l7.1-1.01z" />
          </svg>
        {:else if item.iconKey === "radar"}
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={active ? "2.4" : "1.9"} stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 12l5-5" />
            <circle cx="12" cy="12" r="4" />
            <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
          </svg>
        {:else if item.iconKey === "hero-counter"}
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={active ? "2.4" : "1.9"} stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="M9 12l2 2 4-4" />
          </svg>
        {:else if item.iconKey === "draft-master"}
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={active ? "2.4" : "2"} stroke-linecap="round" stroke-linejoin="round">
            <polygon points="12 2 2 7 12 12 22 7 12 2" />
            <polyline points="2 17 12 22 22 17" />
            <polyline points="2 12 12 17 22 12" />
          </svg>
        {:else}
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={active ? "2.4" : "1.9"} stroke-linecap="round" stroke-linejoin="round">
            <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
            <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
            <path d="M4 22h16" />
            <path d="M18 2H6v7a6 6 0 0 0 12 0V2z" />
          </svg>
        {/if}
      </span>
      <span class="bottom-label">{item.label}</span>
    </a>
  {/each}
</nav>

<style>
  /* ── Desktop Sidebar ── */
  .sidebar {
    display: flex;
    flex-direction: column;
    width: 236px;
    padding: 18px 14px;
    border-right: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    position: sticky;
    top: 0;
    align-self: start;
    height: 100vh;
    z-index: 40;
    transition: width 180ms ease, padding 180ms ease;
    flex-shrink: 0;
  }

  .sidebar.collapsed {
    width: 72px;
    padding: 18px 10px;
  }

  .collapse-trigger {
    position: absolute;
    right: -13px;
    top: 28px;
    width: 26px;
    height: 26px;
    border-radius: 999px;
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    cursor: pointer;
    z-index: 10;
  }

  .collapse-trigger:hover {
    color: var(--text-primary);
    border-color: var(--border-active);
  }

  .brand-link {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px 18px;
    min-width: 0;
    text-decoration: none;
  }

  .sidebar.collapsed .brand-link {
    justify-content: center;
    padding: 6px 0 18px;
  }

  .brand-mark {
    width: 30px;
    height: 30px;
    object-fit: contain;
    flex-shrink: 0;
  }

  .brand-wordmark {
    font-family: var(--font-display);
    font-size: 1.38rem;
    font-weight: 800;
    letter-spacing: 0.02em;
    color: var(--text-primary);
    line-height: 1;
    white-space: nowrap;
  }

  .brand-x {
    color: var(--accent-gold);
  }

  .desktop-nav {
    display: grid;
    gap: 4px;
    flex: 1;
    align-content: start;
  }

  .desktop-link {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    padding: 0 12px;
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
    font-size: 0.88rem;
    font-weight: 600;
    border: 1px solid transparent;
    transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
    text-decoration: none;
  }

  .sidebar.collapsed .desktop-link {
    justify-content: center;
    padding: 0;
  }

  .desktop-link:hover {
    color: var(--text-primary);
    background: var(--bg-elevated);
  }

  .desktop-link.active {
    color: var(--text-primary);
    background: var(--accent-gold-bg);
    border-color: rgba(245, 184, 65, 0.25);
  }

  .desktop-link.active::before {
    content: "";
    position: absolute;
    left: 0;
    top: 9px;
    bottom: 9px;
    width: 3px;
    border-radius: 0 3px 3px 0;
    background: var(--accent-gold);
  }

  .desktop-link.active .nav-svg {
    color: var(--accent-gold);
  }

  .nav-svg {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .nav-label {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .desktop-footer {
    margin-top: auto;
    padding-top: 14px;
    border-top: 1px solid var(--border-subtle);
  }

  /* ── Mobile Bottom Nav ── */
  .bottom-nav {
    display: none;
  }

  @media (max-width: 1023px) {
    .sidebar {
      display: none;
    }

    .bottom-nav {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      z-index: 90;
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      padding: 4px 4px calc(4px + env(safe-area-inset-bottom));
      min-height: calc(60px + env(safe-area-inset-bottom));
      background: var(--bg-glass);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border-top: 1px solid var(--border-subtle);
    }

    .bottom-link {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 3px;
      min-width: 0;
      min-height: 52px;
      padding: 4px 2px;
      color: var(--text-muted);
      text-decoration: none;
      border-radius: 10px;
      transition: color 140ms ease, background-color 140ms ease;
      position: relative;
    }

    .bottom-link.active {
      color: var(--accent-gold);
    }

    .bottom-icon-wrap {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 28px;
      border-radius: 999px;
      transition: background-color 150ms ease, transform 150ms ease;
    }

    .bottom-link.active .bottom-icon-wrap {
      background: var(--accent-gold-bg);
    }

    .bottom-link.featured .bottom-icon-wrap {
      background: var(--bg-elevated);
      border: 1px solid var(--border-default);
      color: var(--text-primary);
    }

    .bottom-link.featured.active .bottom-icon-wrap {
      background: var(--accent-gold);
      border-color: var(--accent-gold);
      color: #0B0D12;
      box-shadow: 0 4px 14px rgba(245, 184, 65, 0.3);
    }

    .bottom-label {
      font-size: 0.65rem;
      font-weight: 700;
      line-height: 1.1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
    }
  }
</style>
