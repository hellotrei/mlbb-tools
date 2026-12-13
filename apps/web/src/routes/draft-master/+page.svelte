<script lang="ts">
  import { browser } from "$app/environment";
  import { page } from "$app/stores";
  import { onMount } from "svelte";
  import {
    buildRolePoolMap,
    DRAFT_LANES,
    evaluateDraftFeasibility,
    type DraftFeasibilityResult,
    type DraftLane
  } from "@mlbb/shared";
  import { HeroAvatar, Skeleton } from "@mlbb/ui";
  import { apiUrl } from "$lib/api";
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
  type MobileTab = "mastermind" | "pool" | "board";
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

  type RecommendationRow = {
    mlid: number;
    score: number;
    reasons?: string[];
    tier?: string;
    pickPhase?: "meta" | "flex" | "counter";
    breakdown?: RecommendationBreakdown;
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

  const MODE_META: Array<{ id: DraftMode; label: string; desc: string }> = [
    { id: "ranked", label: "Ranked", desc: "Mythic Glory · 10 Bans" },
    { id: "tournament", label: "Tournament", desc: "Pro 5v5 · 2-Phase Ban" },
    { id: "custom", label: "Custom", desc: "5v5 Pro Sequence" }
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

  let mobileTab: MobileTab = "mastermind";
  let mastermindFilter: MastermindFilter = "recommended";
  let expandedRecMlid: number | null = null;
  let poolSearchQuery = "";
  let poolRoleFilter = "";
  let poolLaneFilter = "";
  let showBackToTop = false;
  let poolSearchEl: HTMLInputElement | null = null;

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

  onMount(() => {
    didMount = true;
    const onScroll = () => {
      showBackToTop = window.scrollY > 420;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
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
    mpl_ph_s18: $mplPhS18Status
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

  $: activeSideFeas =
    currentAction?.side === "enemy" ? activeEnemyFeas : activeAllyFeas;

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
    if (poolRoleFilter && !heroRoles(hero).includes(poolRoleFilter)) return false;
    if (poolLaneFilter && !hero.lanes.includes(poolLaneFilter)) return false;
    if (poolSearchQuery.trim() && !hero.name.toLowerCase().includes(poolSearchQuery.trim().toLowerCase())) {
      return false;
    }
    return true;
  });

  $: hasPoolFilter = Boolean(poolRoleFilter || poolLaneFilter || poolSearchQuery.trim());

  $: pinnedHero = pinnedHeroMlid !== null ? heroMap.get(pinnedHeroMlid) ?? null : null;
  $: pinnedHeroAvailable = pinnedHero ? !takenSet.has(pinnedHero.mlid) : false;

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
    const lanes = h.lanes.map((l) => l.toUpperCase()).join(" · ");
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
    if (bannedSet.has(mlid)) return { disabled: true, reason: "Banned", tag: "BANNED" };
    if (pickedSet.has(mlid)) return { disabled: true, reason: "Already picked", tag: "PICKED" };
    if (!currentAction) return { disabled: true, reason: "Draft complete", tag: null };

    if (currentAction.type === "pick") {
      const sidePicks = currentAction.side === "ally" ? allyPicks : enemyPicks;
      const hero = heroMap.get(mlid);
      if (hero && hero.lanes.length > 0 && sidePicks.length < 5) {
        const nextFeas = evaluateDraftFeasibility([...sidePicks, mlid], rolePoolMap);
        if (!nextFeas.isFeasible && nextFeas.unassignedHeroes.includes(mlid)) {
          return { disabled: true, reason: "No open lane slot", tag: "LANE FULL" };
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

  function shortMetricSummary(row: RecommendationRow): string {
    if (row.reasons && row.reasons.length > 0) return row.reasons[0];
    const covered = heroCoveredMissingLanes(row.mlid);
    if (covered.length > 0) {
      return `Covers open ${covered.map((l) => l.toUpperCase()).join(" / ")} slot.`;
    }
    return currentAction?.type === "ban"
      ? "High-impact denial target against current board."
      : "Strong meta and board synergy fit.";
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
      analyzeError = "Failed to load draft intelligence for current turn.";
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
      poolSearchEl?.blur();
    }
    expandedRecMlid = null;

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
    expandedRecMlid = null;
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
    expandedRecMlid = null;
    mobileTab = "mastermind";
    mastermindFilter = "recommended";
    poolSearchQuery = "";
    poolRoleFilter = "";
    poolLaneFilter = "";
    lastAutoAnalyzeKey = "";
  }

  function choosePickOrder(order: PickOrder) {
    allyPickOrder = order;
    turnIndex = 0;
    actionProgress = 0;
    mobileTab = "mastermind";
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

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
</script>

<svelte:head>
  <title>Draft Arena Room — AI 5v5 Draft Mastermind</title>
</svelte:head>

<section class="dm-root">
  {#if allyPickOrder === null}
    <!-- ── Phase 0: Draft Setup Console ── -->
    <div class="setup-card">
      <div class="setup-head">
        <h1 class="setup-title">Draft Arena Mastermind</h1>
        <p class="setup-sub">
          Simulate 5v5 MLBB pick-ban phases powered by live tier, counter, lane feasibility, and matchup engines.
        </p>
      </div>

      {#if pinnedHero}
        <div class="pinned-banner">
          <div class="pinned-left">
            <HeroAvatar name={pinnedHero.name} imageKey={pinnedHero.imageKey} size={32} />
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
  {:else}
    <!-- ── Phase 1 & 2: Active Drafting / Post-Draft Tactical Console ── -->
    <div class="mobile-hud">
      <div class="hud-top-row">
        <div
          class="turn-pill"
          class:turn-ally={currentAction?.side === "ally"}
          class:turn-enemy={currentAction?.side === "enemy"}
          class:turn-done={isPostDraft}
        >
          {#if currentAction}
            <span>
              {currentAction.side === "ally" ? "ALLY" : "ENEMY"} {currentAction.type.toUpperCase()} · {actionProgress + 1}/{currentAction.count}
            </span>
          {:else}
            <span>DRAFT COMPLETE</span>
          {/if}
        </div>

        <div class="hud-actions">
          <button
            type="button"
            class="hud-btn"
            disabled={draftHistory.length === 0}
            on:click={undoLastAction}
          >
            Undo
          </button>
          <button type="button" class="hud-btn hud-btn--danger" on:click={resetDraft}>
            Reset
          </button>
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
        </div>
      </div>

      {#if payload?.draftProbability && (allyPicks.length > 0 || enemyPicks.length > 0)}
        <div class="winprob-strip" aria-label="Live draft win probability">
          <div class="winprob-labels">
            <span class="wp-ally">Ally {payload.draftProbability.allyWinProb.toFixed(0)}%</span>
            <span class="wp-enemy">Enemy {payload.draftProbability.enemyWinProb.toFixed(0)}%</span>
          </div>
          <div class="winprob-track" aria-hidden="true">
            <div class="winprob-fill" style={`width:${Math.max(5, Math.min(95, payload.draftProbability.allyWinProb))}%`}></div>
          </div>
        </div>
      {/if}

      {#if currentAction}
        <!-- Compact 5v5 Broadcast Strip -->
        <div class="broadcast-strip">
          <div class="mini-team mini-team--ally">
            {#each allySlotMlids as mlid, i}
              <div
                class="mini-slot"
                class:active-target={currentAction.type === "pick" && currentAction.side === "ally" && allySlotMlids.indexOf(null) === i}
              >
                {#if mlid}
                  <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={28} />
                {:else}
                  <span class="mini-empty">A{i + 1}</span>
                {/if}
              </div>
            {/each}
          </div>

          <span class="vs-sep">VS</span>

          <div class="mini-team mini-team--enemy">
            {#each enemySlotMlids as mlid, i}
              <div
                class="mini-slot"
                class:active-target={currentAction.type === "pick" && currentAction.side === "enemy" && enemySlotMlids.indexOf(null) === i}
              >
                {#if mlid}
                  <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={28} />
                {:else}
                  <span class="mini-empty">E{i + 1}</span>
                {/if}
              </div>
            {/each}
          </div>
        </div>

        <div class="hud-meta-line">
          <div class="hud-bans">
            <span class="ban-tag">Bans: {allyBans.length + enemyBans.length}</span>
            {#if activeSideFeas.missingRoles.length > 0}
              <span class="need-tag">
                {currentAction.side === "ally" ? "Ally" : "Enemy"} needs: {activeSideFeas.missingRoles.map((l) => l.toUpperCase()).join(" · ")}
              </span>
            {/if}
          </div>
        </div>

        <!-- 3-Tab Mobile Switcher -->
        <div class="mobile-tabs" role="tablist" aria-label="Draft views">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "mastermind"}
            class="mobile-tab"
            class:active={mobileTab === "mastermind"}
            on:click={() => (mobileTab = "mastermind")}
          >
            AI Mastermind
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "pool"}
            class="mobile-tab"
            class:active={mobileTab === "pool"}
            on:click={() => (mobileTab = "pool")}
          >
            Hero Pool
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "board"}
            class="mobile-tab"
            class:active={mobileTab === "board"}
            on:click={() => (mobileTab = "board")}
          >
            Board ({allyPicks.length + enemyPicks.length}/10)
          </button>
        </div>
      {/if}
    </div>

    <!-- Desktop Top Console Header (>= 1024px) -->
    <header class="desktop-hud">
      <div class="desktop-hud-left">
        <div
          class="turn-pill"
          class:turn-ally={currentAction?.side === "ally"}
          class:turn-enemy={currentAction?.side === "enemy"}
          class:turn-done={isPostDraft}
        >
          {#if currentAction}
            <span>{currentAction.text} ({actionProgress + 1}/{currentAction.count})</span>
          {:else}
            <span>All 10 Picks Locked · Tactical Review</span>
          {/if}
        </div>
        {#if payload?.draftProbability && (allyPicks.length > 0 || enemyPicks.length > 0)}
          <div class="desktop-wp">
            <span class="wp-ally">Ally {payload.draftProbability.allyWinProb.toFixed(0)}%</span>
            <div class="winprob-track winprob-track--sm" aria-hidden="true">
              <div class="winprob-fill" style={`width:${Math.max(5, Math.min(95, payload.draftProbability.allyWinProb))}%`}></div>
            </div>
            <span class="wp-enemy">Enemy {payload.draftProbability.enemyWinProb.toFixed(0)}%</span>
          </div>
        {/if}
      </div>

      <div class="desktop-hud-right">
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
        <button type="button" class="hud-btn" disabled={draftHistory.length === 0} on:click={undoLastAction}>
          Undo
        </button>
        <button type="button" class="hud-btn hud-btn--danger" on:click={resetDraft}>
          Reset Draft
        </button>
      </div>
    </header>

    {#if isPostDraft}
      <!-- ── Phase 2: Post-Draft Lane Swap Tuner & Winning Condition ── -->
      <div class="postdraft-stage">
        <div class="tuner-head">
          <div>
            <h2>Lane Assignment &amp; Winning Condition</h2>
            <p>Tap two hero slots on either side to swap lanes before analyzing final matchup edge.</p>
          </div>
          <div class="tuner-btns">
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
                  <span class="need-tag">Missing: {team.feas.missingRoles.map((l) => l.toUpperCase()).join(", ")}</span>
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
      <!-- ── Phase 1: 3-Column Desktop / Tabbed Mobile Draft Stage ── -->
      <div class="draft-stage">
        <!-- Left Board (Ally) -->
        <aside class="board-col board-col--ally" class:mobile-hidden={mobileTab !== "board"}>
          <div class="board-head">
            <h3>Ally (Blue)</h3>
            <span>{allyPicks.length}/5 Picks</span>
          </div>
          <div class="board-slots">
            {#each allySlotMlids as mlid, i}
              {@const assignedLane = mlid ? activeAllyFeas.heroToLane[mlid] : null}
              <div
                class="board-slot"
                class:filled={mlid !== null}
                class:target={currentAction.type === "pick" && currentAction.side === "ally" && allySlotMlids.indexOf(null) === i}
              >
                <span class="slot-idx">{assignedLane ? assignedLane.toUpperCase() : `P${i + 1}`}</span>
                {#if mlid}
                  <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={34} />
                  <span class="slot-name">{heroName(mlid)}</span>
                {:else}
                  <span class="slot-wait">Open slot</span>
                {/if}
              </div>
            {/each}
          </div>
          <div class="board-bans">
            <small>Ally Bans ({allyBans.length})</small>
            {#if allyBans.length > 0}
              <div class="ban-chips">
                {#each allyBans as mlid}
                  <span class="ban-chip">
                    <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={20} />
                    <span>{heroName(mlid)}</span>
                  </span>
                {/each}
              </div>
            {:else}
              <p class="ban-empty">No bans yet</p>
            {/if}
          </div>
        </aside>

        <!-- Center Stage: AI Mastermind + Hero Pool -->
        <div class="center-col">
          <!-- Tab 1: AI Mastermind -->
          <section class="stage-panel" class:mobile-hidden={mobileTab !== "mastermind"}>
            <div class="panel-head">
              <div>
                <h2>AI Mastermind</h2>
                <p>
                  {currentAction.type === "ban"
                    ? "Priority denial & protection targets for this ban phase."
                    : "Highest-impact picks ranked by tier, counter, synergy & lane fit."}
                </p>
              </div>
              <div class="subfilter-pills">
                {#if currentAction.type === "ban"}
                  <button
                    type="button"
                    class="subpill"
                    class:active={mastermindFilter === "recommended"}
                    on:click={() => (mastermindFilter = "recommended")}
                  >
                    Best Bans
                  </button>
                  <button
                    type="button"
                    class="subpill"
                    class:active={mastermindFilter === "meta"}
                    on:click={() => (mastermindFilter = "meta")}
                  >
                    Meta Threats
                  </button>
                {:else}
                  <button
                    type="button"
                    class="subpill"
                    class:active={mastermindFilter === "recommended"}
                    on:click={() => (mastermindFilter = "recommended")}
                  >
                    Best Overall
                  </button>
                  <button
                    type="button"
                    class="subpill"
                    class:active={mastermindFilter === "meta"}
                    on:click={() => (mastermindFilter = "meta")}
                  >
                    Meta / Flex
                  </button>
                  <button
                    type="button"
                    class="subpill"
                    class:active={mastermindFilter === "counter"}
                    on:click={() => (mastermindFilter = "counter")}
                  >
                    Counters
                  </button>
                {/if}
              </div>
            </div>

            {#if pinnedHero && pinnedHeroAvailable}
              {@const pinnedState = actionStateFor(pinnedHero.mlid)}
              <div class="pinned-banner pinned-banner--inline">
                <div class="pinned-left">
                  <HeroAvatar name={pinnedHero.name} imageKey={pinnedHero.imageKey} size={32} />
                  <div>
                    <span class="pinned-kicker">Focus Hero</span>
                    <strong>{pinnedHero.name}</strong>
                  </div>
                </div>
                <div class="pinned-actions">
                  <button
                    type="button"
                    class="act-pill"
                    disabled={pinnedState.disabled}
                    on:click={() => applyHero(pinnedHero.mlid)}
                  >
                    {pinnedState.disabled ? pinnedState.tag : currentAction.type === "ban" ? "Ban Now" : "Pick Now"}
                  </button>
                  <button type="button" class="pinned-clear" on:click={clearPinnedHero} aria-label="Clear focus hero">
                    ✕
                  </button>
                </div>
              </div>
            {/if}

            {#if analyzeError}
              <p class="error-banner" role="alert">{analyzeError}</p>
            {/if}

            {#if loading && activeRecommendations.length === 0}
              <div class="skeleton-stack">
                <Skeleton height="112px" />
                <Skeleton height="112px" />
                <Skeleton height="112px" />
              </div>
            {:else if activeRecommendations.length > 0}
              <div class="rec-feed">
                {#each activeRecommendations as row, idx (row.mlid)}
                  {@const state = actionStateFor(row.mlid)}
                  {@const isExpanded = expandedRecMlid === row.mlid}
                  {@const b = row.breakdown}
                  <article class="rec-card" class:expanded={isExpanded}>
                    <div class="rec-card-top">
                      <button
                        type="button"
                        class="rec-expand-area"
                        aria-expanded={isExpanded}
                        on:click={() => (expandedRecMlid = isExpanded ? null : row.mlid)}
                      >
                        <span class="rank-badge" class:rank-top={idx === 0}>#{idx + 1}</span>
                        <HeroAvatar name={heroName(row.mlid)} imageKey={heroImage(row.mlid)} size={44} />
                        <div class="rec-identity">
                          <div class="rec-name-line">
                            <strong>{heroName(row.mlid)}</strong>
                            <span class="tier-pill">{tierLabel(row.score, row.tier)}</span>
                            {#if row.pickPhase && currentAction.type === "pick"}
                              <span class="phase-chip">{row.pickPhase}</span>
                            {/if}
                          </div>
                          <span class="rec-sub">{heroMetaSub(row.mlid)}</span>
                        </div>
                      </button>

                      <button
                        type="button"
                        class="act-pill"
                        class:act-pill--ban={currentAction.type === "ban"}
                        disabled={state.disabled}
                        on:click={() => applyHero(row.mlid)}
                      >
                        {state.disabled ? (state.tag ?? "LOCKED") : currentAction.type === "ban" ? "Ban" : "Pick"}
                      </button>
                    </div>

                    {#if b}
                      <div class="signal-grid">
                        {#if currentAction.type === "ban"}
                          {#each [
                            { label: "Deny", val: breakdownPct(b.denialValue ?? b.denyValue) },
                            { label: "Protect", val: breakdownPct(b.protectionValue) },
                            { label: "Tier", val: breakdownPct(b.tierPower) },
                            { label: "Counter", val: breakdownPct(b.counterImpact) }
                          ] as sig}
                            <div class="sig-box">
                              <div class="sig-head"><span>{sig.label}</span><strong>{sig.val}%</strong></div>
                              <div class="sig-bar" aria-hidden="true"><div class="sig-fill" style={`width:${sig.val}%`}></div></div>
                            </div>
                          {/each}
                        {:else}
                          {#each [
                            { label: "Tier", val: breakdownPct(b.tierPower) },
                            { label: "Counter", val: breakdownPct(b.counterImpact) },
                            { label: "Synergy", val: breakdownPct(b.synergyValue) },
                            { label: "Lane Fit", val: breakdownPct(b.laneCoverage ?? b.feasibilityGain) }
                          ] as sig}
                            <div class="sig-box">
                              <div class="sig-head"><span>{sig.label}</span><strong>{sig.val}%</strong></div>
                              <div class="sig-bar" aria-hidden="true"><div class="sig-fill" style={`width:${sig.val}%`}></div></div>
                            </div>
                          {/each}
                        {/if}
                      </div>
                    {/if}

                    <button
                      type="button"
                      class="rec-reason-toggle"
                      aria-expanded={isExpanded}
                      on:click={() => (expandedRecMlid = isExpanded ? null : row.mlid)}
                    >
                      <span>{shortMetricSummary(row)}</span>
                      <span class="chevron" aria-hidden="true">{isExpanded ? "▲" : "▼"}</span>
                    </button>

                    {#if isExpanded}
                      <div class="rec-drawer">
                        {#if row.reasons && row.reasons.length > 0}
                          <ul class="drawer-reasons">
                            {#each row.reasons as r}
                              <li>{r}</li>
                            {/each}
                          </ul>
                        {/if}
                        <div class="drawer-links">
                          <a class="qlink" href={`/hero-statistics?hero=${row.mlid}`}>Stats</a>
                          <a class="qlink" href={`/counter-pick?hero=${row.mlid}`}>Counter →</a>
                        </div>
                      </div>
                    {/if}
                  </article>
                {/each}
              </div>
            {:else}
              <p class="pool-empty">No recommendations returned for this turn. Pick directly from Hero Pool.</p>
            {/if}
          </section>

          <!-- Tab 2: Hero Pool -->
          <section class="stage-panel" class:mobile-hidden={mobileTab !== "pool"}>
            <div class="pool-controls">
              <div class="search-row">
                <div class="search-wrap">
                  <input
                    bind:this={poolSearchEl}
                    class="search-input"
                    type="search"
                    placeholder={`Search hero to ${currentAction.type}…`}
                    bind:value={poolSearchQuery}
                    autocomplete="off"
                    spellcheck="false"
                  />
                  {#if poolSearchQuery}
                    <button
                      type="button"
                      class="search-clear"
                      on:click={() => (poolSearchQuery = "")}
                      aria-label="Clear search"
                    >
                      ✕
                    </button>
                  {/if}
                </div>
                {#if hasPoolFilter}
                  <button type="button" class="reset-btn" on:click={resetPoolFilters}>Reset</button>
                {/if}
              </div>

              <div class="filter-strip" aria-label="Filter hero pool">
                {#each LANES as lane}
                  <button
                    type="button"
                    class="filter-chip"
                    class:selected={poolLaneFilter === lane}
                    on:click={() => (poolLaneFilter = poolLaneFilter === lane ? "" : lane)}
                    aria-pressed={poolLaneFilter === lane}
                  >
                    <img src={LANE_ICON_PATHS[lane]} alt="" loading="lazy" />
                    <span>{lane.toUpperCase()}</span>
                  </button>
                {/each}
                <span class="filter-divider" aria-hidden="true"></span>
                {#each ROLES as role}
                  <button
                    type="button"
                    class="filter-chip"
                    class:selected={poolRoleFilter === role}
                    on:click={() => (poolRoleFilter = poolRoleFilter === role ? "" : role)}
                    aria-pressed={poolRoleFilter === role}
                  >
                    <img src={ROLE_ICON_PATHS[role]} alt="" loading="lazy" />
                    <span>{roleLabel(role)}</span>
                  </button>
                {/each}
              </div>
            </div>

            {#if filteredPoolHeroes.length > 0}
              <div class="hero-grid">
                {#each filteredPoolHeroes as hero (hero.mlid)}
                  {@const st = actionStateFor(hero.mlid)}
                  <button
                    type="button"
                    class="hero-card"
                    class:is-taken={st.disabled}
                    disabled={st.disabled}
                    title={st.reason ?? hero.name}
                    on:click={() => applyHero(hero.mlid)}
                  >
                    {#if st.tag}
                      <span class="hero-tag">{st.tag}</span>
                    {/if}
                    <HeroAvatar name={hero.name} imageKey={hero.imageKey} size={40} />
                    <span class="hero-name">{hero.name}</span>
                  </button>
                {/each}
              </div>
            {:else}
              <div class="pool-empty">
                <p>No heroes match your filter.</p>
                <button type="button" class="reset-btn" on:click={resetPoolFilters}>Reset filters</button>
              </div>
            {/if}
          </section>
        </div>

        <!-- Right Board (Enemy) -->
        <aside class="board-col board-col--enemy" class:mobile-hidden={mobileTab !== "board"}>
          <div class="board-head">
            <h3>Enemy (Red)</h3>
            <span>{enemyPicks.length}/5 Picks</span>
          </div>
          <div class="board-slots">
            {#each enemySlotMlids as mlid, i}
              {@const assignedLane = mlid ? activeEnemyFeas.heroToLane[mlid] : null}
              <div
                class="board-slot"
                class:filled={mlid !== null}
                class:target={currentAction.type === "pick" && currentAction.side === "enemy" && enemySlotMlids.indexOf(null) === i}
              >
                <span class="slot-idx">{assignedLane ? assignedLane.toUpperCase() : `P${i + 1}`}</span>
                {#if mlid}
                  <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={34} />
                  <span class="slot-name">{heroName(mlid)}</span>
                {:else}
                  <span class="slot-wait">Open slot</span>
                {/if}
              </div>
            {/each}
          </div>
          <div class="board-bans">
            <small>Enemy Bans ({enemyBans.length})</small>
            {#if enemyBans.length > 0}
              <div class="ban-chips">
                {#each enemyBans as mlid}
                  <span class="ban-chip">
                    <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={20} />
                    <span>{heroName(mlid)}</span>
                  </span>
                {/each}
              </div>
            {:else}
              <p class="ban-empty">No bans yet</p>
            {/if}
          </div>
        </aside>
      </div>
    {/if}
  {/if}

  {#if showBackToTop}
    <button type="button" class="back-to-top" on:click={scrollToTop} aria-label="Scroll back to top">
      ↑ Top
    </button>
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
    gap: 14px;
    width: 100%;
    max-width: 100%;
    padding-bottom: 84px;
  }

  /* Phase 0: Setup Card */
  .setup-card {
    display: grid;
    gap: 16px;
    padding: 16px;
    border-radius: 18px;
    border: 1px solid rgba(0, 229, 255, 0.24);
    background: rgba(6, 23, 46, 0.82);
  }

  .setup-title {
    font-size: clamp(1.35rem, 4vw, 1.9rem);
    font-weight: 800;
    color: var(--p-text);
    margin-bottom: 4px;
  }

  .setup-sub {
    font-size: 0.84rem;
    color: #a9cbe8;
    line-height: 1.45;
  }

  .setup-block {
    display: grid;
    gap: 8px;
  }

  .setup-block h2 {
    font-size: 0.9rem;
    font-weight: 700;
    color: var(--p-ice);
  }

  .mode-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }

  .mode-card {
    display: grid;
    gap: 2px;
    text-align: left;
    min-height: 54px;
    padding: 10px 13px;
    border-radius: 12px;
    border: 1px solid rgba(0, 229, 255, 0.2);
    background: rgba(2, 7, 18, 0.6);
    color: var(--p-text);
  }

  .mode-card strong {
    font-size: 0.9rem;
  }

  .mode-card span {
    font-size: 0.74rem;
    color: var(--muted);
  }

  .mode-card.selected {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.24);
    box-shadow: inset 0 0 0 1px rgba(0, 229, 255, 0.35);
  }

  .side-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 9px;
  }

  .side-btn {
    display: grid;
    gap: 3px;
    text-align: left;
    min-height: 58px;
    padding: 12px 14px;
    border-radius: 13px;
    color: var(--p-text);
  }

  .side-btn strong {
    font-size: 0.92rem;
  }

  .side-btn span {
    font-size: 0.76rem;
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
    padding: 8px 11px;
    border-radius: 12px;
    border: 1px solid rgba(0, 229, 255, 0.38);
    background: rgba(0, 71, 199, 0.22);
  }

  .pinned-banner--inline {
    margin-bottom: 10px;
  }

  .pinned-left {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }

  .pinned-kicker {
    display: block;
    font-size: 0.65rem;
    font-weight: 700;
    color: var(--p-cyan);
  }

  .pinned-left strong {
    font-size: 0.88rem;
    color: var(--p-text);
  }

  .pinned-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .pinned-clear {
    min-width: 32px;
    min-height: 32px;
    border-radius: 8px;
    border: 1px solid rgba(0, 229, 255, 0.22);
    background: transparent;
    color: var(--muted);
    padding: 2px;
  }

  /* Sticky Mobile Draft HUD (< 1024px) */
  .desktop-hud {
    display: none;
  }

  .mobile-hud {
    position: sticky;
    top: 57px;
    z-index: 30;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 7px;
    width: 100%;
    max-width: 100%;
    padding: 8px 0 9px;
    background: rgba(2, 7, 18, 0.95);
    backdrop-filter: blur(10px);
    border-bottom: 1px solid rgba(0, 229, 255, 0.2);
  }

  .hud-top-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
    width: 100%;
  }

  .turn-pill {
    padding: 6px 9px;
    border-radius: 999px;
    font-size: 0.68rem;
    font-weight: 800;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    border: 1px solid rgba(0, 229, 255, 0.35);
    background: rgba(0, 123, 255, 0.22);
    color: var(--p-ice);
    min-width: 0;
  }

  .turn-pill.turn-enemy {
    border-color: rgba(251, 113, 133, 0.55);
    background: rgba(159, 18, 57, 0.34);
    color: #fecdd3;
  }

  .turn-pill.turn-done {
    border-color: rgba(74, 222, 128, 0.48);
    background: rgba(6, 50, 25, 0.65);
    color: #86efac;
  }

  .hud-actions {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }

  .hud-btn {
    min-height: 36px;
    padding: 5px 9px;
    border-radius: 9px;
    border: 1px solid rgba(0, 229, 255, 0.26);
    background: var(--p-navy);
    color: var(--p-text);
    font-size: 0.72rem;
    font-weight: 700;
    white-space: nowrap;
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

  .engine-select-wrap {
    flex-shrink: 0;
  }

  .engine-select {
    min-height: 36px;
    max-width: 98px;
    border-radius: 9px;
    border: 1px solid rgba(0, 229, 255, 0.3);
    background: var(--p-navy);
    color: var(--p-text);
    font-size: 0.71rem;
    font-weight: 600;
    padding: 5px 6px;
  }

  .engine-select--full {
    width: 100%;
    max-width: none;
    min-height: 44px;
    font-size: 0.84rem;
    padding: 8px 12px;
  }

  .winprob-strip {
    display: grid;
    gap: 3px;
  }

  .winprob-labels {
    display: flex;
    justify-content: space-between;
    font-size: 0.68rem;
    font-weight: 800;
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

  .winprob-track--sm {
    width: 110px;
    height: 6px;
  }

  .winprob-track--lg {
    height: 8px;
  }

  .winprob-fill {
    height: 100%;
    background: linear-gradient(90deg, var(--p-blue), var(--p-cyan));
    border-radius: 999px;
  }

  .broadcast-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
    width: 100%;
  }

  .mini-team {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 4px;
    flex: 1;
    min-width: 0;
  }

  .mini-slot {
    height: 32px;
    border-radius: 8px;
    border: 1px solid rgba(0, 229, 255, 0.18);
    background: rgba(6, 23, 46, 0.72);
    display: grid;
    place-items: center;
    overflow: hidden;
  }

  .mini-team--enemy .mini-slot {
    border-color: rgba(251, 113, 133, 0.22);
  }

  .mini-slot.active-target {
    border-color: var(--p-cyan);
    box-shadow: 0 0 0 1px rgba(0, 229, 255, 0.35);
  }

  .mini-team--enemy .mini-slot.active-target {
    border-color: #fb7185;
    box-shadow: 0 0 0 1px rgba(251, 113, 133, 0.4);
  }

  .mini-empty {
    font-size: 0.6rem;
    font-weight: 700;
    color: var(--muted);
  }

  .vs-sep {
    font-size: 0.65rem;
    font-weight: 800;
    color: var(--muted);
    flex-shrink: 0;
  }

  .hud-meta-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .hud-bans {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
    min-width: 0;
  }

  .hud-bans::-webkit-scrollbar {
    display: none;
  }

  .ban-tag,
  .need-tag,
  .ok-tag {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 0.66rem;
    font-weight: 700;
    white-space: nowrap;
  }

  .ban-tag {
    border: 1px solid rgba(251, 113, 133, 0.32);
    background: rgba(136, 19, 55, 0.28);
    color: #fecdd3;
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

  .mobile-tabs {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    padding: 3px;
    border-radius: 11px;
    background: var(--p-navy);
    border: 1px solid rgba(0, 229, 255, 0.2);
  }

  .mobile-tab {
    border: none;
    border-radius: 8px;
    background: transparent;
    color: var(--muted);
    min-height: 38px;
    padding: 5px 4px;
    font-size: 0.72rem;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .mobile-tab.active {
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-text);
    box-shadow: inset 0 0 0 1px rgba(0, 229, 255, 0.42);
  }

  .mobile-hidden {
    display: none;
  }

  /* Stage Layout */
  .draft-stage {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }

  .center-col {
    display: grid;
    gap: 12px;
    min-width: 0;
  }

  .stage-panel {
    min-width: 0;
  }

  .panel-head {
    display: grid;
    gap: 8px;
    margin-bottom: 10px;
  }

  .panel-head h2 {
    font-size: 1.04rem;
    font-weight: 800;
    color: var(--p-text);
  }

  .panel-head p {
    font-size: 0.76rem;
    color: var(--muted);
  }

  .subfilter-pills {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .subpill {
    min-height: 36px;
    padding: 5px 11px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.22);
    background: rgba(6, 23, 46, 0.8);
    color: var(--muted);
    font-size: 0.73rem;
    font-weight: 700;
  }

  .subpill.active {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-text);
  }

  /* AI Mastermind Recommendation Feed */
  .rec-feed {
    display: grid;
    gap: 9px;
  }

  .skeleton-stack {
    display: grid;
    gap: 9px;
  }

  .rec-card {
    border: 1px solid rgba(0, 229, 255, 0.2);
    border-radius: 15px;
    background: rgba(6, 23, 46, 0.82);
    padding: 11px;
    display: grid;
    gap: 9px;
  }

  .rec-card.expanded {
    border-color: rgba(90, 247, 255, 0.55);
    background: rgba(6, 23, 46, 0.96);
  }

  .rec-card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .rec-expand-area {
    display: flex;
    align-items: center;
    gap: 8px;
    border: none;
    background: transparent;
    color: inherit;
    padding: 0;
    text-align: left;
    min-width: 0;
    flex: 1;
  }

  .rec-expand-area:focus {
    box-shadow: none;
  }

  .rank-badge {
    font-size: 0.72rem;
    font-weight: 800;
    color: var(--muted);
    min-width: 22px;
    text-align: center;
    flex-shrink: 0;
  }

  .rank-badge.rank-top {
    color: var(--p-cyan);
  }

  .rec-identity {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .rec-name-line {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .rec-name-line strong {
    font-size: 0.96rem;
    color: var(--p-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tier-pill {
    padding: 1px 6px;
    border-radius: 6px;
    border: 1px solid rgba(0, 229, 255, 0.35);
    background: rgba(0, 71, 199, 0.3);
    color: var(--p-ice);
    font-size: 0.66rem;
    font-weight: 800;
    flex-shrink: 0;
  }

  .phase-chip {
    padding: 1px 6px;
    border-radius: 999px;
    border: 1px solid rgba(196, 181, 253, 0.35);
    background: rgba(91, 33, 182, 0.28);
    color: #ddd6fe;
    font-size: 0.64rem;
    font-weight: 700;
    text-transform: uppercase;
    flex-shrink: 0;
  }

  .rec-sub {
    font-size: 0.72rem;
    color: #9ec8e6;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .act-pill {
    min-height: 38px;
    padding: 6px 13px;
    border-radius: 10px;
    border: 1px solid var(--p-cyan);
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-text);
    font-size: 0.76rem;
    font-weight: 800;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .act-pill--ban {
    border-color: rgba(251, 113, 133, 0.6);
    background: rgba(159, 18, 57, 0.35);
    color: #ffe4e6;
  }

  .act-pill:disabled {
    opacity: 0.45;
    border-color: rgba(110, 168, 196, 0.26);
    background: rgba(2, 7, 18, 0.5);
    cursor: not-allowed;
  }

  .signal-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 5px;
  }

  .sig-box {
    border: 1px solid rgba(0, 229, 255, 0.12);
    border-radius: 8px;
    background: rgba(2, 7, 18, 0.52);
    padding: 5px 6px;
    display: grid;
    gap: 3px;
    min-width: 0;
  }

  .sig-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 3px;
    font-size: 0.62rem;
    color: var(--muted);
  }

  .sig-head strong {
    color: var(--p-ice);
    font-weight: 700;
  }

  .sig-bar {
    height: 3px;
    border-radius: 999px;
    background: rgba(110, 168, 196, 0.18);
    overflow: hidden;
  }

  .sig-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--p-blue), var(--p-cyan));
  }

  .rec-reason-toggle {
    width: 100%;
    border: none;
    border-top: 1px solid rgba(0, 229, 255, 0.12);
    background: transparent;
    color: #b7d7f2;
    padding: 7px 0 0;
    font-size: 0.74rem;
    text-align: left;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    border-radius: 0;
  }

  .rec-reason-toggle:focus {
    box-shadow: none;
  }

  .chevron {
    font-size: 0.62rem;
    color: var(--muted);
    flex-shrink: 0;
  }

  .rec-drawer {
    border-top: 1px solid rgba(0, 229, 255, 0.16);
    padding-top: 8px;
    display: grid;
    gap: 8px;
  }

  .drawer-reasons {
    margin: 0;
    padding-left: 16px;
    display: grid;
    gap: 3px;
    font-size: 0.74rem;
    color: #d6eafc;
  }

  .drawer-links {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }

  .qlink {
    min-height: 34px;
    padding: 4px 10px;
    border-radius: 8px;
    border: 1px solid rgba(0, 229, 255, 0.26);
    background: rgba(2, 7, 18, 0.66);
    color: #cfe6fb;
    font-size: 0.72rem;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
  }

  /* Hero Pool */
  .pool-controls {
    display: grid;
    gap: 8px;
    margin-bottom: 10px;
  }

  .search-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .search-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .search-input {
    width: 100%;
    min-height: 44px;
    border: 1px solid rgba(0, 229, 255, 0.26);
    border-radius: 12px;
    background: var(--p-navy);
    color: var(--p-text);
    padding: 10px 36px 10px 13px;
    font-size: 16px;
    outline: none;
  }

  .search-input::placeholder {
    color: var(--muted);
  }

  .search-input::-webkit-search-cancel-button {
    display: none;
  }

  .search-clear {
    position: absolute;
    right: 6px;
    top: 50%;
    transform: translateY(-50%);
    min-width: 34px;
    min-height: 34px;
    border: none;
    background: transparent;
    color: var(--muted);
    padding: 4px;
  }

  .reset-btn {
    min-height: 40px;
    padding: 6px 12px;
    border-radius: 10px;
    border: 1px solid rgba(0, 229, 255, 0.32);
    background: rgba(6, 23, 46, 0.9);
    color: var(--p-ice);
    font-size: 0.74rem;
    font-weight: 700;
    flex-shrink: 0;
  }

  .filter-strip {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .filter-strip::-webkit-scrollbar {
    display: none;
  }

  .filter-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 38px;
    padding: 5px 10px;
    border-radius: 10px;
    border: 1px solid rgba(0, 229, 255, 0.18);
    background: rgba(6, 23, 46, 0.76);
    color: #c7def5;
    font-size: 0.72rem;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .filter-chip img {
    width: 16px;
    height: 16px;
    object-fit: contain;
  }

  .filter-chip.selected {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.3);
    color: var(--p-text);
  }

  .filter-divider {
    width: 1px;
    height: 20px;
    background: rgba(0, 229, 255, 0.24);
    flex-shrink: 0;
  }

  .hero-grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 7px;
  }

  .hero-card {
    position: relative;
    border: 1px solid rgba(0, 229, 255, 0.14);
    background: rgba(6, 23, 46, 0.76);
    border-radius: 11px;
    padding: 7px 3px 6px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    text-align: center;
    min-height: 74px;
  }

  .hero-card.is-taken {
    opacity: 0.38;
    cursor: not-allowed;
  }

  .hero-tag {
    position: absolute;
    top: 2px;
    right: 2px;
    padding: 1px 4px;
    border-radius: 5px;
    background: rgba(2, 7, 18, 0.9);
    color: var(--muted);
    font-size: 0.5rem;
    font-weight: 800;
    z-index: 2;
  }

  .hero-name {
    font-size: 0.62rem;
    line-height: 1.15;
    color: var(--p-text);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .pool-empty {
    border: 1px dashed rgba(0, 229, 255, 0.24);
    border-radius: 14px;
    padding: 20px;
    text-align: center;
    color: var(--muted);
    display: grid;
    gap: 10px;
    justify-items: center;
  }

  /* Board Column (Ally & Enemy) */
  .board-col {
    border: 1px solid rgba(0, 229, 255, 0.2);
    border-radius: 16px;
    background: rgba(6, 23, 46, 0.8);
    padding: 12px;
    display: grid;
    gap: 10px;
    align-content: start;
  }

  .board-col--enemy {
    border-color: rgba(251, 113, 133, 0.28);
  }

  .board-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .board-head h3 {
    font-size: 0.92rem;
    color: var(--p-text);
  }

  .board-head span {
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--muted);
  }

  .board-slots {
    display: grid;
    gap: 6px;
  }

  .board-slot {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 6px 9px;
    border-radius: 10px;
    border: 1px solid rgba(0, 229, 255, 0.14);
    background: rgba(2, 7, 18, 0.56);
  }

  .board-slot.target {
    border-color: var(--p-cyan);
    background: rgba(0, 71, 199, 0.2);
  }

  .board-col--enemy .board-slot.target {
    border-color: #fb7185;
    background: rgba(136, 19, 55, 0.24);
  }

  .slot-idx {
    font-size: 0.66rem;
    font-weight: 800;
    color: var(--p-ice);
    min-width: 44px;
  }

  .board-col--enemy .slot-idx {
    color: #fda4af;
  }

  .slot-name {
    font-size: 0.84rem;
    font-weight: 700;
    color: var(--p-text);
  }

  .slot-wait {
    font-size: 0.76rem;
    color: var(--muted);
  }

  .board-bans {
    display: grid;
    gap: 6px;
    padding-top: 6px;
    border-top: 1px solid rgba(0, 229, 255, 0.14);
  }

  .board-bans small {
    font-size: 0.7rem;
    font-weight: 700;
    color: var(--muted);
  }

  .ban-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .ban-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px 3px 4px;
    border-radius: 999px;
    border: 1px solid rgba(251, 113, 133, 0.3);
    background: rgba(2, 7, 18, 0.66);
    color: #fecdd3;
    font-size: 0.7rem;
    font-weight: 600;
  }

  .ban-empty {
    font-size: 0.74rem;
    color: var(--muted);
  }

  /* Post-Draft Stage */
  .postdraft-stage {
    display: grid;
    gap: 14px;
  }

  .tuner-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
  }

  .tuner-head h2 {
    font-size: 1.1rem;
    color: var(--p-text);
  }

  .tuner-head p {
    font-size: 0.78rem;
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

  .lane-slot-list {
    display: grid;
    gap: 7px;
  }

  .lane-slot-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 48px;
    padding: 7px 10px;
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
    min-width: 78px;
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
    font-size: 0.86rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .slot-empty {
    font-size: 0.78rem;
    color: var(--muted);
    flex: 1;
    text-align: left;
  }

  .swap-cue {
    font-size: 0.64rem;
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
    font-size: 0.92rem;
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
    font-size: 1.15rem;
    color: var(--p-text);
  }

  .verdict-probs {
    display: flex;
    gap: 12px;
    font-size: 0.88rem;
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
    font-size: 0.66rem;
    color: var(--muted);
  }

  .comp-box strong {
    font-size: 0.8rem;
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
    font-size: 0.88rem;
    color: var(--p-text);
  }

  .verdict-lanes {
    font-size: 0.74rem;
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
    font-size: 0.75rem;
    color: var(--p-text);
    min-width: 0;
  }

  .pair-vs {
    color: var(--p-cyan);
  }

  .pair-score {
    font-size: 0.74rem;
    font-weight: 800;
    color: var(--p-ice);
  }

  .key-factors h3 {
    font-size: 0.86rem;
    color: var(--p-ice);
    margin-bottom: 4px;
  }

  .key-factors ul {
    margin: 0;
    padding-left: 16px;
    display: grid;
    gap: 4px;
    font-size: 0.78rem;
    color: #d6eafc;
  }

  .error-banner {
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid rgba(255, 130, 130, 0.35);
    background: rgba(120, 32, 44, 0.35);
    color: #ffc2c2;
    font-size: 0.82rem;
  }

  .back-to-top {
    position: fixed;
    right: 14px;
    bottom: calc(70px + env(safe-area-inset-bottom));
    z-index: 40;
    min-height: 40px;
    padding: 8px 13px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.45);
    background: rgba(6, 23, 46, 0.95);
    color: var(--p-ice);
    font-size: 0.76rem;
    font-weight: 700;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
  }

  /* Desktop 3-Column Broadcast Stage (>= 1024px) */
  @media (min-width: 1024px) {
    .dm-root {
      gap: 18px;
      padding-bottom: 24px;
    }

    .mobile-hud,
    .back-to-top {
      display: none;
    }

    .mobile-hidden {
      display: grid;
    }

    .setup-card {
      max-width: 780px;
      margin: 0 auto;
      padding: 24px;
    }

    .mode-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .side-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .desktop-hud {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 12px 16px;
      border-radius: 16px;
      border: 1px solid rgba(0, 229, 255, 0.24);
      background: rgba(6, 23, 46, 0.86);
    }

    .desktop-hud-left,
    .desktop-hud-right {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .desktop-wp {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 0.78rem;
      font-weight: 800;
    }

    .engine-select {
      max-width: none;
      font-size: 0.8rem;
      padding: 6px 10px;
    }

    .draft-stage {
      grid-template-columns: 240px minmax(0, 1fr) 240px;
      gap: 14px;
      align-items: start;
    }

    .board-col {
      position: sticky;
      top: 18px;
    }

    .stage-panel {
      border: 1px solid rgba(0, 229, 255, 0.18);
      border-radius: 18px;
      background: rgba(6, 23, 46, 0.62);
      padding: 14px;
    }

    .rec-feed {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .hero-grid {
      grid-template-columns: repeat(auto-fill, minmax(66px, 1fr));
    }

    .search-input {
      font-size: 0.86rem;
      min-height: 40px;
    }

    .tuner-grid,
    .verdict-teams {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .rec-card {
      transition: none;
    }
  }
</style>
