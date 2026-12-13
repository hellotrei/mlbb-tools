<script lang="ts">
  import { browser } from "$app/environment";
  import { page } from "$app/stores";
  import { onMount, tick } from "svelte";
  import {
    buildRolePoolMap,
    DRAFT_LANES,
    evaluateDraftFeasibility,
    type DraftFeasibilityResult,
    type DraftLane
  } from "@mlbb/shared";
  import { HeroAvatar, Skeleton } from "@mlbb/ui";
  import HeroBuildPanel from "$lib/components/HeroBuildPanel.svelte";
  import { apiUrl } from "$lib/api";
  import { comfortPool, hydrateComfortPool, toggleComfortHero } from "$lib/comfort-pool";
  import { getDraftCache, setDraftCache } from "$lib/draft-cache";
  import { LANES, ROLES, heroRoles, laneLabel, roleLabel } from "$lib/options";
  import { tournamentEngineConfig, tournamentEngineStatusTag, TOURNAMENT_ENGINE_LIST } from "$lib/tournament-engines";
  import {
    engine,
    communityStatus,
    m7Status,
    mplIdStatus,
    mplPhStatus,
    msc2026Status,
    mplIdS18Status,
    mplPhS18Status,
    mct2026Status,
    type RecommendationEngine,
    type TournamentEngineStatus
  } from "$lib/stores/engine";

  type Hero = {
    mlid: number;
    name: string;
    imageKey: string;
    rolePrimary: string;
    roleSecondary?: string | null;
    lanes: string[];
  };

  type DraftMode = "ranked" | "tournament" | "custom";
  type PickOrder = "first" | "second";
  type MastermindFilter = "recommended" | "meta" | "counter";

  type DraftAction = {
    type: "pick" | "ban";
    side: "ally" | "enemy";
    count: number;
    text: string;
  };

  type RecommendationBreakdown = {
    counterImpact?: number;
    tierPower?: number;
    laneCoverage?: number;
    flexValue?: number;
    feasibilityGain?: number;
    denyValue?: number;
    synergyValue?: number;
    denialValue?: number;
    protectionValue?: number;
    communitySignal?: number;
  };

  type RecommendationPreview = {
    winProbDelta: number;
    projectedWinProb: number;
    fillsLane?: string | null;
    damageFix?: boolean;
  };

  type RecommendationRow = {
    mlid: number;
    score: number;
    reasons?: string[];
    tier?: string;
    pickPhase?: "meta" | "flex" | "counter";
    breakdown?: RecommendationBreakdown;
    preview?: RecommendationPreview | null;
  };

  type AnalyzePayload = {
    recommendedPicks: RecommendationRow[];
    recommendedBans: RecommendationRow[];
    recommendedMetaPicks?: RecommendationRow[];
    recommendedCounterPicks?: RecommendationRow[];
    notes?: string[];
    archetype?: { primary: string; confidence: number; secondary: string | null } | null;
    draftProbability?: { allyWinProb: number; enemyWinProb: number; confidence: number } | null;
  };

  type FeasibilityPayload = {
    ally: DraftFeasibilityResult;
    enemy: DraftFeasibilityResult;
  };

  type MatchupResult = {
    verdict: string;
    allyScore: number;
    enemyScore: number;
    allyWinProb: number;
    enemyWinProb: number;
    confidence?: number;
    components: {
      allyTierPower: number;
      enemyTierPower: number;
      allyCounterEdge: number;
      enemyCounterEdge: number;
    };
    details?: {
      ally: {
        coveredLanes: DraftLane[];
        missingLanes: DraftLane[];
        topCounterPairs: Array<{ counterMlid: number; enemyMlid: number; score: number }>;
        tierCounts: Record<string, number>;
      };
      enemy: {
        coveredLanes: DraftLane[];
        missingLanes: DraftLane[];
        topCounterPairs: Array<{ counterMlid: number; enemyMlid: number; score: number }>;
        tierCounts: Record<string, number>;
      };
      keyFactors: string[];
    };
  };

  type DraftHistoryEntry = {
    turnIndex: number;
    actionProgress: number;
    allySlotMlids: Array<number | null>;
    enemySlotMlids: Array<number | null>;
    allyBans: number[];
    enemyBans: number[];
  };

  type HeroActionState = {
    disabled: boolean;
    reason: string | null;
    tag: string | null;
  };

  export let data: {
    heroes: Hero[];
  };

  const ROLE_ICON_PATHS: Record<string, string> = {
    tank: "/filters/tank.webp",
    fighter: "/filters/fighter.webp",
    assassin: "/filters/assassin.webp",
    mage: "/filters/mage.webp",
    marksman: "/filters/marksman.webp",
    support: "/filters/support.webp"
  };

  const LANE_ICON_PATHS: Record<string, string> = {
    gold: "/filters/gold.webp",
    exp: "/filters/exp.webp",
    mid: "/filters/mid.webp",
    roam: "/filters/roam.webp",
    jungle: "/filters/jungle.webp"
  };

  const SHORT_LANE: Record<string, string> = {
    exp: "EXP",
    jungle: "JGL",
    mid: "MID",
    gold: "GLD",
    roam: "ROM"
  };

  const MODE_META: Array<{ id: DraftMode; label: string; desc: string }> = [
    { id: "ranked", label: "Ranked", desc: "10 Bans" },
    { id: "tournament", label: "Tournament", desc: "Pro 5v5" },
    { id: "custom", label: "Custom", desc: "5-Ban Pro" }
  ];

  const ANALYZE_CACHE_TTL_MS = 45_000;
  const MATCHUP_CACHE_TTL_MS = 45_000;

  const RANKED_PICK_SEQUENCE: DraftAction[] = [
    { type: "pick", side: "ally", count: 1, text: "Ally pick 1 hero" },
    { type: "pick", side: "enemy", count: 2, text: "Enemy pick 2 heroes" },
    { type: "pick", side: "ally", count: 2, text: "Ally pick 2 heroes" },
    { type: "pick", side: "enemy", count: 2, text: "Enemy pick 2 heroes" },
    { type: "pick", side: "ally", count: 2, text: "Ally pick 2 heroes" },
    { type: "pick", side: "enemy", count: 1, text: "Enemy pick 1 hero" }
  ];

  const TOURNAMENT_SEQUENCE: DraftAction[] = [
    { type: "ban", side: "ally", count: 1, text: "Ally ban 1 hero" },
    { type: "ban", side: "enemy", count: 1, text: "Enemy ban 1 hero" },
    { type: "ban", side: "ally", count: 1, text: "Ally ban 1 hero" },
    { type: "ban", side: "enemy", count: 1, text: "Enemy ban 1 hero" },
    { type: "ban", side: "ally", count: 1, text: "Ally ban 1 hero" },
    { type: "ban", side: "enemy", count: 1, text: "Enemy ban 1 hero" },
    { type: "pick", side: "ally", count: 1, text: "Ally pick 1 hero" },
    { type: "pick", side: "enemy", count: 2, text: "Enemy pick 2 heroes" },
    { type: "pick", side: "ally", count: 2, text: "Ally pick 2 heroes" },
    { type: "pick", side: "enemy", count: 1, text: "Enemy pick 1 hero" },
    { type: "ban", side: "enemy", count: 1, text: "Enemy ban 1 hero" },
    { type: "ban", side: "ally", count: 1, text: "Ally ban 1 hero" },
    { type: "ban", side: "enemy", count: 1, text: "Enemy ban 1 hero" },
    { type: "ban", side: "ally", count: 1, text: "Ally ban 1 hero" },
    { type: "pick", side: "enemy", count: 1, text: "Enemy pick 1 hero" },
    { type: "pick", side: "ally", count: 2, text: "Ally pick 2 heroes" },
    { type: "pick", side: "enemy", count: 1, text: "Enemy pick 1 hero" }
  ];

  const RANKED_SEQUENCE: DraftAction[] = [
    { type: "ban", side: "ally", count: 3, text: "Ally ban 3 heroes" },
    { type: "ban", side: "enemy", count: 3, text: "Enemy ban 3 heroes" },
    { type: "ban", side: "ally", count: 2, text: "Ally ban 2 heroes" },
    { type: "ban", side: "enemy", count: 2, text: "Enemy ban 2 heroes" },
    ...RANKED_PICK_SEQUENCE
  ];

  function swapActionText(text: string): string {
    return text
      .replace(/\bAlly\b/g, "__SIDE_ALLY__")
      .replace(/\bEnemy\b/g, "Ally")
      .replace(/__SIDE_ALLY__/g, "Enemy");
  }

  function applyPickOrderPerspective(actions: DraftAction[], order: PickOrder | null): DraftAction[] {
    if (order !== "second") return actions;
    return actions.map((action) => ({
      ...action,
      side: action.type === "pick" ? (action.side === "ally" ? "enemy" : "ally") : action.side,
      text: action.type === "pick" ? swapActionText(action.text) : action.text
    }));
  }

  function normalizeDraftLane(value: string): DraftLane | null {
    return DRAFT_LANES.includes(value as DraftLane) ? (value as DraftLane) : null;
  }

  const heroMap = new Map(data.heroes.map((h) => [h.mlid, h]));
  const rolePoolMap = buildRolePoolMap(
    data.heroes.map((h) => ({
      mlid: h.mlid,
      lanes: h.lanes.map(normalizeDraftLane).filter((l): l is DraftLane => Boolean(l))
    }))
  );

  let mode: DraftMode = "ranked";
  let allyPickOrder: PickOrder | null = null;
  let turnIndex = 0;
  let actionProgress = 0;
  let allySlotMlids: Array<number | null> = [null, null, null, null, null];
  let enemySlotMlids: Array<number | null> = [null, null, null, null, null];
  let allyBans: number[] = [];
  let enemyBans: number[] = [];
  let draftHistory: DraftHistoryEntry[] = [];

  let mastermindFilter: MastermindFilter = "recommended";
  let showRoleStrip = false;
  let poolSearchQuery = "";
  let poolRoleFilter = "";
  let poolLaneFilter = "";
  let poolComfortOnly = false;
  let shareCopied = false;
  let feedbackVotes: Record<string, "up" | "down"> = {};

  // Floating overlay states (keep drafting phase focused in 1 viewport)
  let floatingSearchOpen = false;
  let floatingDrawerOpen = false;
  let inspectedRec: RecommendationRow | null = null;
  let searchInputEl: HTMLInputElement | null = null;

  let pinnedHeroMlid: number | null = null;
  let appliedHeroParam = "";

  let loading = false;
  let analyzeError = "";
  let payload: AnalyzePayload | null = null;
  let feasibility: FeasibilityPayload | null = null;

  let allyLaneMlids: Array<number | null> = [null, null, null, null, null];
  let enemyLaneMlids: Array<number | null> = [null, null, null, null, null];
  let laneAdjustHydrated = false;
  let swapSource: { side: "ally" | "enemy"; index: number } | null = null;

  let matchupLoading = false;
  let matchupError = "";
  let matchup: MatchupResult | null = null;
  let winningConditionUnlocked = false;

  let didMount = false;
  let analyzeAbortController: AbortController | null = null;
  let matchupAbortController: AbortController | null = null;
  let lastAutoAnalyzeKey = "";
  let lastEngineUsed: RecommendationEngine = $engine;

  function parseCsvMlids(raw: string | null, limit: number): number[] {
    if (!raw) return [];
    const out: number[] = [];
    for (const part of raw.split(",")) {
      const id = Number(part.trim());
      if (Number.isInteger(id) && heroMap.has(id) && !out.includes(id)) {
        out.push(id);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  function hydrateDraftFromUrl(params: URLSearchParams) {
    const engParam = params.get("eng") as RecommendationEngine | null;
    if (engParam && TOURNAMENT_ENGINE_LIST.some((c) => c.id === engParam)) {
      engine.set(engParam);
    }
    const sideParam = params.get("side");
    const hasDraftState = params.has("side") || params.has("a") || params.has("e") || params.has("ab") || params.has("eb");
    if (!hasDraftState) return;

    const order: PickOrder = sideParam === "second" ? "second" : "first";
    const aList = parseCsvMlids(params.get("a"), 5);
    const eList = parseCsvMlids(params.get("e"), 5);
    const abList = parseCsvMlids(params.get("ab"), 5);
    const ebList = parseCsvMlids(params.get("eb"), 5);

    allyPickOrder = order;
    allySlotMlids = [0, 1, 2, 3, 4].map((i) => aList[i] ?? null);
    enemySlotMlids = [0, 1, 2, 3, 4].map((i) => eList[i] ?? null);
    allyBans = abList;
    enemyBans = ebList;

    const seq = applyPickOrderPerspective(RANKED_SEQUENCE, order);
    const remaining: Record<string, number> = {
      "pick:ally": aList.length,
      "pick:enemy": eList.length,
      "ban:ally": abList.length,
      "ban:enemy": ebList.length
    };
    let nextTurn = 0;
    let nextProgress = 0;
    while (nextTurn < seq.length) {
      const step = seq[nextTurn];
      const key = `${step.type}:${step.side}`;
      const used = Math.min(step.count, remaining[key] ?? 0);
      remaining[key] = Math.max(0, (remaining[key] ?? 0) - used);
      if (used < step.count) {
        nextProgress = used;
        break;
      }
      nextTurn += 1;
    }
    turnIndex = nextTurn;
    actionProgress = nextProgress;
    lastAutoAnalyzeKey = "";
  }

  onMount(() => {
    didMount = true;
    hydrateComfortPool();
    if (browser) {
      hydrateDraftFromUrl(new URLSearchParams(window.location.search));
    }
    return () => {
      analyzeAbortController?.abort();
      matchupAbortController?.abort();
    };
  });

  $: heroParam = $page.url.searchParams.get("hero") ?? "";
  $: if (heroParam && heroParam !== appliedHeroParam) {
    appliedHeroParam = heroParam;
    const mlid = Number(heroParam);
    if (Number.isInteger(mlid) && heroMap.has(mlid)) {
      pinnedHeroMlid = mlid;
    }
  }

  $: statusMap = {
    community: $communityStatus,
    m7: $m7Status,
    mpl_id: $mplIdStatus,
    mpl_ph: $mplPhStatus,
    msc_2026: $msc2026Status,
    mpl_id_s18: $mplIdS18Status,
    mpl_ph_s18: $mplPhS18Status,
    mct_2026: $mct2026Status
  } satisfies Record<RecommendationEngine, TournamentEngineStatus>;

  $: engineChoices = TOURNAMENT_ENGINE_LIST.map((cfg) => {
    const status = statusMap[cfg.id];
    const selectable =
      cfg.id === "community" ||
      status.state === "available" ||
      status.state === "limited";
    const tag = cfg.id === "community" ? "Live" : tournamentEngineStatusTag(status);
    return {
      id: cfg.id,
      shortLabel: cfg.shortLabel,
      label: `${cfg.shortLabel} · ${tag}`,
      selectable
    };
  });

  $: activeSequence = (() => {
    if (mode === "ranked") return applyPickOrderPerspective(RANKED_SEQUENCE, allyPickOrder);
    return applyPickOrderPerspective(TOURNAMENT_SEQUENCE, allyPickOrder);
  })();

  $: currentAction =
    allyPickOrder !== null && turnIndex < activeSequence.length ? activeSequence[turnIndex] : null;
  $: isPostDraft = allyPickOrder !== null && currentAction === null;

  $: allyPicks = allySlotMlids.filter((m): m is number => m !== null);
  $: enemyPicks = enemySlotMlids.filter((m): m is number => m !== null);
  $: pickedSet = new Set([...allyPicks, ...enemyPicks]);
  $: bannedSet = new Set([...allyBans, ...enemyBans]);
  $: takenSet = new Set([...pickedSet, ...bannedSet]);

  $: allyClientFeas = evaluateDraftFeasibility(allyPicks, rolePoolMap);
  $: enemyClientFeas = evaluateDraftFeasibility(enemyPicks, rolePoolMap);
  $: activeAllyFeas = feasibility?.ally ?? allyClientFeas;
  $: activeEnemyFeas = feasibility?.enemy ?? enemyClientFeas;
  $: activeSideFeas = currentAction?.side === "enemy" ? activeEnemyFeas : activeAllyFeas;

  $: if (browser && didMount && allyPickOrder !== null) {
    const nextKey = `${$engine}:${mode}:${allyPickOrder}:${turnIndex}:${actionProgress}:${allyPicks.join(",")}:${enemyPicks.join(",")}:${allyBans.join(",")}:${enemyBans.join(",")}`;
    if (nextKey !== lastAutoAnalyzeKey && currentAction !== null) {
      lastAutoAnalyzeKey = nextKey;
      void analyze();
    }
  }

  $: if (browser && didMount && $engine !== lastEngineUsed) {
    lastEngineUsed = $engine;
    if (allyPickOrder !== null) {
      if (currentAction !== null) {
        void analyze();
      } else if (winningConditionUnlocked) {
        void analyzeMatchup({ reveal: true });
      }
    }
  }

  $: if (isPostDraft && !laneAdjustHydrated) {
    floatingSearchOpen = false;
    floatingDrawerOpen = false;
    inspectedRec = null;
    hydrateLaneSlots();
  }

  $: if (!isPostDraft && laneAdjustHydrated) {
    laneAdjustHydrated = false;
    swapSource = null;
  }

  $: if (currentAction?.type === "ban" && mastermindFilter === "counter") {
    mastermindFilter = "recommended";
  }

  $: activeRecommendations = (() => {
    if (!payload) return [];
    if (currentAction?.type === "ban") {
      if (mastermindFilter === "meta") {
        return (payload.recommendedMetaPicks?.length
          ? payload.recommendedMetaPicks
          : payload.recommendedPicks
        ).slice(0, 10);
      }
      return (payload.recommendedBans ?? []).slice(0, 10);
    }
    if (mastermindFilter === "meta") {
      return (payload.recommendedMetaPicks?.length
        ? payload.recommendedMetaPicks
        : payload.recommendedPicks
      ).slice(0, 10);
    }
    if (mastermindFilter === "counter") {
      return (payload.recommendedCounterPicks?.length
        ? payload.recommendedCounterPicks
        : payload.recommendedPicks
      ).slice(0, 10);
    }
    return (payload.recommendedPicks ?? []).slice(0, 10);
  })();

  $: filteredPoolHeroes = data.heroes.filter((hero) => {
    if (poolComfortOnly && !$comfortPool.has(hero.mlid)) return false;
    if (poolRoleFilter && !heroRoles(hero).includes(poolRoleFilter)) return false;
    if (poolLaneFilter && !hero.lanes.includes(poolLaneFilter)) return false;
    if (poolSearchQuery.trim() && !hero.name.toLowerCase().includes(poolSearchQuery.trim().toLowerCase())) {
      return false;
    }
    return true;
  });

  $: hasPoolFilter = Boolean(poolComfortOnly || poolRoleFilter || poolLaneFilter || poolSearchQuery.trim());
  $: pinnedHero = pinnedHeroMlid !== null ? heroMap.get(pinnedHeroMlid) ?? null : null;
  $: pinnedHeroAvailable = pinnedHero ? !takenSet.has(pinnedHero.mlid) : false;
  $: archetypeLabel = payload?.archetype?.primary && payload.archetype.primary !== "balanced"
    ? payload.archetype.primary.charAt(0).toUpperCase() + payload.archetype.primary.slice(1)
    : null;
  $: damageWarningText = payload?.notes?.find((n) => n.startsWith("Heavy Physical") || n.startsWith("Heavy Magic")) ?? null;
  $: damageWarningShort = damageWarningText
    ? (damageWarningText.startsWith("Heavy Physical") ? "Add Magic" : "Add Phys")
    : null;

  function heroName(mlid: number): string {
    return heroMap.get(mlid)?.name ?? `Hero #${mlid}`;
  }

  function heroImage(mlid: number): string {
    return heroMap.get(mlid)?.imageKey ?? "";
  }

  function heroMetaSub(mlid: number): string {
    const h = heroMap.get(mlid);
    if (!h) return "";
    const roles = [roleLabel(h.rolePrimary), h.roleSecondary ? roleLabel(h.roleSecondary) : ""]
      .filter(Boolean)
      .join("/");
    const lanes = h.lanes.map((l) => SHORT_LANE[l] ?? l.toUpperCase()).join("·");
    return lanes ? `${roles} · ${lanes}` : roles;
  }

  function breakdownPct(value: number | undefined): number {
    if (value == null || !Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(100, Math.round(value * 100)));
  }

  function scorePct(score: number | undefined): number {
    if (score == null || !Number.isFinite(score)) return 0;
    return score > 1
      ? Math.max(0, Math.min(100, Math.round(score)))
      : Math.max(0, Math.min(100, Math.round(score * 100)));
  }

  function tierLabel(score: number, tier?: string): string {
    if (tier) return tier;
    const s = scorePct(score);
    if (s >= 80) return "SS";
    if (s >= 65) return "S";
    if (s >= 50) return "A";
    if (s >= 35) return "B";
    return "C";
  }

  function actionStateFor(mlid: number): HeroActionState {
    if (bannedSet.has(mlid)) return { disabled: true, reason: "Banned", tag: "BAN" };
    if (pickedSet.has(mlid)) return { disabled: true, reason: "Already picked", tag: "PICK" };
    if (!currentAction) return { disabled: true, reason: "Draft complete", tag: null };

    if (currentAction.type === "pick") {
      const sidePicks = currentAction.side === "ally" ? allyPicks : enemyPicks;
      const hero = heroMap.get(mlid);
      if (hero && hero.lanes.length > 0 && sidePicks.length < 5) {
        const nextFeas = evaluateDraftFeasibility([...sidePicks, mlid], rolePoolMap);
        if (!nextFeas.isFeasible && nextFeas.unassignedHeroes.includes(mlid)) {
          return { disabled: true, reason: "No open lane slot", tag: "FULL" };
        }
      }
    }

    return { disabled: false, reason: null, tag: null };
  }

  function heroCoveredMissingLanes(mlid: number): DraftLane[] {
    if (!currentAction || currentAction.type !== "pick") return [];
    const hero = heroMap.get(mlid);
    if (!hero) return [];
    const missing = new Set(activeSideFeas.missingRoles);
    return hero.lanes
      .map(normalizeDraftLane)
      .filter((l): l is DraftLane => Boolean(l) && missing.has(l));
  }

  function recSignals(row: RecommendationRow, isBan: boolean) {
    const b = row.breakdown;
    if (!b) return [];
    if (isBan) {
      return [
        { label: "Deny", val: breakdownPct(b.denialValue ?? b.denyValue) },
        { label: "Prot", val: breakdownPct(b.protectionValue) },
        { label: "Tier", val: breakdownPct(b.tierPower) },
        { label: "Ctr", val: breakdownPct(b.counterImpact) }
      ];
    }
    return [
      { label: "Tier", val: breakdownPct(b.tierPower) },
      { label: "Ctr", val: breakdownPct(b.counterImpact) },
      { label: "Syn", val: breakdownPct(b.synergyValue) },
      { label: "Fit", val: breakdownPct(b.laneCoverage ?? b.feasibilityGain) }
    ];
  }

  function hydrateLaneSlots() {
    const buildSide = (picks: number[], feas: DraftFeasibilityResult): Array<number | null> => {
      const slots: Array<number | null> = DRAFT_LANES.map((lane) => feas.assignment[lane] ?? null);
      const assigned = new Set(slots.filter((m): m is number => m !== null));
      const remaining = picks.filter((m) => !assigned.has(m));
      for (let i = 0; i < slots.length && remaining.length > 0; i += 1) {
        if (slots[i] === null) slots[i] = remaining.shift() ?? null;
      }
      return slots;
    };

    allyLaneMlids = buildSide(allyPicks, activeAllyFeas);
    enemyLaneMlids = buildSide(enemyPicks, activeEnemyFeas);
    laneAdjustHydrated = true;
  }

  function handleLaneSwapPress(side: "ally" | "enemy", index: number) {
    if (winningConditionUnlocked) return;
    if (!swapSource || swapSource.side !== side) {
      swapSource = { side, index };
      return;
    }
    if (swapSource.index === index) {
      swapSource = null;
      return;
    }
    const list = side === "ally" ? [...allyLaneMlids] : [...enemyLaneMlids];
    const tmp = list[swapSource.index];
    list[swapSource.index] = list[index];
    list[index] = tmp;
    if (side === "ally") allyLaneMlids = list;
    else enemyLaneMlids = list;
    swapSource = null;
  }

  async function analyze() {
    if (!currentAction) return;
    analyzeAbortController?.abort();
    const controller = new AbortController();
    analyzeAbortController = controller;
    loading = true;
    analyzeError = "";

    const cfg = tournamentEngineConfig($engine);
    const analyzePath = cfg?.analyzePath ?? "/draft/community/analyze";
    const analyzeUrl = apiUrl(analyzePath);
    const feasibilityUrl = apiUrl("/draft/feasibility");

    const analyzeBody = {
      timeframe: "7d",
      rankScope: "mythic_glory",
      mode,
      allyMlids: allyPicks,
      enemyMlids: enemyPicks,
      allyBans,
      enemyBans,
      turnType: currentAction.type,
      turnSide: currentAction.side,
      draftSide: allyPickOrder === "first" ? "blue" : allyPickOrder === "second" ? "red" : undefined
    };
    const feasBody = {
      allyMlids: allyPicks,
      enemyMlids: enemyPicks
    };

    const analyzeCacheKey = `analyze:${analyzeUrl}:${JSON.stringify(analyzeBody)}`;
    const feasCacheKey = `feasibility:${feasibilityUrl}:${JSON.stringify(feasBody)}`;

    try {
      const cachedAnalyze = getDraftCache<AnalyzePayload>(analyzeCacheKey);
      const cachedFeas = getDraftCache<FeasibilityPayload>(feasCacheKey);
      if (cachedAnalyze && cachedFeas) {
        payload = cachedAnalyze;
        feasibility = cachedFeas;
        loading = false;
        return;
      }

      const [analyzeRes, feasRes] = await Promise.all([
        fetch(analyzeUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify(analyzeBody)
        }),
        fetch(feasibilityUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify(feasBody)
        })
      ]);

      const [analyzeJson, feasJson] = await Promise.all([analyzeRes.json(), feasRes.json()]);
      if (controller.signal.aborted) return;
      if (!analyzeRes.ok) throw new Error(analyzeJson?.message ?? `HTTP ${analyzeRes.status}`);
      if (!feasRes.ok) throw new Error(feasJson?.message ?? `HTTP ${feasRes.status}`);

      payload = analyzeJson as AnalyzePayload;
      feasibility = feasJson as FeasibilityPayload;
      setDraftCache(analyzeCacheKey, payload, ANALYZE_CACHE_TTL_MS);
      setDraftCache(feasCacheKey, feasibility, ANALYZE_CACHE_TTL_MS);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      analyzeError = "Failed to load draft intelligence.";
    } finally {
      if (analyzeAbortController === controller) {
        analyzeAbortController = null;
        loading = false;
      }
    }
  }

  async function analyzeMatchup(options?: { reveal?: boolean }) {
    const reveal = options?.reveal ?? true;
    swapSource = null;
    matchupAbortController?.abort();
    const controller = new AbortController();
    matchupAbortController = controller;
    matchupLoading = true;
    matchupError = "";

    const cfg = tournamentEngineConfig($engine);
    const matchupPath = cfg?.matchupPath ?? "/draft/community/matchup";
    const matchupUrl = apiUrl(matchupPath);

    const allyList = allyLaneMlids.every((m) => m !== null)
      ? (allyLaneMlids as number[])
      : allyPicks;
    const enemyList = enemyLaneMlids.every((m) => m !== null)
      ? (enemyLaneMlids as number[])
      : enemyPicks;

    const body = {
      timeframe: "7d",
      rankScope: "mythic_glory",
      allyMlids: allyList,
      enemyMlids: enemyList,
      draftSide: allyPickOrder === "first" ? "blue" : allyPickOrder === "second" ? "red" : undefined,
      allyLaneMlids: allyLaneMlids.every((m) => m !== null) ? (allyLaneMlids as number[]) : undefined,
      enemyLaneMlids: enemyLaneMlids.every((m) => m !== null) ? (enemyLaneMlids as number[]) : undefined
    };

    const cacheKey = `matchup:${matchupUrl}:${JSON.stringify(body)}`;

    try {
      const cached = getDraftCache<MatchupResult>(cacheKey);
      if (cached) {
        matchup = cached;
        if (reveal) winningConditionUnlocked = true;
        matchupLoading = false;
        return;
      }

      const res = await fetch(matchupUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify(body)
      });
      const json = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok) throw new Error(json?.message ?? `HTTP ${res.status}`);

      matchup = json as MatchupResult;
      setDraftCache(cacheKey, matchup, MATCHUP_CACHE_TTL_MS);
      if (reveal) winningConditionUnlocked = true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      matchupError = "Failed to analyze winning condition for this lineup.";
    } finally {
      if (matchupAbortController === controller) {
        matchupAbortController = null;
        matchupLoading = false;
      }
    }
  }

  function applyHero(mlid: number) {
    if (!currentAction) return;
    const state = actionStateFor(mlid);
    if (state.disabled) return;

    draftHistory = [
      ...draftHistory,
      {
        turnIndex,
        actionProgress,
        allySlotMlids: [...allySlotMlids],
        enemySlotMlids: [...enemySlotMlids],
        allyBans: [...allyBans],
        enemyBans: [...enemyBans]
      }
    ];

    if (currentAction.type === "ban") {
      if (currentAction.side === "ally") allyBans = [...allyBans, mlid];
      else enemyBans = [...enemyBans, mlid];
    } else {
      if (currentAction.side === "ally") {
        const next = [...allySlotMlids];
        const openIdx = next.indexOf(null);
        if (openIdx !== -1) next[openIdx] = mlid;
        allySlotMlids = next;
      } else {
        const next = [...enemySlotMlids];
        const openIdx = next.indexOf(null);
        if (openIdx !== -1) next[openIdx] = mlid;
        enemySlotMlids = next;
      }
    }

    if (poolSearchQuery) {
      poolSearchQuery = "";
    }
    floatingSearchOpen = false;
    inspectedRec = null;

    if (actionProgress + 1 < currentAction.count) {
      actionProgress += 1;
    } else {
      turnIndex += 1;
      actionProgress = 0;
    }
  }

  function undoLastAction() {
    const prev = draftHistory[draftHistory.length - 1];
    if (!prev) return;
    draftHistory = draftHistory.slice(0, -1);
    turnIndex = prev.turnIndex;
    actionProgress = prev.actionProgress;
    allySlotMlids = prev.allySlotMlids;
    enemySlotMlids = prev.enemySlotMlids;
    allyBans = prev.allyBans;
    enemyBans = prev.enemyBans;
    winningConditionUnlocked = false;
    matchup = null;
    matchupError = "";
    laneAdjustHydrated = false;
    swapSource = null;
    inspectedRec = null;
    lastAutoAnalyzeKey = "";
  }

  function resetDraft() {
    analyzeAbortController?.abort();
    matchupAbortController?.abort();
    allyPickOrder = null;
    turnIndex = 0;
    actionProgress = 0;
    allySlotMlids = [null, null, null, null, null];
    enemySlotMlids = [null, null, null, null, null];
    allyBans = [];
    enemyBans = [];
    draftHistory = [];
    payload = null;
    feasibility = null;
    matchup = null;
    matchupError = "";
    analyzeError = "";
    winningConditionUnlocked = false;
    laneAdjustHydrated = false;
    swapSource = null;
    inspectedRec = null;
    floatingSearchOpen = false;
    floatingDrawerOpen = false;
    mastermindFilter = "recommended";
    poolSearchQuery = "";
    poolRoleFilter = "";
    poolLaneFilter = "";
    poolComfortOnly = false;
    lastAutoAnalyzeKey = "";
    if (browser) {
      window.history.replaceState(null, "", "/draft-master");
    }
  }

  function choosePickOrder(order: PickOrder) {
    allyPickOrder = order;
    turnIndex = 0;
    actionProgress = 0;
    lastAutoAnalyzeKey = "";
  }

  function handleEngineSelect(event: Event) {
    const next = (event.currentTarget as HTMLSelectElement).value as RecommendationEngine;
    const option = engineChoices.find((item) => item.id === next);
    if (!option?.selectable || next === $engine) return;
    engine.set(next);
  }

  function resetPoolFilters() {
    poolSearchQuery = "";
    poolRoleFilter = "";
    poolLaneFilter = "";
    poolComfortOnly = false;
  }

  async function copyShareUrl() {
    if (!browser || allyPickOrder === null) return;
    const params = new URLSearchParams();
    params.set("eng", $engine);
    params.set("side", allyPickOrder);
    if (allyPicks.length > 0) params.set("a", allyPicks.join(","));
    if (enemyPicks.length > 0) params.set("e", enemyPicks.join(","));
    if (allyBans.length > 0) params.set("ab", allyBans.join(","));
    if (enemyBans.length > 0) params.set("eb", enemyBans.join(","));
    const rel = `/draft-master?${params.toString()}`;
    window.history.replaceState(null, "", rel);
    const fullUrl = `${window.location.origin}${rel}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      shareCopied = true;
      setTimeout(() => (shareCopied = false), 2000);
    } catch {
      shareCopied = true;
      setTimeout(() => (shareCopied = false), 2000);
    }
  }

  async function sendCounterFeedback(counterMlid: number, vote: "up" | "down") {
    const enemies = currentAction?.side === "enemy" ? allyPicks : enemyPicks;
    const targetEnemy = enemies[0];
    if (!targetEnemy || targetEnemy === counterMlid) return;
    const key = `${targetEnemy}:${counterMlid}`;
    feedbackVotes = { ...feedbackVotes, [key]: vote };
    try {
      await fetch(`${apiUrl}/draft/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enemyMlid: targetEnemy, counterMlid, vote })
      });
    } catch {
      // Non-critical community telemetry
    }
  }

  async function toggleFloatingSearch() {
    floatingSearchOpen = !floatingSearchOpen;
    if (floatingSearchOpen) {
      await tick();
      searchInputEl?.focus();
    }
  }

  function handleGlobalKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (inspectedRec) {
      inspectedRec = null;
    } else if (floatingDrawerOpen) {
      floatingDrawerOpen = false;
    } else if (floatingSearchOpen) {
      floatingSearchOpen = false;
    }
  }

  function clearPinnedHero() {
    pinnedHeroMlid = null;
    if (browser) {
      const next = new URLSearchParams(window.location.search);
      if (next.has("hero")) {
        next.delete("hero");
        const qs = next.toString();
        window.history.replaceState(null, "", qs ? `/draft-master?${qs}` : "/draft-master");
      }
    }
  }
</script>

<svelte:window on:keydown={handleGlobalKeydown} />

<svelte:head>
  <title>Draft Arena Room — AI 5v5 Draft Mastermind</title>
</svelte:head>

<section class="dm-root">
  {#if allyPickOrder === null}
    <!-- ── Phase 0: Compact Single-Screen Draft Setup ── -->
    <div class="setup-card">
      <div class="setup-head">
        <h1 class="setup-title">Draft Arena Mastermind</h1>
        <p class="setup-sub">
          Focused 5v5 draft cockpit powered by live tier, counter, lane feasibility, and matchup engines.
        </p>
      </div>

      {#if pinnedHero}
        <div class="pinned-banner">
          <div class="pinned-left">
            <HeroAvatar name={pinnedHero.name} imageKey={pinnedHero.imageKey} size={30} />
            <div>
              <span class="pinned-kicker">Focus Hero Ready</span>
              <strong>{pinnedHero.name}</strong>
            </div>
          </div>
          <button type="button" class="pinned-clear" on:click={clearPinnedHero} aria-label="Clear focus hero">
            ✕
          </button>
        </div>
      {/if}

      <div class="setup-block">
        <h2>1. Draft Format</h2>
        <div class="mode-grid">
          {#each MODE_META as item}
            <button
              type="button"
              class="mode-card"
              class:selected={mode === item.id}
              on:click={() => (mode = item.id)}
            >
              <strong>{item.label}</strong>
              <span>{item.desc}</span>
            </button>
          {/each}
        </div>
      </div>

      <div class="setup-block">
        <h2>2. Intelligence Engine</h2>
        <label class="setup-select-wrap">
          <span class="sr-only">Intelligence engine</span>
          <select class="engine-select engine-select--full" value={$engine} on:change={handleEngineSelect}>
            {#each engineChoices as choice}
              <option value={choice.id} disabled={!choice.selectable}>
                {choice.label}
              </option>
            {/each}
          </select>
        </label>
      </div>

      <div class="setup-block">
        <h2>3. Choose Your Side</h2>
        <div class="side-grid">
          <button type="button" class="side-btn side-btn--blue" on:click={() => choosePickOrder("first")}>
            <strong>Blue Side · First Pick</strong>
            <span>First ban &amp; opening priority pick</span>
          </button>
          <button type="button" class="side-btn side-btn--red" on:click={() => choosePickOrder("second")}>
            <strong>Red Side · Second Pick</strong>
            <span>Counter-pick advantage &amp; last pick</span>
          </button>
        </div>
      </div>
    </div>
  {:else if isPostDraft}
    <!-- ── Phase 2: Post-Draft Lane Swap Tuner & Winning Condition ── -->
    <div class="postdraft-stage">
      <div class="tuner-head">
        <div>
          <h2>Lane Assignment &amp; Winning Condition</h2>
          <p>Tap two hero slots on either side to swap lanes before analyzing matchup edge.</p>
        </div>
          <div class="tuner-btns">
            <button type="button" class="hud-btn" on:click={() => void copyShareUrl()}>
              {shareCopied ? "Copied Link!" : "Share Draft"}
            </button>
            <button type="button" class="hud-btn" on:click={undoLastAction}>Undo Last Pick</button>
            <button type="button" class="hud-btn hud-btn--danger" on:click={resetDraft}>New Draft</button>
          </div>
      </div>

      <div class="tuner-grid">
        {#each [
          { side: "ally" as const, title: "Ally (Blue) Lanes", slots: allyLaneMlids, feas: activeAllyFeas },
          { side: "enemy" as const, title: "Enemy (Red) Lanes", slots: enemyLaneMlids, feas: activeEnemyFeas }
        ] as team}
          <section class="tuner-team" class:tuner-team--enemy={team.side === "enemy"}>
            <div class="tuner-team-head">
              <h3>{team.title}</h3>
              {#if team.feas.missingRoles.length > 0}
                <span class="need-tag">Missing: {team.feas.missingRoles.map((l) => SHORT_LANE[l] ?? l.toUpperCase()).join(", ")}</span>
              {:else}
                <span class="ok-tag">5/5 Lanes Covered</span>
              {/if}
            </div>

            <div class="lane-slot-list">
              {#each DRAFT_LANES as lane, idx}
                {@const mlid = team.slots[idx]}
                {@const isSelected = swapSource?.side === team.side && swapSource?.index === idx}
                <button
                  type="button"
                  class="lane-slot-btn"
                  class:selected={isSelected}
                  disabled={winningConditionUnlocked}
                  on:click={() => handleLaneSwapPress(team.side, idx)}
                >
                  <span class="lane-tag">
                    <img src={LANE_ICON_PATHS[lane]} alt="" />
                    <span>{lane.toUpperCase()}</span>
                  </span>
                  {#if mlid}
                    <span class="slot-hero">
                      <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={32} />
                      <strong>{heroName(mlid)}</strong>
                    </span>
                  {:else}
                    <span class="slot-empty">Empty</span>
                  {/if}
                  <span class="swap-cue">{winningConditionUnlocked ? "LOCKED" : isSelected ? "TAP TARGET" : "SWAP"}</span>
                </button>
              {/each}
            </div>
          </section>
        {/each}
      </div>

      {#if !winningConditionUnlocked}
        <button
          type="button"
          class="analyze-cta"
          disabled={matchupLoading}
          on:click={() => void analyzeMatchup({ reveal: true })}
        >
          {matchupLoading ? "Analyzing Winning Condition…" : "Analyze Winning Condition →"}
        </button>
      {/if}

      {#if matchupError}
        <p class="error-banner" role="alert">{matchupError}</p>
      {/if}

      {#if matchupLoading}
        <Skeleton height="220px" />
      {:else if winningConditionUnlocked && matchup}
        <section class="verdict-card">
          <div class="verdict-head">
            <div>
              <span class="verdict-kicker">Matchup Intelligence</span>
              <h2>{matchup.verdict}</h2>
            </div>
            <div class="verdict-probs">
              <span class="wp-ally">Ally {matchup.allyWinProb.toFixed(1)}%</span>
              <span class="wp-enemy">Enemy {matchup.enemyWinProb.toFixed(1)}%</span>
            </div>
          </div>

          <div class="winprob-track winprob-track--lg" aria-hidden="true">
            <div class="winprob-fill" style={`width:${Math.max(5, Math.min(95, matchup.allyWinProb))}%`}></div>
          </div>

          <div class="comp-metrics">
            <div class="comp-box">
              <span>Draft Score</span>
              <strong>{matchup.allyScore.toFixed(1)} vs {matchup.enemyScore.toFixed(1)}</strong>
            </div>
            <div class="comp-box">
              <span>Tier Power</span>
              <strong>{matchup.components.allyTierPower.toFixed(2)} vs {matchup.components.enemyTierPower.toFixed(2)}</strong>
            </div>
            <div class="comp-box">
              <span>Counter Edge</span>
              <strong>{(matchup.components.allyCounterEdge * 100).toFixed(0)}% vs {(matchup.components.enemyCounterEdge * 100).toFixed(0)}%</strong>
            </div>
          </div>

          {#if matchup.details}
            <div class="verdict-teams">
              {#each [
                { label: "Ally Counter Edges", detail: matchup.details.ally },
                { label: "Enemy Counter Edges", detail: matchup.details.enemy }
              ] as side}
                <div class="verdict-team-box">
                  <h3>{side.label}</h3>
                  <p class="verdict-lanes">
                    Covered: {side.detail.coveredLanes.map((l) => l.toUpperCase()).join(", ") || "—"}
                    {#if side.detail.missingLanes.length > 0}
                      · Missing: {side.detail.missingLanes.map((l) => l.toUpperCase()).join(", ")}
                    {/if}
                  </p>
                  {#if side.detail.topCounterPairs.length > 0}
                    <div class="pair-list">
                      {#each side.detail.topCounterPairs.slice(0, 4) as pair}
                        <div class="pair-row">
                          <span class="pair-heroes">
                            <HeroAvatar name={heroName(pair.counterMlid)} imageKey={heroImage(pair.counterMlid)} size={22} />
                            <span>{heroName(pair.counterMlid)}</span>
                            <span class="pair-vs">→</span>
                            <HeroAvatar name={heroName(pair.enemyMlid)} imageKey={heroImage(pair.enemyMlid)} size={22} />
                            <span>{heroName(pair.enemyMlid)}</span>
                          </span>
                          <span class="pair-score">{scorePct(pair.score)}%</span>
                        </div>
                      {/each}
                    </div>
                  {:else}
                    <p class="verdict-lanes">No strong individual counter pairs detected.</p>
                  {/if}
                </div>
              {/each}
            </div>

            {#if matchup.details.keyFactors.length > 0}
              <div class="key-factors">
                <h3>Key Strategic Factors</h3>
                <ul>
                  {#each matchup.details.keyFactors as factor}
                    <li>{factor}</li>
                  {/each}
                </ul>
              </div>
            {/if}
          {/if}
        </section>
      {/if}
    </div>
  {:else if currentAction}
    <!-- ── Phase 1: Single-Viewport Focused Drafting Cockpit ── -->
    <div class="dm-cockpit">
      <!-- Top Slim Status + Live Win Prob -->
      <div class="cockpit-top">
        <div
          class="turn-pill"
          class:turn-ally={currentAction.side === "ally"}
          class:turn-enemy={currentAction.side === "enemy"}
        >
          <span>
            {currentAction.side === "ally" ? "ALLY" : "ENEMY"} {currentAction.type.toUpperCase()} · {actionProgress + 1}/{currentAction.count}
          </span>
        </div>

        {#if payload?.draftProbability && (allyPicks.length > 0 || enemyPicks.length > 0)}
          <div class="top-winprob" aria-label="Live draft win probability">
            <span class="wp-ally">{payload.draftProbability.allyWinProb.toFixed(0)}%</span>
            <div class="winprob-track winprob-track--inline" aria-hidden="true">
              <div class="winprob-fill" style={`width:${Math.max(5, Math.min(95, payload.draftProbability.allyWinProb))}%`}></div>
            </div>
            <span class="wp-enemy">{payload.draftProbability.enemyWinProb.toFixed(0)}%</span>
          </div>
        {:else}
          <span class="top-mode-note">{mode.toUpperCase()} · {allyPickOrder === "first" ? "BLUE" : "RED"}</span>
        {/if}

        <div class="desktop-top-actions">
          <label class="engine-select-wrap">
            <span class="sr-only">Engine</span>
            <select class="engine-select" value={$engine} on:change={handleEngineSelect}>
              {#each engineChoices as choice}
                <option value={choice.id} disabled={!choice.selectable}>
                  {choice.label}
                </option>
              {/each}
            </select>
          </label>
          <button type="button" class="hud-btn" on:click={() => void copyShareUrl()}>
            {shareCopied ? "Copied!" : "Share"}
          </button>
          <button type="button" class="hud-btn" disabled={draftHistory.length === 0} on:click={undoLastAction}>
            Undo
          </button>
          <button type="button" class="hud-btn hud-btn--danger" on:click={resetDraft}>
            Reset
          </button>
        </div>
      </div>

      <!-- Mobile Compact 5v5 Broadcast Strip (< 1024px) -->
      <div class="mobile-comp-bar">
        <div class="comp-row">
          <div class="mini-team mini-team--ally">
            {#each allySlotMlids as mlid, i}
              {@const lane = mlid ? activeAllyFeas.heroToLane[mlid] : null}
              <div
                class="mini-slot"
                class:active-target={currentAction.type === "pick" && currentAction.side === "ally" && allySlotMlids.indexOf(null) === i}
              >
                {#if mlid}
                  <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={28} />
                  {#if lane}<span class="mini-lane">{SHORT_LANE[lane] ?? lane}</span>{/if}
                {:else}
                  <span class="mini-empty">A{i + 1}</span>
                {/if}
              </div>
            {/each}
          </div>

          <span class="vs-sep">VS</span>

          <div class="mini-team mini-team--enemy">
            {#each enemySlotMlids as mlid, i}
              {@const lane = mlid ? activeEnemyFeas.heroToLane[mlid] : null}
              <div
                class="mini-slot"
                class:active-target={currentAction.type === "pick" && currentAction.side === "enemy" && enemySlotMlids.indexOf(null) === i}
              >
                {#if mlid}
                  <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={28} />
                  {#if lane}<span class="mini-lane">{SHORT_LANE[lane] ?? lane}</span>{/if}
                {:else}
                  <span class="mini-empty">E{i + 1}</span>
                {/if}
              </div>
            {/each}
          </div>
        </div>

        <div class="comp-ban-line">
          <div class="ban-mini-group">
            <span class="ban-count">B:{allyBans.length}</span>
            {#each allyBans.slice(-4) as mlid}
              <span class="ban-dot"><HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={16} /></span>
            {/each}
          </div>

          {#if activeSideFeas.missingRoles.length > 0}
            <span class="need-pill">
              Need: {activeSideFeas.missingRoles.map((l) => SHORT_LANE[l] ?? l.toUpperCase()).join("·")}
            </span>
          {:else}
            <span class="ok-pill">5/5 Covered</span>
          {/if}

          <div class="ban-mini-group ban-mini-group--enemy">
            {#each enemyBans.slice(-4) as mlid}
              <span class="ban-dot"><HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={16} /></span>
            {/each}
            <span class="ban-count">B:{enemyBans.length}</span>
          </div>
        </div>
      </div>

      <!-- Main Workspace (Desktop 3-col / Mobile Single-Viewport Stack) -->
      <div class="cockpit-workspace">
        <!-- Desktop Left Roster (Ally) -->
        <aside class="side-roster side-roster--ally">
          <div class="roster-head">
            <h3>Ally (Blue)</h3>
            <span>{allyPicks.length}/5</span>
          </div>
          <div class="roster-slots">
            {#each allySlotMlids as mlid, i}
              {@const lane = mlid ? activeAllyFeas.heroToLane[mlid] : null}
              <div
                class="roster-slot"
                class:target={currentAction.type === "pick" && currentAction.side === "ally" && allySlotMlids.indexOf(null) === i}
              >
                <span class="roster-lane">{lane ? (SHORT_LANE[lane] ?? lane) : `P${i + 1}`}</span>
                {#if mlid}
                  <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={28} />
                  <span class="roster-name">{heroName(mlid)}</span>
                {:else}
                  <span class="roster-wait">Open</span>
                {/if}
              </div>
            {/each}
          </div>
          <div class="roster-bans">
            <small>Ally Bans ({allyBans.length})</small>
            <div class="roster-ban-row">
              {#each allyBans as mlid}
                <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={22} />
              {/each}
            </div>
          </div>
        </aside>

        <!-- Center Focus: AI Rail + Compact Filter + Dense Scrollable Hero Pool -->
        <div class="center-focus">
          <!-- Horizontal AI Mastermind Rail -->
          <div class="ai-rail-wrap">
            <div class="ai-rail-head">
              <div class="ai-title-group">
                <span class="ai-badge">AI</span>
                {#if archetypeLabel}
                  <span class="ai-arch-pill">{archetypeLabel}</span>
                {/if}
                {#if damageWarningShort}
                  <span class="ai-dmg-warn" title={damageWarningText ?? undefined}>! {damageWarningShort}</span>
                {/if}
                {#if loading}
                  <span class="ai-syncing" aria-label="Updating recommendations">syncing…</span>
                {/if}
              </div>

              <div class="ai-subpills">
                {#if currentAction.type === "ban"}
                  <button
                    type="button"
                    class="ai-subpill"
                    class:active={mastermindFilter === "recommended"}
                    on:click={() => (mastermindFilter = "recommended")}
                  >
                    Best Bans
                  </button>
                  <button
                    type="button"
                    class="ai-subpill"
                    class:active={mastermindFilter === "meta"}
                    on:click={() => (mastermindFilter = "meta")}
                  >
                    Threats
                  </button>
                {:else}
                  <button
                    type="button"
                    class="ai-subpill"
                    class:active={mastermindFilter === "recommended"}
                    on:click={() => (mastermindFilter = "recommended")}
                  >
                    Best
                  </button>
                  <button
                    type="button"
                    class="ai-subpill"
                    class:active={mastermindFilter === "meta"}
                    on:click={() => (mastermindFilter = "meta")}
                  >
                    Meta
                  </button>
                  <button
                    type="button"
                    class="ai-subpill"
                    class:active={mastermindFilter === "counter"}
                    on:click={() => (mastermindFilter = "counter")}
                  >
                    Counter
                  </button>
                {/if}
              </div>
            </div>

            {#if analyzeError}
              <p class="rail-error" role="alert">{analyzeError}</p>
            {:else if loading && activeRecommendations.length === 0}
              <div class="ai-rail">
                <div class="ai-chip-skeleton"><Skeleton height="64px" /></div>
                <div class="ai-chip-skeleton"><Skeleton height="64px" /></div>
                <div class="ai-chip-skeleton"><Skeleton height="64px" /></div>
              </div>
            {:else if activeRecommendations.length > 0}
              <div class="ai-rail">
                {#each activeRecommendations as row, idx (row.mlid)}
                  {@const state = actionStateFor(row.mlid)}
                  {@const sigs = recSignals(row, currentAction.type === "ban").slice(0, 2)}
                  <div class="ai-chip-card" class:ai-top={idx === 0}>
                    <div class="ai-chip-top">
                      <span class="ai-rank">#{idx + 1}</span>
                      <HeroAvatar name={heroName(row.mlid)} imageKey={heroImage(row.mlid)} size={28} />
                      <div class="ai-chip-meta">
                        <strong>{heroName(row.mlid)}</strong>
                        <div class="ai-tier-row">
                          <span class="ai-tier">{tierLabel(row.score, row.tier)}</span>
                          {#if $comfortPool.has(row.mlid)}
                            <span class="comfort-star" title="In My Comfort Pool">★</span>
                          {/if}
                          {#if row.preview && Math.abs(row.preview.winProbDelta) >= 0.3}
                            <span class="ai-wr-delta" class:is-pos={row.preview.winProbDelta > 0} class:is-neg={row.preview.winProbDelta < 0}>
                              {row.preview.winProbDelta > 0 ? "+" : ""}{row.preview.winProbDelta.toFixed(1)}%
                            </span>
                          {/if}
                        </div>
                      </div>
                    </div>

                    {#if sigs.length > 0}
                      <div class="ai-chip-sigs">
                        {#each sigs as s}
                          <span>{s.label} <b>{s.val}%</b></span>
                        {/each}
                      </div>
                    {/if}

                    <div class="ai-chip-btns">
                      <button
                        type="button"
                        class="ai-act-btn"
                        class:is-ban={currentAction.type === "ban"}
                        disabled={state.disabled}
                        on:click={() => applyHero(row.mlid)}
                      >
                        {state.disabled ? (state.tag ?? "LOCK") : currentAction.type === "ban" ? "Ban" : "Pick"}
                      </button>
                      <button
                        type="button"
                        class="ai-info-btn"
                        aria-label={`Inspect ${heroName(row.mlid)}`}
                        on:click={() => (inspectedRec = row)}
                      >
                        ⓘ
                      </button>
                    </div>
                  </div>
                {/each}
              </div>
            {/if}
          </div>

          <!-- Single-Row Compact Filter Toolbar -->
          <div class="pool-toolbar">
            <div class="pool-filter-strip" aria-label="Filter hero pool">
              <button
                type="button"
                class="pchip"
                class:selected={!poolComfortOnly && !poolLaneFilter && !poolRoleFilter}
                on:click={() => { poolComfortOnly = false; poolLaneFilter = ""; poolRoleFilter = ""; }}
              >
                All
              </button>
              <button
                type="button"
                class="pchip"
                class:selected={poolComfortOnly}
                on:click={() => (poolComfortOnly = !poolComfortOnly)}
                aria-pressed={poolComfortOnly}
                title="Filter to my comfort hero pool"
              >
                ★ Pool{#if $comfortPool.size > 0} ({$comfortPool.size}){/if}
              </button>
              {#if !showRoleStrip}
                {#each LANES as lane}
                  <button
                    type="button"
                    class="pchip"
                    class:selected={poolLaneFilter === lane}
                    on:click={() => (poolLaneFilter = poolLaneFilter === lane ? "" : lane)}
                    aria-pressed={poolLaneFilter === lane}
                  >
                    <img src={LANE_ICON_PATHS[lane]} alt="" loading="lazy" />
                    <span>{SHORT_LANE[lane] ?? lane.toUpperCase()}</span>
                  </button>
                {/each}
              {:else}
                {#each ROLES as role}
                  <button
                    type="button"
                    class="pchip"
                    class:selected={poolRoleFilter === role}
                    on:click={() => (poolRoleFilter = poolRoleFilter === role ? "" : role)}
                    aria-pressed={poolRoleFilter === role}
                  >
                    <img src={ROLE_ICON_PATHS[role]} alt="" loading="lazy" />
                    <span>{roleLabel(role)}</span>
                  </button>
                {/each}
              {/if}
            </div>

            <div class="toolbar-right">
              <input
                class="desktop-search"
                type="search"
                placeholder="Search hero…"
                bind:value={poolSearchQuery}
                autocomplete="off"
                spellcheck="false"
              />
              <button
                type="button"
                class="mode-switch-pill"
                on:click={() => (showRoleStrip = !showRoleStrip)}
              >
                {showRoleStrip ? "Lanes" : "Roles"}
              </button>
              {#if hasPoolFilter}
                <button type="button" class="reset-mini" on:click={resetPoolFilters} aria-label="Reset filters">
                  ✕
                </button>
              {/if}
            </div>
          </div>

          <!-- Dense Independently Scrollable Hero Pool -->
          <div class="pool-scroll">
            {#if filteredPoolHeroes.length > 0}
              <div class="hero-grid">
                {#each filteredPoolHeroes as hero (hero.mlid)}
                  {@const st = actionStateFor(hero.mlid)}
                  <button
                    type="button"
                    class="hero-card"
                    class:is-taken={st.disabled}
                    class:is-comfort={$comfortPool.has(hero.mlid)}
                    disabled={st.disabled}
                    title={st.reason ?? hero.name}
                    on:click={() => applyHero(hero.mlid)}
                  >
                    {#if st.tag}
                      <span class="hero-tag">{st.tag}</span>
                    {:else if $comfortPool.has(hero.mlid)}
                      <span class="hero-pool-star" aria-label="Comfort hero">★</span>
                    {/if}
                    <HeroAvatar name={hero.name} imageKey={hero.imageKey} size={34} />
                    <span class="hero-name">{hero.name}</span>
                  </button>
                {/each}
              </div>
            {:else}
              <div class="pool-empty">
                <p>No heroes match.</p>
                <button type="button" class="hud-btn" on:click={resetPoolFilters}>Reset filters</button>
              </div>
            {/if}
          </div>
        </div>

        <!-- Desktop Right Roster (Enemy) -->
        <aside class="side-roster side-roster--enemy">
          <div class="roster-head">
            <h3>Enemy (Red)</h3>
            <span>{enemyPicks.length}/5</span>
          </div>
          <div class="roster-slots">
            {#each enemySlotMlids as mlid, i}
              {@const lane = mlid ? activeEnemyFeas.heroToLane[mlid] : null}
              <div
                class="roster-slot"
                class:target={currentAction.type === "pick" && currentAction.side === "enemy" && enemySlotMlids.indexOf(null) === i}
              >
                <span class="roster-lane">{lane ? (SHORT_LANE[lane] ?? lane) : `P${i + 1}`}</span>
                {#if mlid}
                  <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={28} />
                  <span class="roster-name">{heroName(mlid)}</span>
                {:else}
                  <span class="roster-wait">Open</span>
                {/if}
              </div>
            {/each}
          </div>
          <div class="roster-bans">
            <small>Enemy Bans ({enemyBans.length})</small>
            <div class="roster-ban-row">
              {#each enemyBans as mlid}
                <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={22} />
              {/each}
            </div>
          </div>
        </aside>
      </div>

      <!-- Mobile Floating Search Input Overlay -->
      {#if floatingSearchOpen}
        <div class="floating-search-bar">
          <input
            bind:this={searchInputEl}
            class="fsearch-input"
            type="search"
            placeholder={`Search hero to ${currentAction.type}…`}
            bind:value={poolSearchQuery}
            autocomplete="off"
            spellcheck="false"
          />
          {#if poolSearchQuery}
            <button type="button" class="fsearch-clear" on:click={() => (poolSearchQuery = "")} aria-label="Clear search">
              ✕
            </button>
          {/if}
          <button type="button" class="fsearch-done" on:click={() => (floatingSearchOpen = false)}>
            Done
          </button>
        </div>
      {/if}

      <!-- Mobile Floating Bottom Action Pill Bar -->
      <div class="floating-bar">
        {#if pinnedHero && pinnedHeroAvailable}
          {@const pinnedState = actionStateFor(pinnedHero.mlid)}
          <button
            type="button"
            class="fbar-focus"
            disabled={pinnedState.disabled}
            on:click={() => applyHero(pinnedHero.mlid)}
          >
            <HeroAvatar name={pinnedHero.name} imageKey={pinnedHero.imageKey} size={20} />
            <span>{pinnedHero.name} · {currentAction.type === "ban" ? "Ban" : "Pick"}</span>
          </button>
        {/if}

        <button
          type="button"
          class="fbar-btn"
          class:active={floatingSearchOpen || Boolean(poolSearchQuery)}
          on:click={() => void toggleFloatingSearch()}
        >
          <span>Search</span>
          {#if poolSearchQuery}
            <span class="fbar-query">{poolSearchQuery}</span>
          {/if}
        </button>

        <button
          type="button"
          class="fbar-btn"
          disabled={draftHistory.length === 0}
          on:click={undoLastAction}
        >
          Undo
        </button>

        <button
          type="button"
          class="fbar-btn"
          class:active={shareCopied}
          on:click={() => void copyShareUrl()}
        >
          {shareCopied ? "Copied!" : "Share"}
        </button>

        <button
          type="button"
          class="fbar-btn"
          class:active={floatingDrawerOpen}
          on:click={() => (floatingDrawerOpen = !floatingDrawerOpen)}
        >
          Board &amp; ⚙
        </button>
      </div>
    </div>

    <!-- Floating Settings & Full Board Modal Sheet -->
    {#if floatingDrawerOpen}
      <div class="sheet-wrap">
        <button
          type="button"
          class="sheet-backdrop"
          aria-label="Close board sheet"
          on:click={() => (floatingDrawerOpen = false)}
        ></button>
        <div class="sheet-panel" role="dialog" aria-modal="true" aria-label="Draft Board and Settings">
          <div class="sheet-head">
            <div>
              <strong>Draft Board &amp; Engine</strong>
              <span>{mode.toUpperCase()} · {allyPickOrder === "first" ? "Blue First Pick" : "Red Second Pick"}</span>
            </div>
            <button type="button" class="sheet-close" on:click={() => (floatingDrawerOpen = false)} aria-label="Close">
              ✕
            </button>
          </div>

          <label class="sheet-engine-row">
            <span>Intelligence Engine</span>
            <select class="engine-select engine-select--full" value={$engine} on:change={handleEngineSelect}>
              {#each engineChoices as choice}
                <option value={choice.id} disabled={!choice.selectable}>
                  {choice.label}
                </option>
              {/each}
            </select>
          </label>

          <div class="sheet-rosters">
            <div class="sheet-roster-col">
              <strong>Ally ({allyPicks.length}/5)</strong>
              {#each allySlotMlids as mlid, i}
                {@const lane = mlid ? activeAllyFeas.heroToLane[mlid] : null}
                <div class="sheet-slot">
                  <span>{lane ? (SHORT_LANE[lane] ?? lane) : `A${i + 1}`}</span>
                  <b>{mlid ? heroName(mlid) : "Open"}</b>
                </div>
              {/each}
              <small>Bans: {allyBans.map(heroName).join(", ") || "None"}</small>
            </div>
            <div class="sheet-roster-col sheet-roster-col--enemy">
              <strong>Enemy ({enemyPicks.length}/5)</strong>
              {#each enemySlotMlids as mlid, i}
                {@const lane = mlid ? activeEnemyFeas.heroToLane[mlid] : null}
                <div class="sheet-slot">
                  <span>{lane ? (SHORT_LANE[lane] ?? lane) : `E${i + 1}`}</span>
                  <b>{mlid ? heroName(mlid) : "Open"}</b>
                </div>
              {/each}
              <small>Bans: {enemyBans.map(heroName).join(", ") || "None"}</small>
            </div>
          </div>

          <div class="sheet-footer">
            <button type="button" class="hud-btn hud-btn--danger" on:click={resetDraft}>
              Reset Draft
            </button>
            <button type="button" class="hud-btn" on:click={() => (floatingDrawerOpen = false)}>
              Back to Draft
            </button>
          </div>
        </div>
      </div>
    {/if}

    <!-- Floating AI Tactical Breakdown Sheet -->
    {#if inspectedRec}
      {@const state = actionStateFor(inspectedRec.mlid)}
      {@const covered = heroCoveredMissingLanes(inspectedRec.mlid)}
      {@const sigs = recSignals(inspectedRec, currentAction.type === "ban")}
      <div class="sheet-wrap">
        <button
          type="button"
          class="sheet-backdrop"
          aria-label="Close tactical details"
          on:click={() => (inspectedRec = null)}
        ></button>
        <div class="sheet-panel" role="dialog" aria-modal="true" aria-label={heroName(inspectedRec.mlid)}>
          <div class="sheet-head">
            <div class="sheet-hero-id">
              <HeroAvatar name={heroName(inspectedRec.mlid)} imageKey={heroImage(inspectedRec.mlid)} size={42} />
              <div>
                <strong>{heroName(inspectedRec.mlid)}</strong>
                <span>{heroMetaSub(inspectedRec.mlid)} · Tier {tierLabel(inspectedRec.score, inspectedRec.tier)}</span>
              </div>
            </div>
            <button type="button" class="sheet-close" on:click={() => (inspectedRec = null)} aria-label="Close">
              ✕
            </button>
          </div>

          {#if sigs.length > 0}
            <div class="signal-grid">
              {#each sigs as sig}
                <div class="sig-box">
                  <div class="sig-head"><span>{sig.label}</span><strong>{sig.val}%</strong></div>
                  <div class="sig-bar" aria-hidden="true"><div class="sig-fill" style={`width:${sig.val}%`}></div></div>
                </div>
              {/each}
            </div>
          {/if}

          {#if inspectedRec.preview && Math.abs(inspectedRec.preview.winProbDelta) >= 0.3}
            <p class="sheet-delta" class:is-pos={inspectedRec.preview.winProbDelta > 0}>
              Win impact: {inspectedRec.preview.winProbDelta > 0 ? "+" : ""}{inspectedRec.preview.winProbDelta.toFixed(1)}% (→ {inspectedRec.preview.projectedWinProb.toFixed(1)}%)
            </p>
          {/if}

          {#if damageWarningText}
            <p class="sheet-dmg-warn">{damageWarningText}</p>
          {/if}

          {#if covered.length > 0}
            <p class="sheet-cover">Fills open lane: {covered.map((l) => laneLabel(l)).join(", ")}</p>
          {/if}

          {#if inspectedRec.reasons && inspectedRec.reasons.length > 0}
            <ul class="drawer-reasons">
              {#each inspectedRec.reasons as r}
                <li>{r}</li>
              {/each}
            </ul>
          {/if}

          <HeroBuildPanel mlid={inspectedRec.mlid} heroName={heroName(inspectedRec.mlid)} compact={true} />

          <div class="sheet-footer">
            <div class="sheet-links">
              <button
                type="button"
                class="qlink"
                class:qlink-on={$comfortPool.has(inspectedRec.mlid)}
                on:click={() => inspectedRec && toggleComfortHero(inspectedRec.mlid)}
              >
                {$comfortPool.has(inspectedRec.mlid) ? "★ In Pool" : "☆ + Pool"}
              </button>
              <a class="qlink" href={`/hero-statistics?hero=${inspectedRec.mlid}`}>Stats</a>
              <a class="qlink" href={`/counter-pick?hero=${inspectedRec.mlid}`}>Counter →</a>
              {#if (currentAction.side === "enemy" ? allyPicks.length : enemyPicks.length) > 0 && currentAction.type === "pick"}
                {@const fbEnemy = (currentAction.side === "enemy" ? allyPicks : enemyPicks)[0]}
                {@const fbVote = feedbackVotes[`${fbEnemy}:${inspectedRec.mlid}`]}
                <button
                  type="button"
                  class="qlink"
                  class:qlink-on={fbVote === "up"}
                  aria-label="Rate counter useful"
                  on:click={() => inspectedRec && void sendCounterFeedback(inspectedRec.mlid, "up")}
                >
                  👍
                </button>
                <button
                  type="button"
                  class="qlink"
                  class:qlink-warn={fbVote === "down"}
                  aria-label="Rate counter weak"
                  on:click={() => inspectedRec && void sendCounterFeedback(inspectedRec.mlid, "down")}
                >
                  👎
                </button>
              {/if}
            </div>
            <button
              type="button"
              class="act-pill"
              class:act-pill--ban={currentAction.type === "ban"}
              disabled={state.disabled}
              on:click={() => inspectedRec && applyHero(inspectedRec.mlid)}
            >
              {state.disabled ? (state.tag ?? "LOCKED") : `${currentAction.type === "ban" ? "Ban" : "Pick"} ${heroName(inspectedRec.mlid)}`}
            </button>
          </div>
        </div>
      </div>
    {/if}
  {/if}
</section>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .dm-root {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    width: 100%;
    max-width: 100%;
  }

  /* Phase 0: Compact Setup */
  .setup-card {
    display: grid;
    gap: 12px;
    padding: 14px;
    border-radius: 16px;
    border: 1px solid rgba(0, 229, 255, 0.24);
    background: rgba(6, 23, 46, 0.84);
  }

  .setup-title {
    font-size: clamp(1.25rem, 4vw, 1.8rem);
    font-weight: 800;
    color: var(--p-text);
    margin-bottom: 3px;
  }

  .setup-sub {
    font-size: 0.78rem;
    color: #a9cbe8;
    line-height: 1.4;
  }

  .setup-block {
    display: grid;
    gap: 6px;
  }

  .setup-block h2 {
    font-size: 0.82rem;
    font-weight: 700;
    color: var(--p-ice);
  }

  .mode-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }

  .mode-card {
    display: grid;
    gap: 2px;
    text-align: center;
    min-height: 50px;
    padding: 8px 6px;
    border-radius: 11px;
    border: 1px solid rgba(0, 229, 255, 0.2);
    background: rgba(2, 7, 18, 0.62);
    color: var(--p-text);
  }

  .mode-card strong {
    font-size: 0.78rem;
  }

  .mode-card span {
    font-size: 0.64rem;
    color: var(--muted);
  }

  .mode-card.selected {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.26);
    box-shadow: inset 0 0 0 1px rgba(0, 229, 255, 0.35);
  }

  .side-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }

  .side-btn {
    display: grid;
    gap: 2px;
    text-align: left;
    min-height: 54px;
    padding: 10px 13px;
    border-radius: 12px;
    color: var(--p-text);
  }

  .side-btn strong {
    font-size: 0.88rem;
  }

  .side-btn span {
    font-size: 0.72rem;
    color: #cde6fa;
  }

  .side-btn--blue {
    border: 1px solid rgba(0, 229, 255, 0.55);
    background: rgba(0, 71, 199, 0.32);
  }

  .side-btn--red {
    border: 1px solid rgba(251, 113, 133, 0.52);
    background: rgba(136, 19, 55, 0.32);
  }

  .pinned-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 10px;
    border-radius: 11px;
    border: 1px solid rgba(0, 229, 255, 0.38);
    background: rgba(0, 71, 199, 0.22);
  }

  .pinned-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .pinned-kicker {
    display: block;
    font-size: 0.62rem;
    font-weight: 700;
    color: var(--p-cyan);
  }

  .pinned-left strong {
    font-size: 0.84rem;
    color: var(--p-text);
  }

  .pinned-clear {
    min-width: 30px;
    min-height: 30px;
    border-radius: 8px;
    border: 1px solid rgba(0, 229, 255, 0.22);
    background: transparent;
    color: var(--muted);
    padding: 2px;
  }

  /* Phase 1: Single-Viewport Focused Draft Cockpit */
  .dm-cockpit {
    position: fixed;
    top: 57px;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 25;
    display: flex;
    flex-direction: column;
    gap: 5px;
    overflow: hidden;
    background: var(--p-bg);
    padding: 6px 8px env(safe-area-inset-bottom);
  }

  .cockpit-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
    min-width: 0;
  }

  .turn-pill {
    padding: 4px 9px;
    border-radius: 999px;
    font-size: 0.66rem;
    font-weight: 800;
    white-space: nowrap;
    border: 1px solid rgba(0, 229, 255, 0.4);
    background: rgba(0, 123, 255, 0.24);
    color: var(--p-ice);
    flex-shrink: 0;
  }

  .turn-pill.turn-enemy {
    border-color: rgba(251, 113, 133, 0.55);
    background: rgba(159, 18, 57, 0.34);
    color: #fecdd3;
  }

  .top-winprob {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    justify-content: flex-end;
    font-size: 0.68rem;
    font-weight: 800;
  }

  .top-mode-note {
    font-size: 0.64rem;
    font-weight: 700;
    color: var(--muted);
    white-space: nowrap;
  }

  .wp-ally {
    color: var(--p-ice);
  }

  .wp-enemy {
    color: #fda4af;
  }

  .winprob-track {
    width: 100%;
    height: 5px;
    border-radius: 999px;
    background: rgba(244, 63, 94, 0.52);
    overflow: hidden;
  }

  .winprob-track--inline {
    max-width: 110px;
    height: 5px;
  }

  .winprob-track--lg {
    height: 8px;
  }

  .winprob-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--p-blue), var(--p-cyan));
  }

  .desktop-top-actions {
    display: none;
  }

  /* Mobile Compact 5v5 Broadcast Bar */
  .mobile-comp-bar {
    display: grid;
    gap: 4px;
    flex-shrink: 0;
    padding: 5px 6px;
    border-radius: 12px;
    border: 1px solid rgba(0, 229, 255, 0.18);
    background: rgba(6, 23, 46, 0.72);
  }

  .comp-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 5px;
    min-width: 0;
  }

  .mini-team {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 3px;
    flex: 1;
    min-width: 0;
  }

  .mini-slot {
    position: relative;
    height: 30px;
    border-radius: 7px;
    border: 1px solid rgba(0, 229, 255, 0.18);
    background: rgba(2, 7, 18, 0.75);
    display: grid;
    place-items: center;
    overflow: hidden;
  }

  .mini-team--enemy .mini-slot {
    border-color: rgba(251, 113, 133, 0.22);
  }

  .mini-slot.active-target {
    border-color: var(--p-cyan);
    box-shadow: 0 0 0 1px rgba(0, 229, 255, 0.45);
  }

  .mini-team--enemy .mini-slot.active-target {
    border-color: #fb7185;
    box-shadow: 0 0 0 1px rgba(251, 113, 133, 0.45);
  }

  .mini-lane {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    background: rgba(2, 7, 18, 0.86);
    color: var(--p-ice);
    font-size: 0.46rem;
    font-weight: 800;
    text-align: center;
    line-height: 1.1;
  }

  .mini-empty {
    font-size: 0.56rem;
    font-weight: 700;
    color: var(--muted);
  }

  .vs-sep {
    font-size: 0.58rem;
    font-weight: 800;
    color: var(--muted);
    flex-shrink: 0;
  }

  .comp-ban-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    min-width: 0;
  }

  .ban-mini-group {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
  }

  .ban-count {
    font-size: 0.56rem;
    font-weight: 800;
    color: #fda4af;
    margin-right: 2px;
  }

  .ban-mini-group--enemy .ban-count {
    margin-right: 0;
    margin-left: 2px;
  }

  .ban-dot {
    display: inline-flex;
    opacity: 0.85;
  }

  .need-pill,
  .ok-pill {
    font-size: 0.58rem;
    font-weight: 700;
    padding: 1px 7px;
    border-radius: 999px;
    white-space: nowrap;
  }

  .need-pill {
    border: 1px solid rgba(251, 191, 36, 0.34);
    background: rgba(120, 53, 15, 0.32);
    color: #fde68a;
  }

  .ok-pill {
    border: 1px solid rgba(74, 222, 128, 0.36);
    background: rgba(6, 50, 25, 0.55);
    color: #86efac;
  }

  /* Cockpit Workspace */
  .cockpit-workspace {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .side-roster {
    display: none;
  }

  .center-focus {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
    overflow: hidden;
  }

  /* Horizontal AI Mastermind Rail */
  .ai-rail-wrap {
    flex-shrink: 0;
    display: grid;
    gap: 4px;
  }

  .ai-rail-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .ai-title-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .ai-badge {
    font-size: 0.66rem;
    font-weight: 800;
    color: var(--p-ice);
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.34);
    background: rgba(0, 71, 199, 0.28);
  }

  .ai-syncing {
    font-size: 0.62rem;
    color: var(--muted);
  }

  .ai-subpills {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .ai-subpill {
    min-height: 26px;
    padding: 2px 9px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.18);
    background: rgba(6, 23, 46, 0.78);
    color: var(--muted);
    font-size: 0.64rem;
    font-weight: 700;
  }

  .ai-subpill.active {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-text);
  }

  .ai-rail {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
    padding-bottom: 1px;
  }

  .ai-rail::-webkit-scrollbar {
    display: none;
  }

  .ai-chip-skeleton {
    flex: 0 0 132px;
  }

  .ai-chip-card {
    flex: 0 0 132px;
    border: 1px solid rgba(0, 229, 255, 0.2);
    border-radius: 11px;
    background: rgba(6, 23, 46, 0.88);
    padding: 6px;
    display: grid;
    gap: 4px;
  }

  .ai-chip-card.ai-top {
    border-color: rgba(0, 229, 255, 0.5);
  }

  .ai-chip-top {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }

  .ai-rank {
    font-size: 0.62rem;
    font-weight: 800;
    color: var(--p-cyan);
    flex-shrink: 0;
  }

  .ai-chip-meta {
    display: grid;
    min-width: 0;
    flex: 1;
  }

  .ai-chip-meta strong {
    font-size: 0.7rem;
    color: var(--p-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ai-tier-row {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .ai-tier {
    font-size: 0.56rem;
    font-weight: 800;
    color: var(--p-ice);
  }

  .ai-wr-delta {
    font-size: 0.54rem;
    font-weight: 800;
    color: var(--muted);
  }

  .ai-wr-delta.is-pos {
    color: #5ef2b8;
  }

  .ai-wr-delta.is-neg {
    color: #fca5a5;
  }

  .ai-arch-pill {
    font-size: 0.58rem;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    border: 1px solid rgba(90, 247, 255, 0.24);
    background: rgba(6, 23, 46, 0.85);
    color: var(--p-ice);
  }

  .ai-dmg-warn {
    font-size: 0.58rem;
    font-weight: 800;
    padding: 1px 6px;
    border-radius: 999px;
    border: 1px solid rgba(251, 191, 36, 0.45);
    background: rgba(120, 53, 15, 0.35);
    color: #fde68a;
  }

  .ai-chip-sigs {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    font-size: 0.56rem;
    color: var(--muted);
  }

  .ai-chip-sigs b {
    color: var(--p-text);
  }

  .ai-chip-btns {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .ai-act-btn {
    flex: 1;
    min-height: 26px;
    padding: 2px 6px;
    border-radius: 7px;
    border: 1px solid var(--p-cyan);
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-text);
    font-size: 0.64rem;
    font-weight: 800;
  }

  .ai-act-btn.is-ban {
    border-color: rgba(251, 113, 133, 0.6);
    background: rgba(159, 18, 57, 0.36);
    color: #ffe4e6;
  }

  .ai-act-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .ai-info-btn {
    min-width: 26px;
    min-height: 26px;
    padding: 2px;
    border-radius: 7px;
    border: 1px solid rgba(0, 229, 255, 0.24);
    background: rgba(2, 7, 18, 0.68);
    color: var(--p-ice);
    font-size: 0.66rem;
    font-weight: 700;
    flex-shrink: 0;
  }

  .rail-error {
    font-size: 0.7rem;
    color: #ffc2c2;
  }

  /* Compact Filter Toolbar */
  .pool-toolbar {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
  }

  .pool-filter-strip {
    display: flex;
    align-items: center;
    gap: 4px;
    overflow-x: auto;
    flex: 1;
    min-width: 0;
    scrollbar-width: none;
  }

  .pool-filter-strip::-webkit-scrollbar {
    display: none;
  }

  .pchip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    min-height: 30px;
    padding: 3px 8px;
    border-radius: 8px;
    border: 1px solid rgba(0, 229, 255, 0.16);
    background: rgba(6, 23, 46, 0.78);
    color: #c7def5;
    font-size: 0.64rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .pchip img {
    width: 13px;
    height: 13px;
    object-fit: contain;
  }

  .pchip.selected {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.3);
    color: var(--p-text);
  }

  .toolbar-right {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .desktop-search {
    display: none;
  }

  .mode-switch-pill,
  .reset-mini {
    min-height: 30px;
    padding: 3px 8px;
    border-radius: 8px;
    border: 1px solid rgba(0, 229, 255, 0.28);
    background: var(--p-navy);
    color: var(--p-ice);
    font-size: 0.64rem;
    font-weight: 700;
  }

  /* Dense Scrollable Hero Pool */
  .pool-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-bottom: 64px;
    scrollbar-width: thin;
    scrollbar-color: rgba(0, 229, 255, 0.3) transparent;
  }

  .hero-grid {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 4px;
  }

  .hero-card {
    position: relative;
    border: 1px solid rgba(0, 229, 255, 0.14);
    background: rgba(6, 23, 46, 0.76);
    border-radius: 9px;
    padding: 4px 2px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    text-align: center;
    min-height: 52px;
  }

  .hero-card.is-taken {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .hero-tag {
    position: absolute;
    top: 2px;
    right: 2px;
    padding: 1px 3px;
    border-radius: 4px;
    background: rgba(2, 7, 18, 0.92);
    color: var(--muted);
    font-size: 0.45rem;
    font-weight: 800;
    z-index: 2;
  }

  .hero-name {
    font-size: 0.55rem;
    line-height: 1.1;
    color: var(--p-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }

  .pool-empty {
    border: 1px dashed rgba(0, 229, 255, 0.24);
    border-radius: 12px;
    padding: 18px;
    text-align: center;
    color: var(--muted);
    display: grid;
    gap: 8px;
    justify-items: center;
    font-size: 0.78rem;
  }

  /* Floating Bottom Bar & Floating Search Overlay (Mobile) */
  .floating-search-bar {
    position: fixed;
    left: 10px;
    right: 10px;
    bottom: calc(60px + env(safe-area-inset-bottom));
    z-index: 45;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    border-radius: 13px;
    border: 1px solid var(--p-cyan);
    background: rgba(6, 23, 46, 0.98);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6);
  }

  .fsearch-input {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    color: var(--p-text);
    font-size: 16px;
    outline: none;
    padding: 4px;
  }

  .fsearch-clear,
  .fsearch-done {
    min-height: 34px;
    padding: 4px 10px;
    border-radius: 8px;
    border: 1px solid rgba(0, 229, 255, 0.28);
    background: rgba(2, 7, 18, 0.75);
    color: var(--p-ice);
    font-size: 0.74rem;
    font-weight: 700;
  }

  .floating-bar {
    position: fixed;
    left: 10px;
    right: 10px;
    bottom: calc(8px + env(safe-area-inset-bottom));
    z-index: 40;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 5px 6px;
    border-radius: 14px;
    border: 1px solid rgba(0, 229, 255, 0.34);
    background: rgba(6, 23, 46, 0.94);
    backdrop-filter: blur(10px);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
  }

  .fbar-focus {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 36px;
    padding: 4px 8px;
    border-radius: 10px;
    border: 1px solid var(--p-cyan);
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-text);
    font-size: 0.68rem;
    font-weight: 700;
    white-space: nowrap;
    max-width: 120px;
    overflow: hidden;
  }

  .fbar-focus span {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .fbar-btn {
    flex: 1;
    min-height: 38px;
    padding: 5px 8px;
    border-radius: 10px;
    border: 1px solid rgba(0, 229, 255, 0.22);
    background: rgba(2, 7, 18, 0.72);
    color: var(--p-text);
    font-size: 0.72rem;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    white-space: nowrap;
    min-width: 0;
  }

  .fbar-btn.active {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-ice);
  }

  .fbar-btn:disabled {
    opacity: 0.38;
    cursor: not-allowed;
  }

  .fbar-query {
    font-size: 0.64rem;
    color: var(--p-ice);
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 48px;
  }

  /* Floating Modal Sheets (Board/Settings & AI Breakdown) */
  .sheet-wrap {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: grid;
    align-items: end;
    justify-items: center;
    padding: 12px;
  }

  .sheet-backdrop {
    position: fixed;
    inset: 0;
    border: none;
    border-radius: 0;
    background: rgba(2, 7, 18, 0.74);
    padding: 0;
  }

  .sheet-panel {
    position: relative;
    z-index: 2;
    width: 100%;
    max-width: 460px;
    max-height: 85dvh;
    overflow-y: auto;
    border-radius: 18px;
    border: 1px solid rgba(0, 229, 255, 0.34);
    background: var(--p-navy);
    padding: 14px;
    display: grid;
    gap: 11px;
    box-shadow: 0 18px 44px rgba(0, 0, 0, 0.65);
  }

  .sheet-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .sheet-head strong {
    display: block;
    font-size: 0.96rem;
    color: var(--p-text);
  }

  .sheet-head span {
    font-size: 0.72rem;
    color: var(--muted);
  }

  .sheet-hero-id {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .sheet-close {
    min-width: 34px;
    min-height: 34px;
    border-radius: 9px;
    border: 1px solid rgba(0, 229, 255, 0.24);
    background: rgba(2, 7, 18, 0.6);
    color: var(--p-text);
    font-size: 0.85rem;
  }

  .sheet-engine-row {
    display: grid;
    gap: 5px;
    font-size: 0.74rem;
    font-weight: 700;
    color: var(--p-ice);
  }

  .sheet-rosters {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .sheet-roster-col {
    border: 1px solid rgba(0, 229, 255, 0.2);
    border-radius: 12px;
    background: rgba(2, 7, 18, 0.56);
    padding: 9px;
    display: grid;
    gap: 5px;
    align-content: start;
  }

  .sheet-roster-col--enemy {
    border-color: rgba(251, 113, 133, 0.28);
  }

  .sheet-roster-col strong {
    font-size: 0.78rem;
    color: var(--p-ice);
  }

  .sheet-roster-col--enemy strong {
    color: #fda4af;
  }

  .sheet-roster-col small {
    font-size: 0.66rem;
    color: var(--muted);
    line-height: 1.3;
  }

  .sheet-slot {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.72rem;
  }

  .sheet-slot span {
    font-size: 0.62rem;
    font-weight: 800;
    color: var(--muted);
    min-width: 28px;
  }

  .sheet-slot b {
    color: var(--p-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sheet-cover {
    font-size: 0.74rem;
    font-weight: 700;
    color: var(--p-ice);
  }

  .sheet-delta {
    margin: 0;
    font-size: 0.74rem;
    font-weight: 800;
    color: var(--muted);
  }

  .sheet-delta.is-pos {
    color: #5ef2b8;
  }

  .sheet-dmg-warn {
    margin: 0;
    padding: 6px 8px;
    border-radius: 8px;
    border: 1px solid rgba(251, 191, 36, 0.38);
    background: rgba(120, 53, 15, 0.28);
    color: #fde68a;
    font-size: 0.72rem;
    font-weight: 600;
  }

  .sheet-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .comfort-star {
    color: #fbbf24;
    font-size: 0.64rem;
    line-height: 1;
  }

  .hero-card.is-comfort {
    border-color: rgba(251, 191, 36, 0.34);
  }

  .hero-pool-star {
    position: absolute;
    top: 2px;
    left: 3px;
    color: #fbbf24;
    font-size: 0.56rem;
    line-height: 1;
    z-index: 2;
  }

  .qlink.qlink-on {
    border-color: rgba(251, 191, 36, 0.6);
    background: rgba(120, 53, 15, 0.32);
    color: #fde68a;
  }

  .qlink.qlink-warn {
    border-color: rgba(251, 113, 133, 0.55);
    background: rgba(136, 19, 55, 0.32);
    color: #fecdd3;
  }

  .sheet-links {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .signal-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
  }

  .sig-box {
    border: 1px solid rgba(0, 229, 255, 0.14);
    border-radius: 8px;
    background: rgba(2, 7, 18, 0.58);
    padding: 6px;
    display: grid;
    gap: 3px;
  }

  .sig-head {
    display: flex;
    justify-content: space-between;
    font-size: 0.62rem;
    color: var(--muted);
  }

  .sig-head strong {
    color: var(--p-ice);
  }

  .sig-bar {
    height: 3px;
    border-radius: 999px;
    background: rgba(110, 168, 196, 0.2);
    overflow: hidden;
  }

  .sig-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--p-blue), var(--p-cyan));
  }

  .drawer-reasons {
    margin: 0;
    padding-left: 16px;
    display: grid;
    gap: 4px;
    font-size: 0.76rem;
    color: #d6eafc;
  }

  .qlink {
    min-height: 36px;
    padding: 5px 10px;
    border-radius: 9px;
    border: 1px solid rgba(0, 229, 255, 0.26);
    background: rgba(2, 7, 18, 0.66);
    color: #cfe6fb;
    font-size: 0.74rem;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
  }

  .act-pill {
    min-height: 38px;
    padding: 6px 14px;
    border-radius: 10px;
    border: 1px solid var(--p-cyan);
    background: rgba(0, 123, 255, 0.3);
    color: var(--p-text);
    font-size: 0.78rem;
    font-weight: 800;
  }

  .act-pill--ban {
    border-color: rgba(251, 113, 133, 0.6);
    background: rgba(159, 18, 57, 0.36);
    color: #ffe4e6;
  }

  .hud-btn {
    min-height: 38px;
    padding: 6px 12px;
    border-radius: 10px;
    border: 1px solid rgba(0, 229, 255, 0.26);
    background: rgba(2, 7, 18, 0.72);
    color: var(--p-text);
    font-size: 0.76rem;
    font-weight: 700;
  }

  .hud-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .hud-btn--danger {
    border-color: rgba(255, 130, 130, 0.34);
    background: rgba(120, 32, 44, 0.42);
    color: #ffd7da;
  }

  .engine-select {
    min-height: 36px;
    border-radius: 9px;
    border: 1px solid rgba(0, 229, 255, 0.3);
    background: var(--p-navy);
    color: var(--p-text);
    font-size: 0.76rem;
    font-weight: 600;
    padding: 5px 8px;
  }

  .engine-select--full {
    width: 100%;
    min-height: 44px;
    font-size: 0.84rem;
    padding: 8px 12px;
  }

  /* Post-Draft Stage */
  .postdraft-stage {
    display: grid;
    gap: 14px;
    padding-bottom: 24px;
  }

  .tuner-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
  }

  .tuner-head h2 {
    font-size: 1.08rem;
    color: var(--p-text);
  }

  .tuner-head p {
    font-size: 0.76rem;
    color: var(--muted);
  }

  .tuner-btns {
    display: flex;
    gap: 8px;
  }

  .tuner-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }

  .tuner-team {
    border: 1px solid rgba(0, 229, 255, 0.22);
    border-radius: 16px;
    background: rgba(6, 23, 46, 0.82);
    padding: 12px;
    display: grid;
    gap: 9px;
  }

  .tuner-team--enemy {
    border-color: rgba(251, 113, 133, 0.28);
  }

  .tuner-team-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .tuner-team-head h3 {
    font-size: 0.94rem;
    color: var(--p-text);
  }

  .need-tag,
  .ok-tag {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 0.66rem;
    font-weight: 700;
  }

  .need-tag {
    border: 1px solid rgba(251, 191, 36, 0.36);
    background: rgba(120, 53, 15, 0.32);
    color: #fde68a;
  }

  .ok-tag {
    border: 1px solid rgba(74, 222, 128, 0.38);
    background: rgba(6, 50, 25, 0.55);
    color: #86efac;
  }

  .lane-slot-list {
    display: grid;
    gap: 7px;
  }

  .lane-slot-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 46px;
    padding: 6px 10px;
    border-radius: 11px;
    border: 1px solid rgba(0, 229, 255, 0.16);
    background: rgba(2, 7, 18, 0.62);
    color: var(--p-text);
  }

  .lane-slot-btn.selected {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.26);
  }

  .lane-tag {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 74px;
    font-size: 0.72rem;
    font-weight: 800;
    color: var(--p-ice);
  }

  .lane-tag img {
    width: 16px;
    height: 16px;
    object-fit: contain;
  }

  .slot-hero {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    min-width: 0;
  }

  .slot-hero strong {
    font-size: 0.84rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .slot-empty {
    font-size: 0.76rem;
    color: var(--muted);
    flex: 1;
    text-align: left;
  }

  .swap-cue {
    font-size: 0.62rem;
    font-weight: 800;
    color: var(--muted);
  }

  .analyze-cta {
    width: 100%;
    min-height: 48px;
    border-radius: 14px;
    border: 1px solid var(--p-cyan);
    background: linear-gradient(135deg, var(--p-blue), var(--p-royal));
    color: var(--p-text);
    font-size: 0.9rem;
    font-weight: 800;
  }

  .verdict-card {
    border: 1px solid rgba(0, 229, 255, 0.3);
    border-radius: 18px;
    background: rgba(6, 23, 46, 0.9);
    padding: 14px;
    display: grid;
    gap: 12px;
  }

  .verdict-head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }

  .verdict-kicker {
    font-size: 0.68rem;
    font-weight: 700;
    color: var(--p-cyan);
  }

  .verdict-head h2 {
    font-size: 1.12rem;
    color: var(--p-text);
  }

  .verdict-probs {
    display: flex;
    gap: 12px;
    font-size: 0.86rem;
    font-weight: 800;
  }

  .comp-metrics {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 7px;
  }

  .comp-box {
    border: 1px solid rgba(0, 229, 255, 0.14);
    border-radius: 10px;
    background: rgba(2, 7, 18, 0.56);
    padding: 8px;
    display: grid;
    gap: 2px;
  }

  .comp-box span {
    font-size: 0.64rem;
    color: var(--muted);
  }

  .comp-box strong {
    font-size: 0.78rem;
    color: var(--p-text);
  }

  .verdict-teams {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }

  .verdict-team-box {
    border: 1px solid rgba(0, 229, 255, 0.16);
    border-radius: 12px;
    background: rgba(2, 7, 18, 0.56);
    padding: 10px;
    display: grid;
    gap: 7px;
  }

  .verdict-team-box h3 {
    font-size: 0.86rem;
    color: var(--p-text);
  }

  .verdict-lanes {
    font-size: 0.72rem;
    color: var(--muted);
  }

  .pair-list {
    display: grid;
    gap: 6px;
  }

  .pair-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .pair-heroes {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 0.74rem;
    color: var(--p-text);
  }

  .pair-vs {
    color: var(--p-cyan);
  }

  .pair-score {
    font-size: 0.72rem;
    font-weight: 800;
    color: var(--p-ice);
  }

  .key-factors h3 {
    font-size: 0.84rem;
    color: var(--p-ice);
    margin-bottom: 4px;
  }

  .key-factors ul {
    margin: 0;
    padding-left: 16px;
    display: grid;
    gap: 4px;
    font-size: 0.76rem;
    color: #d6eafc;
  }

  .error-banner {
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid rgba(255, 130, 130, 0.35);
    background: rgba(120, 32, 44, 0.35);
    color: #ffc2c2;
    font-size: 0.8rem;
  }

  @media (max-height: 700px) and (max-width: 1023px) {
    .dm-cockpit {
      gap: 3px;
      padding-top: 4px;
    }

    .mobile-comp-bar {
      padding: 4px 5px;
    }

    .mini-slot {
      height: 26px;
    }

    .ai-chip-card {
      padding: 5px;
      gap: 3px;
    }

    .hero-grid {
      gap: 3px;
    }

    .hero-card {
      min-height: 46px;
      padding: 3px 2px;
    }
  }

  /* Desktop Single-Viewport Broadcast Cockpit (>= 1024px) */
  @media (min-width: 1024px) {
    .setup-card {
      max-width: 720px;
      margin: 0 auto;
      padding: 22px;
    }

    .side-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .dm-cockpit {
      position: static;
      height: calc(100vh - 48px);
      border: 1px solid rgba(0, 229, 255, 0.22);
      border-radius: 20px;
      background: rgba(6, 23, 46, 0.56);
      padding: 12px;
      gap: 10px;
    }

    .mobile-comp-bar,
    .floating-bar,
    .floating-search-bar {
      display: none;
    }

    .desktop-top-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .cockpit-workspace {
      display: grid;
      grid-template-columns: 206px minmax(0, 1fr) 206px;
      gap: 10px;
    }

    .side-roster {
      display: grid;
      gap: 8px;
      align-content: start;
      border: 1px solid rgba(0, 229, 255, 0.2);
      border-radius: 14px;
      background: rgba(2, 7, 18, 0.55);
      padding: 10px;
      height: 100%;
      overflow-y: auto;
    }

    .side-roster--enemy {
      border-color: rgba(251, 113, 133, 0.26);
    }

    .roster-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .roster-head h3 {
      font-size: 0.86rem;
      color: var(--p-text);
    }

    .roster-head span {
      font-size: 0.7rem;
      font-weight: 700;
      color: var(--muted);
    }

    .roster-slots {
      display: grid;
      gap: 5px;
    }

    .roster-slot {
      display: flex;
      align-items: center;
      gap: 7px;
      min-height: 38px;
      padding: 4px 7px;
      border-radius: 9px;
      border: 1px solid rgba(0, 229, 255, 0.14);
      background: rgba(6, 23, 46, 0.72);
    }

    .roster-slot.target {
      border-color: var(--p-cyan);
      background: rgba(0, 71, 199, 0.24);
    }

    .side-roster--enemy .roster-slot.target {
      border-color: #fb7185;
      background: rgba(136, 19, 55, 0.24);
    }

    .roster-lane {
      font-size: 0.62rem;
      font-weight: 800;
      color: var(--p-ice);
      min-width: 28px;
    }

    .side-roster--enemy .roster-lane {
      color: #fda4af;
    }

    .roster-name {
      font-size: 0.76rem;
      font-weight: 700;
      color: var(--p-text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .roster-wait {
      font-size: 0.7rem;
      color: var(--muted);
    }

    .roster-bans {
      display: grid;
      gap: 5px;
      padding-top: 6px;
      border-top: 1px solid rgba(0, 229, 255, 0.14);
    }

    .roster-bans small {
      font-size: 0.66rem;
      font-weight: 700;
      color: var(--muted);
    }

    .roster-ban-row {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }

    .ai-chip-card {
      flex: 0 0 148px;
    }

    .desktop-search {
      display: block;
      width: 150px;
      min-height: 30px;
      padding: 4px 9px;
      border-radius: 8px;
      border: 1px solid rgba(0, 229, 255, 0.24);
      background: var(--p-navy);
      color: var(--p-text);
      font-size: 0.74rem;
      outline: none;
    }

    .pool-scroll {
      padding-bottom: 6px;
    }

    .hero-grid {
      grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
      gap: 6px;
    }

    .hero-card {
      min-height: 62px;
      padding: 6px 4px;
    }

    .hero-name {
      font-size: 0.62rem;
    }

    .sheet-wrap {
      align-items: center;
    }

    .tuner-grid,
    .verdict-teams {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
