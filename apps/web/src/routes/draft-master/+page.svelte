<script lang="ts">
  import { browser } from "$app/environment";
  import { page } from "$app/stores";
  import { onMount } from "svelte";
  import {
    buildFullDraftTacticalBrief,
    buildRolePoolMap,
    DRAFT_LANES,
    evaluateDraftFeasibility,
    type DraftBanIntel,
    type DraftLane,
    type FullDraftTacticalBrief,
    type MetaCompositionItem
  } from "@mlbb/shared";
  import { BadgeTier, HeroAvatar, Skeleton } from "@mlbb/ui";
  import { apiUrl } from "$lib/api";
  import { t } from "$lib/i18n";
  import { comfortPool, getSquadBadgeForHero, hydrateComfortPool, squadPool } from "$lib/comfort-pool";
  import { getDraftCache, setDraftCache } from "$lib/draft-cache";
  import { engine, type RecommendationEngine } from "$lib/stores/engine";
  import { openHeroSheet } from "$lib/stores/hero-sheet";
  import { compositionsByEngine, ensureMetaCompositions } from "$lib/stores/meta-compositions";
  import {
    configureSeries,
    getAllFearlessLocked,
    getFearlessLockedForSide,
    getSeriesWinTarget,
    hydrateSeriesDraft,
    recordSeriesGame,
    resetSeries,
    seriesDraft,
    startNewSeries,
    type FearlessMode,
    type SeriesFormat
  } from "$lib/stores/series-draft";
  import { TOURNAMENT_ENGINE_LIST, tournamentEngineConfig } from "$lib/tournament-engines";
  import { scrollLock } from "$lib/scroll-lock";
  import DraftTacticalPanel from "$lib/components/DraftTacticalPanel.svelte";
  import LaneFilterBar from "$lib/components/LaneFilterBar.svelte";
  import MatchupItemCounterPanel from "$lib/components/MatchupItemCounterPanel.svelte";
  import MetaCompsGallery from "$lib/components/MetaCompsGallery.svelte";
  import Phase2BanPredictorCard from "$lib/components/Phase2BanPredictorCard.svelte";
  import SquadPoolSheet from "$lib/components/SquadPoolSheet.svelte";

  type Hero = {
    mlid: number;
    name: string;
    imageKey: string;
    rolePrimary: string;
    roleSecondary?: string | null;
    lanes: string[];
    specialities?: string[];
  };

  type DraftMode = "ranked" | "tournament" | "custom";
  type PickOrder = "first" | "second";
  type TabMode = "sim" | "comps";
  type RecFilter = "recommended" | "meta" | "counter" | "squad";

  type DraftAction = {
    type: "pick" | "ban";
    side: "ally" | "enemy";
    count: number;
  };

  type RecommendationRow = {
    mlid: number;
    score: number;
    reasons?: string[];
    tier?: string;
    preview?: {
      winProbDelta: number;
      projectedWinProb: number;
      fillsLane?: string | null;
      damageFix?: boolean;
    } | null;
  };

  type AnalyzePayload = {
    recommendedPicks: RecommendationRow[];
    recommendedBans: RecommendationRow[];
    recommendedMetaPicks?: RecommendationRow[];
    recommendedCounterPicks?: RecommendationRow[];
    notes?: string[];
    banIntel?: DraftBanIntel;
    archetype?: { primary: string; confidence: number; secondary: string | null } | null;
    draftProbability?: { allyWinProb: number; enemyWinProb: number; confidence: number } | null;
  };

  type MatchupResult = {
    verdict: string;
    allyScore: number;
    enemyScore: number;
    allyWinProb: number;
    enemyWinProb: number;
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
      };
      enemy: {
        coveredLanes: DraftLane[];
        missingLanes: DraftLane[];
        topCounterPairs: Array<{ counterMlid: number; enemyMlid: number; score: number }>;
      };
      keyFactors: string[];
    };
    tactical?: FullDraftTacticalBrief;
  };

  type HistoryEntry = {
    turnIndex: number;
    actionProgress: number;
    allySlotMlids: Array<number | null>;
    enemySlotMlids: Array<number | null>;
    allyBans: number[];
    enemyBans: number[];
  };

  export let data: { heroes: Hero[] };

  const LANE_ICONS: Record<string, string> = {
    exp: "/filters/exp.webp",
    jungle: "/filters/jungle.webp",
    mid: "/filters/mid.webp",
    gold: "/filters/gold.webp",
    roam: "/filters/roam.webp"
  };

  const SHORT_LANE: Record<string, string> = {
    exp: "EXP",
    jungle: "JGL",
    mid: "MID",
    gold: "GLD",
    roam: "ROM"
  };

  const RANKED_PICKS: DraftAction[] = [
    { type: "pick", side: "ally", count: 1 },
    { type: "pick", side: "enemy", count: 2 },
    { type: "pick", side: "ally", count: 2 },
    { type: "pick", side: "enemy", count: 2 },
    { type: "pick", side: "ally", count: 2 },
    { type: "pick", side: "enemy", count: 1 }
  ];

  const RANKED_SEQUENCE: DraftAction[] = [
    { type: "ban", side: "ally", count: 3 },
    { type: "ban", side: "enemy", count: 3 },
    { type: "ban", side: "ally", count: 2 },
    { type: "ban", side: "enemy", count: 2 },
    ...RANKED_PICKS
  ];

  const TOURNAMENT_SEQUENCE: DraftAction[] = [
    { type: "ban", side: "ally", count: 1 },
    { type: "ban", side: "enemy", count: 1 },
    { type: "ban", side: "ally", count: 1 },
    { type: "ban", side: "enemy", count: 1 },
    { type: "ban", side: "ally", count: 1 },
    { type: "ban", side: "enemy", count: 1 },
    { type: "pick", side: "ally", count: 1 },
    { type: "pick", side: "enemy", count: 2 },
    { type: "pick", side: "ally", count: 2 },
    { type: "pick", side: "enemy", count: 1 },
    { type: "ban", side: "enemy", count: 1 },
    { type: "ban", side: "ally", count: 1 },
    { type: "ban", side: "enemy", count: 1 },
    { type: "ban", side: "ally", count: 1 },
    { type: "pick", side: "enemy", count: 1 },
    { type: "pick", side: "ally", count: 2 },
    { type: "pick", side: "enemy", count: 1 }
  ];

  function applyPerspective(actions: DraftAction[], order: PickOrder | null): DraftAction[] {
    if (order !== "second") return actions;
    return actions.map((a) => ({
      ...a,
      side: a.type === "pick" ? (a.side === "ally" ? "enemy" : "ally") : a.side
    }));
  }

  const heroMap = new Map(data.heroes.map((h) => [h.mlid, h]));
  const rolePoolMap = buildRolePoolMap(
    data.heroes.map((h) => ({
      mlid: h.mlid,
      lanes: h.lanes.filter((l): l is DraftLane => DRAFT_LANES.includes(l as DraftLane))
    }))
  );

  let activeTab: TabMode = "sim";
  let mode: DraftMode = "ranked";
  let allyPickOrder: PickOrder | null = null;
  let turnIndex = 0;
  let actionProgress = 0;
  let allySlotMlids: Array<number | null> = [null, null, null, null, null];
  let enemySlotMlids: Array<number | null> = [null, null, null, null, null];
  let allyBans: number[] = [];
  let enemyBans: number[] = [];
  let history: HistoryEntry[] = [];

  let recFilter: RecFilter = "recommended";
  let poolSheetOpen = false;
  let squadSheetOpen = false;
  let showFearlessDrawer = false;
  let seriesFormat: SeriesFormat = "bo1";
  let fearlessChoice: FearlessMode = "global";
  let nextGameSide: PickOrder = "second";
  let poolSearch = "";
  let poolLane = "";
  let shareCopied = false;
  let loading = false;
  let analyzeError = "";
  let payload: AnalyzePayload | null = null;

  let allyLaneMlids: Array<number | null> = [null, null, null, null, null];
  let enemyLaneMlids: Array<number | null> = [null, null, null, null, null];
  let swapSource: { side: "ally" | "enemy"; index: number } | null = null;
  let matchupLoading = false;
  let matchup: MatchupResult | null = null;
  let matchupRevealed = false;
  let matchupError = "";

  let analyzeController: AbortController | null = null;
  let lastAnalyzeKey = "";
  let didMount = false;
  let hydratedUrl = false;

  $: engSlug = tournamentEngineConfig($engine)?.pathSlug ?? "community";
  $: metaComps = $compositionsByEngine[engSlug] ?? [];

  $: sequence = applyPerspective(mode === "ranked" ? RANKED_SEQUENCE : TOURNAMENT_SEQUENCE, allyPickOrder);
  $: currentAction = allyPickOrder !== null && turnIndex < sequence.length ? sequence[turnIndex] : null;
  $: isPostDraft = allyPickOrder !== null && turnIndex >= sequence.length;

  $: allyPicks = allySlotMlids.filter((x): x is number => x !== null);
  $: enemyPicks = enemySlotMlids.filter((x): x is number => x !== null);
  $: fearlessMap = getFearlessLockedForSide($seriesDraft, currentAction?.side ?? "ally");
  $: globalFearlessMap = getAllFearlessLocked($seriesDraft);
  $: fearlessLockedIds = Array.from(fearlessMap.keys());
  $: seriesTargetWins = getSeriesWinTarget($seriesDraft.format);
  $: seriesFinished =
    $seriesDraft.format !== "bo1" &&
    ($seriesDraft.allyWins >= seriesTargetWins || $seriesDraft.enemyWins >= seriesTargetWins);
  $: currentGameNumber = $seriesDraft.games.length + 1;
  $: takenSet = new Set<number>([...allyPicks, ...enemyPicks, ...allyBans, ...enemyBans, ...fearlessLockedIds]);

  $: allyFeas = evaluateDraftFeasibility(allyPicks, rolePoolMap);
  $: enemyFeas = evaluateDraftFeasibility(enemyPicks, rolePoolMap);
  $: allyHeroObjs = allyPicks.map((id) => heroMap.get(id)).filter((h): h is Hero => Boolean(h));
  $: enemyHeroObjs = enemyPicks.map((id) => heroMap.get(id)).filter((h): h is Hero => Boolean(h));
  $: liveTactical = buildFullDraftTacticalBrief(allyHeroObjs, enemyHeroObjs);
  $: postTactical = matchup?.tactical ?? liveTactical;

  $: recRows = (() => {
    if (!payload || !currentAction) return [];
    if (currentAction.type === "ban") return payload.recommendedBans ?? [];
    if (recFilter === "squad") {
      const merged = [
        ...(payload.recommendedPicks ?? []),
        ...(payload.recommendedMetaPicks ?? []),
        ...(payload.recommendedCounterPicks ?? [])
      ];
      const seen = new Set<number>();
      return merged.filter((r) => {
        if (seen.has(r.mlid) || !$comfortPool.has(r.mlid)) return false;
        seen.add(r.mlid);
        return true;
      });
    }
    if (recFilter === "meta") return payload.recommendedMetaPicks ?? payload.recommendedPicks ?? [];
    if (recFilter === "counter") return payload.recommendedCounterPicks ?? payload.recommendedPicks ?? [];
    return payload.recommendedPicks ?? [];
  })();

  // Real-time Top 5 Meta Comp matcher during live drafting
  $: compSuggestion = (() => {
    if (!currentAction || currentAction.type !== "pick" || currentAction.side !== "ally") return null;
    if (allyPicks.length === 0 || allyPicks.length >= 5 || metaComps.length === 0) return null;
    let best: { comp: MetaCompositionItem; overlap: number; nextHeroMlid: number; nextLane: DraftLane } | null = null;
    for (const comp of metaComps) {
      const overlap = comp.heroMlids.filter((id) => allyPicks.includes(id)).length;
      if (overlap < 1) continue;
      const missingLane = DRAFT_LANES.find((lane) => {
        const mlid = comp.lanes[lane].mlid;
        return !takenSet.has(mlid);
      });
      if (!missingLane) continue;
      if (!best || overlap > best.overlap) {
        best = {
          comp,
          overlap,
          nextHeroMlid: comp.lanes[missingLane].mlid,
          nextLane: missingLane
        };
      }
    }
    return best;
  })();

  $: filteredPool = data.heroes.filter((h) => {
    if (poolLane && !h.lanes?.includes(poolLane)) return false;
    const q = poolSearch.trim().toLowerCase();
    if (q && !h.name.toLowerCase().includes(q)) return false;
    return true;
  });

  function heroName(mlid: number | null): string {
    return mlid ? heroMap.get(mlid)?.name ?? String(mlid) : "";
  }

  function heroImage(mlid: number | null): string {
    return mlid ? heroMap.get(mlid)?.imageKey ?? "" : "";
  }

  function parseCsv(raw: string | null, limit: number): number[] {
    if (!raw) return [];
    const out: number[] = [];
    for (const p of raw.split(",")) {
      const id = Number(p.trim());
      if (Number.isInteger(id) && heroMap.has(id) && !out.includes(id)) {
        out.push(id);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  function hydrateUrl(params: URLSearchParams) {
    if (params.get("tab") === "comps") {
      activeTab = "comps";
    }
    const engParam = params.get("eng") as RecommendationEngine | null;
    if (engParam && TOURNAMENT_ENGINE_LIST.some((c) => c.id === engParam)) {
      engine.set(engParam);
    }
    const hasState = params.has("side") || params.has("a") || params.has("e");
    if (!hasState) return;

    const order: PickOrder = params.get("side") === "second" ? "second" : "first";
    const a = parseCsv(params.get("a"), 5);
    const e = parseCsv(params.get("e"), 5);
    const ab = parseCsv(params.get("ab"), 5);
    const eb = parseCsv(params.get("eb"), 5);

    allyPickOrder = order;
    allySlotMlids = [0, 1, 2, 3, 4].map((i) => a[i] ?? null);
    enemySlotMlids = [0, 1, 2, 3, 4].map((i) => e[i] ?? null);
    allyBans = ab;
    enemyBans = eb;

    if (a.length === 5 && e.length === 5) {
      turnIndex = sequence.length;
      actionProgress = 0;
      allyLaneMlids = [...allySlotMlids];
      enemyLaneMlids = [...enemySlotMlids];
    } else {
      const seq = applyPerspective(RANKED_SEQUENCE, order);
      const rem: Record<string, number> = {
        "pick:ally": a.length,
        "pick:enemy": e.length,
        "ban:ally": ab.length,
        "ban:enemy": eb.length
      };
      let tIdx = 0;
      let prog = 0;
      while (tIdx < seq.length) {
        const s = seq[tIdx];
        const k = `${s.type}:${s.side}`;
        const used = Math.min(s.count, rem[k] ?? 0);
        rem[k] = Math.max(0, (rem[k] ?? 0) - used);
        if (used < s.count) {
          prog = used;
          break;
        }
        tIdx += 1;
      }
      turnIndex = tIdx;
      actionProgress = prog;
    }
    lastAnalyzeKey = "";
  }

  onMount(() => {
    didMount = true;
    hydrateComfortPool();
    hydrateSeriesDraft();
    seriesFormat = $seriesDraft.format;
    fearlessChoice = $seriesDraft.fearlessMode === "none" ? "global" : $seriesDraft.fearlessMode;
    void ensureMetaCompositions(engSlug, 5);
    if (!hydratedUrl) {
      hydratedUrl = true;
      hydrateUrl($page.url.searchParams);
    }
  });

  $: if (browser && didMount) {
    void ensureMetaCompositions(engSlug, 5);
  }

  $: if (browser && didMount && currentAction) {
    const key = `${$engine}:${mode}:${allyPickOrder}:${turnIndex}:${actionProgress}:${allyPicks.join(",")}:${enemyPicks.join(",")}:${allyBans.join(",")}:${enemyBans.join(",")}:f=${fearlessLockedIds.join(",")}`;
    if (key !== lastAnalyzeKey) {
      lastAnalyzeKey = key;
      void runAnalyze();
    }
  }

  $: if (isPostDraft && allyLaneMlids.every((x) => x === null) && allyPicks.length > 0) {
    allyLaneMlids = DRAFT_LANES.map((l) => allyFeas.assignment[l] ?? null);
    enemyLaneMlids = DRAFT_LANES.map((l) => enemyFeas.assignment[l] ?? null);
  }

  async function runAnalyze() {
    if (!currentAction) return;
    analyzeController?.abort();
    const controller = new AbortController();
    analyzeController = controller;
    loading = true;
    analyzeError = "";

    const cfg = tournamentEngineConfig($engine);
    const analyzeUrl = apiUrl(cfg?.analyzePath ?? "/draft/community/analyze");
    const body = {
      timeframe: "7d",
      rankScope: "mythic_glory",
      mode,
      allyMlids: allyPicks,
      enemyMlids: enemyPicks,
      allyBans,
      enemyBans,
      fearlessLockedMlids: fearlessLockedIds,
      turnType: currentAction.type,
      turnSide: currentAction.side,
      draftSide: allyPickOrder === "first" ? "blue" : "red"
    };
    const cacheKey = `dm:${analyzeUrl}:${JSON.stringify(body)}`;
    const cached = getDraftCache<AnalyzePayload>(cacheKey);
    if (cached) {
      payload = cached;
      loading = false;
      return;
    }

    try {
      const res = await fetch(analyzeUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify(body)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as AnalyzePayload;
      if (controller.signal.aborted) return;
      payload = json;
      setDraftCache(cacheKey, json, 45_000);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      analyzeError = $t.common.error;
    } finally {
      if (analyzeController === controller) {
        analyzeController = null;
        loading = false;
      }
    }
  }

  function applyHeroAction(mlid: number) {
    if (!currentAction || takenSet.has(mlid)) return;
    history = [
      ...history,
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
        const idx = next.indexOf(null);
        if (idx >= 0) next[idx] = mlid;
        allySlotMlids = next;
      } else {
        const next = [...enemySlotMlids];
        const idx = next.indexOf(null);
        if (idx >= 0) next[idx] = mlid;
        enemySlotMlids = next;
      }
    }

    const nextProg = actionProgress + 1;
    if (nextProg >= currentAction.count) {
      turnIndex += 1;
      actionProgress = 0;
    } else {
      actionProgress = nextProg;
    }
    poolSheetOpen = false;
  }

  function undo() {
    const prev = history[history.length - 1];
    if (!prev) return;
    history = history.slice(0, -1);
    turnIndex = prev.turnIndex;
    actionProgress = prev.actionProgress;
    allySlotMlids = prev.allySlotMlids;
    enemySlotMlids = prev.enemySlotMlids;
    allyBans = prev.allyBans;
    enemyBans = prev.enemyBans;
    matchupRevealed = false;
    lastAnalyzeKey = "";
  }

  function startDraftOnSide(side: PickOrder) {
    if ($seriesDraft.games.length === 0 || seriesFinished) {
      startNewSeries(seriesFormat, seriesFormat === "bo1" ? "none" : fearlessChoice);
    } else {
      configureSeries(seriesFormat, seriesFormat === "bo1" ? "none" : fearlessChoice);
    }
    allyPickOrder = side;
    nextGameSide = side === "first" ? "second" : "first";
    turnIndex = 0;
    actionProgress = 0;
    lastAnalyzeKey = "";
  }

  function finishSeriesGame(winner: "ally" | "enemy") {
    recordSeriesGame({
      winner,
      allySide: allyPickOrder === "first" ? "blue" : "red",
      allyMlids: [...allyPicks],
      enemyMlids: [...enemyPicks],
      allyBans: [...allyBans],
      enemyBans: [...enemyBans],
      allyDraftProb: matchup?.allyWinProb ?? null
    });
    const target = getSeriesWinTarget($seriesDraft.format);
    const done = $seriesDraft.allyWins >= target || $seriesDraft.enemyWins >= target;
    if (!done) {
      const nextOrder = nextGameSide;
      allySlotMlids = [null, null, null, null, null];
      enemySlotMlids = [null, null, null, null, null];
      allyBans = [];
      enemyBans = [];
      allyLaneMlids = [null, null, null, null, null];
      enemyLaneMlids = [null, null, null, null, null];
      history = [];
      payload = null;
      matchup = null;
      matchupRevealed = false;
      allyPickOrder = nextOrder;
      nextGameSide = nextOrder === "first" ? "second" : "first";
      turnIndex = 0;
      actionProgress = 0;
      lastAnalyzeKey = "";
    }
  }

  function handleResetFullSeries() {
    resetSeries();
    seriesFormat = "bo1";
    fearlessChoice = "global";
    showFearlessDrawer = false;
    resetDraft();
  }

  function resetDraft() {
    allyPickOrder = null;
    turnIndex = 0;
    actionProgress = 0;
    allySlotMlids = [null, null, null, null, null];
    enemySlotMlids = [null, null, null, null, null];
    allyBans = [];
    enemyBans = [];
    allyLaneMlids = [null, null, null, null, null];
    enemyLaneMlids = [null, null, null, null, null];
    history = [];
    payload = null;
    matchup = null;
    matchupRevealed = false;
    lastAnalyzeKey = "";
    if (browser) window.history.replaceState(null, "", "/draft-master");
  }

  function loadCompAsAlly(comp: MetaCompositionItem) {
    resetDraft();
    allyPickOrder = "first";
    allySlotMlids = [...comp.heroMlids];
    allyLaneMlids = DRAFT_LANES.map((l) => comp.lanes[l].mlid);
    // Skip straight to enemy pick response!
    turnIndex = mode === "ranked" ? 5 : 7;
    actionProgress = 0;
    activeTab = "sim";
  }

  function loadCompAsEnemy(comp: MetaCompositionItem) {
    resetDraft();
    allyPickOrder = "second";
    enemySlotMlids = [...comp.heroMlids];
    enemyLaneMlids = DRAFT_LANES.map((l) => comp.lanes[l].mlid);
    turnIndex = mode === "ranked" ? 4 : 6;
    actionProgress = 0;
    activeTab = "sim";
  }

  function handleSwap(side: "ally" | "enemy", idx: number) {
    if (matchupRevealed) return;
    if (!swapSource || swapSource.side !== side) {
      swapSource = { side, index: idx };
      return;
    }
    if (swapSource.index === idx) {
      swapSource = null;
      return;
    }
    const list = side === "ally" ? [...allyLaneMlids] : [...enemyLaneMlids];
    const tmp = list[swapSource.index];
    list[swapSource.index] = list[idx];
    list[idx] = tmp;
    if (side === "ally") allyLaneMlids = list;
    else enemyLaneMlids = list;
    swapSource = null;
  }

  async function runMatchup() {
    matchupLoading = true;
    matchupError = "";
    const cfg = tournamentEngineConfig($engine);
    try {
      const res = await fetch(apiUrl(cfg?.matchupPath ?? "/draft/community/matchup"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          allyMlids: allyLaneMlids.filter((x): x is number => x !== null),
          enemyMlids: enemyLaneMlids.filter((x): x is number => x !== null)
        })
      });
      if (!res.ok) throw new Error("Failed");
      matchup = (await res.json()) as MatchupResult;
      matchupRevealed = true;
    } catch {
      matchupError = $t.common.error;
    } finally {
      matchupLoading = false;
    }
  }

  async function shareDraft() {
    if (!browser || !allyPickOrder) return;
    const p = new URLSearchParams();
    p.set("eng", $engine);
    p.set("side", allyPickOrder);
    if (allyPicks.length > 0) p.set("a", allyPicks.join(","));
    if (enemyPicks.length > 0) p.set("e", enemyPicks.join(","));
    if (allyBans.length > 0) p.set("ab", allyBans.join(","));
    if (enemyBans.length > 0) p.set("eb", enemyBans.join(","));
    const rel = `/draft-master?${p.toString()}`;
    window.history.replaceState(null, "", rel);
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${rel}`);
    } catch {
      // ignore clipboard restrictions
    }
    shareCopied = true;
    setTimeout(() => (shareCopied = false), 1800);
  }
</script>

<svelte:head>
  <title>{$t.draft.setupTitle} — DraftArenaX</title>
</svelte:head>

<section class="dm-page">
  <!-- Mode Switcher: 5v5 Simulator vs Top 5 Meta Drafts -->
  <div class="tab-bar" role="tablist">
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "sim"}
      class="seg"
      class:active={activeTab === "sim"}
      on:click={() => (activeTab = "sim")}
    >
      {$t.draft.tabSimulator}
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "comps"}
      class="seg"
      class:active={activeTab === "comps"}
      on:click={() => (activeTab = "comps")}
    >
      {$t.draft.tabComps}
    </button>
  </div>

  {#if activeTab === "comps"}
    <MetaCompsGallery onLoadAlly={loadCompAsAlly} onLoadEnemy={loadCompAsEnemy} />
  {:else if allyPickOrder === null}
    <!-- Phase 0: Compact Setup -->
    <div class="setup-card">
      <div class="setup-head">
        <h1>{$t.draft.setupTitle}</h1>
        <p>{$t.draft.setupSub}</p>
      </div>

      <div class="setup-group">
        <h2>{$t.draft.stepFormat}</h2>
        <div class="mode-grid">
          {#each [
            { id: "ranked", title: "Ranked", desc: $t.draft.rankedDesc },
            { id: "tournament", title: "Pro 5v5", desc: $t.draft.tournamentDesc },
            { id: "custom", title: "Custom", desc: $t.draft.customDesc }
          ] as m}
            <button
              type="button"
              class="mode-btn"
              class:active={mode === m.id}
              on:click={() => (mode = m.id as DraftMode)}
            >
              <strong>{m.title}</strong>
              <span>{m.desc}</span>
            </button>
          {/each}
        </div>
      </div>

      <div class="setup-group">
        <h2>{$t.phase2.stepSeries}</h2>
        <div class="series-pills">
          {#each [
            { id: "bo1", label: $t.phase2.bo1 },
            { id: "bo3", label: $t.phase2.bo3 },
            { id: "bo5", label: $t.phase2.bo5 },
            { id: "bo7", label: $t.phase2.bo7 }
          ] as sf}
            <button
              type="button"
              class="sp-btn"
              class:active={seriesFormat === sf.id}
              on:click={() => (seriesFormat = sf.id as SeriesFormat)}
            >
              {sf.label}
            </button>
          {/each}
        </div>
        {#if seriesFormat !== "bo1"}
          <div class="fearless-pills">
            {#each [
              { id: "global", label: $t.phase2.fearlessGlobal },
              { id: "team_only", label: $t.phase2.fearlessTeam },
              { id: "none", label: $t.phase2.fearlessOff }
            ] as fm}
              <button
                type="button"
                class="fp-btn"
                class:active={fearlessChoice === fm.id}
                on:click={() => (fearlessChoice = fm.id as FearlessMode)}
              >
                {fm.label}
              </button>
            {/each}
          </div>
          <p class="fearless-note">
            {fearlessChoice === "global"
              ? $t.phase2.fearlessHintGlobal
              : fearlessChoice === "team_only"
                ? $t.phase2.fearlessHintTeam
                : $t.phase2.fearlessHintOff}
          </p>
        {/if}
      </div>

      <div class="setup-group">
        <h2>{$t.draft.stepSide}</h2>
        <div class="side-grid">
          <button
            type="button"
            class="side-btn blue"
            on:click={() => startDraftOnSide("first")}
          >
            <strong>{$t.draft.blueSide}</strong>
            <span>{$t.draft.blueSideDesc}</span>
          </button>
          <button
            type="button"
            class="side-btn red"
            on:click={() => startDraftOnSide("second")}
          >
            <strong>{$t.draft.redSide}</strong>
            <span>{$t.draft.redSideDesc}</span>
          </button>
        </div>
      </div>

      <button type="button" class="squad-setup-btn" on:click={() => (squadSheetOpen = true)}>
        <span>★ {$t.phase2.squadTitle}</span>
        <em>{$comfortPool.size}</em>
      </button>
    </div>
  {:else if isPostDraft}
    <!-- Phase 2: Post-Draft Lane Tuner & Win Probability -->
    <div class="post-draft">
      <div class="post-head">
        <div>
          <h2>{$t.draft.postDraftTitle}</h2>
          <p>{$t.draft.postDraftSub}</p>
        </div>
        <div class="post-actions">
          <button type="button" class="hud-btn" on:click={shareDraft}>
            {shareCopied ? $t.common.copied : $t.draft.shareDraft}
          </button>
          <button type="button" class="hud-btn" on:click={undo}>{$t.common.undo}</button>
          <button type="button" class="hud-btn danger" on:click={resetDraft}>{$t.draft.newDraft}</button>
        </div>
      </div>

      <div class="tuner-grid">
        {#each [
          { side: "ally" as const, title: $t.draft.allyTeam, slots: allyLaneMlids, feas: allyFeas },
          { side: "enemy" as const, title: $t.draft.enemyTeam, slots: enemyLaneMlids, feas: enemyFeas }
        ] as team}
          <section class="tuner-card" class:enemy={team.side === "enemy"}>
            <div class="tuner-head">
              <h3>{team.title}</h3>
              <span class="cov-tag" class:warn={team.feas.missingRoles.length > 0}>
                {team.feas.missingRoles.length > 0
                  ? `${$t.draft.missingLanes}: ${team.feas.missingRoles.map((l) => SHORT_LANE[l]).join(", ")}`
                  : $t.draft.lanesCovered}
              </span>
            </div>

            <div class="slot-list">
              {#each DRAFT_LANES as lane, idx}
                {@const mlid = team.slots[idx]}
                {@const active = swapSource?.side === team.side && swapSource?.index === idx}
                <button
                  type="button"
                  class="lane-slot"
                  class:active
                  disabled={matchupRevealed}
                  on:click={() => handleSwap(team.side, idx)}
                >
                  <span class="l-tag">
                    <img src={LANE_ICONS[lane]} alt="" width="14" height="14" />
                    {SHORT_LANE[lane]}
                  </span>
                  {#if mlid}
                    <span class="l-hero">
                      <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={30} />
                      <strong>{heroName(mlid)}</strong>
                    </span>
                  {:else}
                    <span class="l-empty">{$t.draft.emptySlot}</span>
                  {/if}
                  <span class="swap-cue">
                    {matchupRevealed ? $t.draft.lockedCue : active ? $t.draft.targetCue : $t.draft.swapCue}
                  </span>
                </button>
              {/each}
            </div>
          </section>
        {/each}
      </div>

      {#if !matchupRevealed}
        <button type="button" class="analyze-btn" disabled={matchupLoading} on:click={runMatchup}>
          {matchupLoading ? $t.draft.analyzing : `${$t.draft.analyzeMatchup} →`}
        </button>
      {/if}

      {#if matchupError}
        <p class="err-box">{matchupError}</p>
      {/if}

      {#if matchupRevealed && matchup}
        <div class="verdict-card">
          <div class="verdict-head">
            <h2>{matchup.verdict}</h2>
            <div class="probs">
              <span class="p-ally">{matchup.allyWinProb.toFixed(0)}%</span>
              <span class="p-vs">vs</span>
              <span class="p-enemy">{matchup.enemyWinProb.toFixed(0)}%</span>
            </div>
          </div>
          <div class="wp-track">
            <div class="wp-fill" style={`width:${Math.max(8, Math.min(92, matchup.allyWinProb))}%`}></div>
          </div>
          <div class="kpi-row">
            <div class="kpi">
              <span>{$t.draft.draftScore}</span>
              <strong>{matchup.allyScore.toFixed(1)} - {matchup.enemyScore.toFixed(1)}</strong>
            </div>
            <div class="kpi">
              <span>{$t.draft.tierPower}</span>
              <strong>{matchup.components.allyTierPower.toFixed(2)} - {matchup.components.enemyTierPower.toFixed(2)}</strong>
            </div>
            <div class="kpi">
              <span>{$t.draft.counterEdge}</span>
              <strong>{(matchup.components.allyCounterEdge * 100).toFixed(0)}% - {(matchup.components.enemyCounterEdge * 100).toFixed(0)}%</strong>
            </div>
          </div>
        </div>

        <DraftTacticalPanel analysis={postTactical.team} />
        <MatchupItemCounterPanel plan={postTactical.itemPlan} />
      {/if}

      {#if $seriesDraft.format !== "bo1"}
        <section class="series-card">
          <div class="sc-head">
            <div>
              <h3>
                {$t.phase2.gameLabel} {Math.min(currentGameNumber, Number($seriesDraft.format.slice(2)))} / {$seriesDraft.format.toUpperCase()}
              </h3>
              <span class="sc-score">
                Ally <strong>{$seriesDraft.allyWins}</strong> – <strong>{$seriesDraft.enemyWins}</strong> Enemy
                · 🔒 {globalFearlessMap.size} {$t.phase2.lockedHeroes}
              </span>
            </div>
            <button type="button" class="hud-btn danger" on:click={handleResetFullSeries}>
              {$t.phase2.resetSeries}
            </button>
          </div>

          {#if seriesFinished}
            <p class="series-done-msg">
              {$seriesDraft.allyWins >= seriesTargetWins ? $t.phase2.seriesWon : $t.phase2.seriesLost}
            </p>
          {:else}
            <div class="next-side-row">
              <span>{$t.phase2.nextSideLabel}:</span>
              <button type="button" class="ns-pill" class:active={nextGameSide === "first"} on:click={() => (nextGameSide = "first")}>Blue</button>
              <button type="button" class="ns-pill" class:active={nextGameSide === "second"} on:click={() => (nextGameSide = "second")}>Red</button>
            </div>
            <div class="series-actions">
              <button type="button" class="sa-btn win" on:click={() => finishSeriesGame("ally")}>
                {$t.phase2.recordWin} → {$t.phase2.nextGameCta} {currentGameNumber + 1}
              </button>
              <button type="button" class="sa-btn lose" on:click={() => finishSeriesGame("enemy")}>
                {$t.phase2.recordLoss} → {$t.phase2.nextGameCta} {currentGameNumber + 1}
              </button>
            </div>
          {/if}

          {#if $seriesDraft.games.length > 0}
            <div class="series-hist">
              <span class="sh-lbl">{$t.phase2.seriesHistory}</span>
              {#each $seriesDraft.games as g (g.gameNumber)}
                {@const gDiffLabel =
                  g.allyDraftProb == null
                    ? null
                    : g.winner === "ally"
                      ? g.allyDraftProb >= 58
                        ? $t.phase3.verdictDraftDiff
                        : g.allyDraftProb <= 42
                          ? $t.phase3.verdictOutplay
                          : $t.phase3.verdictEven
                      : g.allyDraftProb >= 58
                        ? $t.phase3.verdictExecDiff
                        : g.allyDraftProb <= 42
                          ? $t.phase3.verdictDraftDiff
                          : $t.phase3.verdictEven}
                <div class="sh-row">
                  <span class="sh-num">G{g.gameNumber}</span>
                  <span class="sh-win" class:enemy={g.winner === "enemy"}>{g.winner === "ally" ? "WIN" : "LOSS"}</span>
                  <div class="sh-avatars">
                    {#each g.allyMlids.slice(0, 5) as id (id)}
                      <HeroAvatar name={heroName(id)} imageKey={heroImage(id)} size={20} />
                    {/each}
                  </div>
                  {#if gDiffLabel}
                    <span class="sh-diff">{gDiffLabel}</span>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
        </section>
      {/if}
    </div>
  {:else if currentAction}
    <!-- Phase 1: Single-Viewport 5v5 Drafting Cockpit -->
    <div class="cockpit">
      {#if $seriesDraft.format !== "bo1"}
        <div class="series-bar">
          <span class="sb-info">
            <strong>{$t.phase2.gameLabel} {currentGameNumber}/{$seriesDraft.format.toUpperCase()}</strong>
            · {`${$seriesDraft.allyWins}-${$seriesDraft.enemyWins}`}
          </span>
          <button
            type="button"
            class="sb-lock-btn"
            on:click={() => (showFearlessDrawer = !showFearlessDrawer)}
          >
            🔒 {globalFearlessMap.size} {$t.phase2.lockedHeroes}
          </button>
          <button type="button" class="sb-reset" on:click={handleResetFullSeries}>×</button>
        </div>

        {#if showFearlessDrawer && globalFearlessMap.size > 0}
          <div class="fearless-strip">
            {#each Array.from(globalFearlessMap.entries()) as [id, gNum] (id)}
              <span class="fl-chip">
                <HeroAvatar name={heroName(id)} imageKey={heroImage(id)} size={20} />
                <span>{heroName(id)}</span>
                <em>G{gNum}</em>
              </span>
            {/each}
          </div>
        {/if}
      {/if}

      <!-- Slim Turn + Win Prob HUD -->
      <div class="hud-bar">
        <span class="turn-pill" class:enemy={currentAction.side === "enemy"} class:ban={currentAction.type === "ban"}>
          {currentAction.side === "ally" ? $t.draft.allyTurn : $t.draft.enemyTurn}
          · {currentAction.type === "ban" ? $t.draft.banAction : $t.draft.pickAction}
          {actionProgress + 1}/{currentAction.count}
        </span>

        <div class="hud-btns">
          <button type="button" class="hud-btn" on:click={() => (squadSheetOpen = true)}>
            ★ {$t.phase2.manageSquad}
          </button>
          <button type="button" class="hud-btn" on:click={shareDraft}>
            {shareCopied ? "✓" : $t.common.share}
          </button>
          <button type="button" class="hud-btn" disabled={history.length === 0} on:click={undo}>
            {$t.common.undo}
          </button>
          <button type="button" class="hud-btn danger" on:click={resetDraft}>
            {$t.common.reset}
          </button>
        </div>
      </div>

      {#if payload?.draftProbability && (allyPicks.length > 0 || enemyPicks.length > 0)}
        <div class="live-wp">
          <span class="p-ally">{payload.draftProbability.allyWinProb.toFixed(0)}%</span>
          <div class="wp-track">
            <div class="wp-fill" style={`width:${Math.max(8, Math.min(92, payload.draftProbability.allyWinProb))}%`}></div>
          </div>
          <span class="p-enemy">{payload.draftProbability.enemyWinProb.toFixed(0)}%</span>
        </div>
      {/if}

      <!-- Compact 5v5 Board -->
      <div class="board">
        <div class="ban-strip">
          <div class="ban-side">
            {#each [0, 1, 2, 3, 4] as i}
              {@const id = allyBans[i]}
              <div class="ban-dot">
                {#if id}
                  <HeroAvatar name={heroName(id)} imageKey={heroImage(id)} size={22} />
                {/if}
              </div>
            {/each}
          </div>
          <span class="ban-lbl">{$t.draft.banLabel}</span>
          <div class="ban-side">
            {#each [0, 1, 2, 3, 4] as i}
              {@const id = enemyBans[i]}
              <div class="ban-dot">
                {#if id}
                  <HeroAvatar name={heroName(id)} imageKey={heroImage(id)} size={22} />
                {/if}
              </div>
            {/each}
          </div>
        </div>

        <div class="team-row">
          <div class="team-col ally">
            <span class="team-tag">{$t.draft.allyTeam}</span>
            <div class="slots-5">
              {#each allySlotMlids as mlid}
                {@const lane = mlid ? allyFeas.heroToLane[mlid] : null}
                <div class="pick-slot" class:filled={Boolean(mlid)}>
                  {#if mlid}
                    <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={34} />
                    {#if lane}<span class="slot-l">{SHORT_LANE[lane]}</span>{/if}
                  {:else}
                    <span class="plus">+</span>
                  {/if}
                </div>
              {/each}
            </div>
          </div>

          <div class="team-col enemy">
            <span class="team-tag">{$t.draft.enemyTeam}</span>
            <div class="slots-5">
              {#each enemySlotMlids as mlid}
                {@const lane = mlid ? enemyFeas.heroToLane[mlid] : null}
                <div class="pick-slot enemy" class:filled={Boolean(mlid)}>
                  {#if mlid}
                    <HeroAvatar name={heroName(mlid)} imageKey={heroImage(mlid)} size={34} />
                    {#if lane}<span class="slot-l">{SHORT_LANE[lane]}</span>{/if}
                  {:else}
                    <span class="plus">+</span>
                  {/if}
                </div>
              {/each}
            </div>
          </div>
        </div>
      </div>

      <!-- Real-time Draft Vulnerability / Tempo Alert -->
      {#if allyPicks.length >= 2 || enemyPicks.length >= 2}
        <DraftTacticalPanel analysis={liveTactical.team} compact />
      {/if}

      <!-- Real-time Top 5 Meta Comp Match Banner -->
      {#if compSuggestion}
        <div class="comp-banner">
          <div class="cb-copy">
            <strong>{$t.draft.metaMatchPrefix} #{compSuggestion.comp.rank}</strong>
            <span>
              {$t.playStyles[compSuggestion.comp.playStyle]} · {$t.draft.metaMatchFill} {SHORT_LANE[compSuggestion.nextLane]}: {heroName(compSuggestion.nextHeroMlid)}
            </span>
          </div>
          <button
            type="button"
            class="cb-btn"
            on:click={() => applyHeroAction(compSuggestion.nextHeroMlid)}
          >
            {$t.draft.quickPick}
          </button>
        </div>
      {/if}

      <!-- Phase 2 Ban Predictor & Denial Intelligence -->
      {#if currentAction.type === "ban" && payload?.banIntel}
        <Phase2BanPredictorCard
          banIntel={payload.banIntel}
          {heroMap}
          {takenSet}
          onBan={applyHeroAction}
        />
      {/if}

      <!-- AI Recommendation Rail -->
      <div class="rec-section">
        <div class="rec-head">
          <h2>{$t.draft.aiRecTitle}</h2>
          {#if currentAction.type === "pick"}
            <div class="rec-tabs">
              <button type="button" class:active={recFilter === "recommended"} on:click={() => (recFilter = "recommended")}>
                {$t.draft.filterBest}
              </button>
              <button type="button" class:active={recFilter === "meta"} on:click={() => (recFilter = "meta")}>
                {$t.draft.filterMeta}
              </button>
              <button type="button" class:active={recFilter === "counter"} on:click={() => (recFilter = "counter")}>
                {$t.draft.filterCounter}
              </button>
              <button type="button" class:active={recFilter === "squad"} on:click={() => (recFilter = "squad")}>
                ★ {$t.phase2.squadFilter}
              </button>
            </div>
          {/if}
        </div>

        {#if analyzeError}
          <p class="err-box">{analyzeError}</p>
        {/if}

        {#if loading && recRows.length === 0}
          <div class="skel-list">
            <Skeleton height="64px" />
            <Skeleton height="64px" />
            <Skeleton height="64px" />
          </div>
        {:else if recFilter === "squad" && currentAction.type === "pick" && recRows.length === 0}
          <div class="squad-empty">
            <p>{$t.phase2.emptySquadHint}</p>
            <button type="button" class="hud-btn" on:click={() => (squadSheetOpen = true)}>
              ★ {$t.phase2.squadPoolBtn}
            </button>
          </div>
        {:else}
          <div class="rec-list">
            {#each recRows.slice(0, 6) as rec (rec.mlid)}
              {@const h = heroMap.get(rec.mlid)}
              {@const sqBadge = getSquadBadgeForHero(rec.mlid, $squadPool)}
              {#if h && !takenSet.has(rec.mlid)}
                <div class="rec-card">
                  <button type="button" class="rec-main" on:click={() => openHeroSheet(rec.mlid, "stats")}>
                    <HeroAvatar name={h.name} imageKey={h.imageKey} size={42} />
                    <div class="rec-info">
                      <div class="rec-name">
                        <strong>{h.name}</strong>
                        {#if rec.tier}<BadgeTier tier={rec.tier} size="xs" />{/if}
                        {#if sqBadge}<span class="sq-tag">★ {sqBadge.label}</span>{/if}
                      </div>
                      <span class="rec-reason">
                        {rec.reasons?.[0] ?? h.lanes.map((l) => l.toUpperCase()).join(" / ")}
                      </span>
                    </div>
                    {#if rec.preview?.winProbDelta}
                      <span class="rec-delta" class:neg={rec.preview.winProbDelta < 0}>
                        {rec.preview.winProbDelta > 0 ? "+" : ""}{rec.preview.winProbDelta.toFixed(1)}%
                      </span>
                    {/if}
                  </button>
                  <button
                    type="button"
                    class="pick-btn"
                    class:ban={currentAction.type === "ban"}
                    on:click={() => applyHeroAction(rec.mlid)}
                  >
                    {currentAction.type === "ban" ? $t.draft.banHero : $t.draft.pickHero}
                  </button>
                </div>
              {/if}
            {/each}
          </div>
        {/if}

        <button type="button" class="pool-trigger" on:click={() => (poolSheetOpen = true)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
            <circle cx="11" cy="11" r="7" />
            <line x1="20" y1="20" x2="16.2" y2="16.2" />
          </svg>
          <span>{$t.draft.searchPool} ({data.heroes.length})</span>
        </button>
      </div>
    </div>
  {/if}
</section>

<!-- Hero Pool Picker Bottom Sheet -->
{#if poolSheetOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="sheet-bg" use:scrollLock on:click={() => (poolSheetOpen = false)}>
    <div class="picker-sheet" role="dialog" tabindex="-1" aria-modal="true" aria-label={$t.draft.searchPool} on:click|stopPropagation>
      <div class="handle"></div>
      <div class="picker-head">
        <h2>{$t.draft.searchPool}</h2>
        <button type="button" class="close-btn" on:click={() => (poolSheetOpen = false)}>×</button>
      </div>
      <input
        class="picker-search"
        type="search"
        bind:value={poolSearch}
        placeholder={$t.common.searchHero}
      />
      <LaneFilterBar selected={poolLane} onSelect={(l) => (poolLane = l)} />
      <div class="picker-grid">
        {#each filteredPool as h (h.mlid)}
          {@const lockGame = fearlessMap.get(h.mlid)}
          <button
            type="button"
            class="picker-tile"
            class:fearless={Boolean(lockGame)}
            disabled={takenSet.has(h.mlid)}
            on:click={() => applyHeroAction(h.mlid)}
          >
            <HeroAvatar name={h.name} imageKey={h.imageKey} size={42} />
            <span>{h.name}</span>
            {#if lockGame}
              <i class="lock-tag">🔒 G{lockGame}</i>
            {/if}
          </button>
        {/each}
      </div>
    </div>
  </div>
{/if}

<SquadPoolSheet
  open={squadSheetOpen}
  heroes={data.heroes}
  onClose={() => (squadSheetOpen = false)}
/>

<style>
  .dm-page {
    display: grid;
    gap: 12px;
    max-width: 960px;
    margin: 0 auto;
    padding: 10px 12px 24px;
    min-width: 0;
  }

  .tab-bar {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
    padding: 4px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .seg {
    min-height: 36px;
    border: none;
    border-radius: 10px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 0.8rem;
    font-weight: 800;
  }

  .seg.active {
    background: var(--accent-gold);
    color: #0B0D12;
  }

  .setup-card {
    display: grid;
    gap: 18px;
    padding: 18px 16px;
    border-radius: var(--radius-lg);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .setup-head h1 {
    font-family: var(--font-display);
    font-size: 1.85rem;
    font-weight: 800;
    line-height: 1.05;
  }

  .setup-head p {
    margin-top: 4px;
    font-size: 0.82rem;
    color: var(--text-secondary);
  }

  .setup-group {
    display: grid;
    gap: 8px;
  }

  .setup-group h2 {
    font-size: 0.72rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-secondary);
  }

  .mode-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .mode-btn {
    display: grid;
    gap: 2px;
    padding: 12px 8px;
    border-radius: 12px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
    text-align: center;
  }

  .mode-btn.active {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .mode-btn strong {
    font-size: 0.84rem;
  }

  .mode-btn span {
    font-size: 0.66rem;
    color: var(--text-secondary);
  }

  .side-grid {
    display: grid;
    gap: 8px;
  }

  .side-btn {
    display: grid;
    gap: 3px;
    min-height: 62px;
    padding: 12px 14px;
    border-radius: 14px;
    text-align: left;
    border: 1px solid var(--border-default);
    color: var(--text-primary);
  }

  .side-btn.blue {
    background: linear-gradient(135deg, rgba(59, 130, 246, 0.2), var(--bg-elevated));
    border-color: rgba(59, 130, 246, 0.45);
  }

  .side-btn.red {
    background: linear-gradient(135deg, rgba(244, 63, 94, 0.2), var(--bg-elevated));
    border-color: rgba(244, 63, 94, 0.45);
  }

  .side-btn strong {
    font-size: 0.94rem;
    font-weight: 800;
  }

  .side-btn span {
    font-size: 0.74rem;
    color: var(--text-secondary);
  }

  /* Cockpit */
  .cockpit {
    display: grid;
    gap: 10px;
  }

  .hud-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .turn-pill {
    padding: 5px 10px;
    border-radius: 999px;
    font-size: 0.7rem;
    font-weight: 800;
    letter-spacing: 0.04em;
    background: var(--accent-cobalt-bg);
    color: #60A5FA;
    border: 1px solid rgba(59, 130, 246, 0.35);
    white-space: nowrap;
  }

  .turn-pill.enemy {
    background: var(--accent-crimson-bg);
    color: var(--accent-crimson);
    border-color: rgba(244, 63, 94, 0.35);
  }

  .turn-pill.ban {
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
    border-color: rgba(245, 184, 65, 0.35);
  }

  .hud-btns {
    display: flex;
    gap: 5px;
  }

  .hud-btn {
    min-height: 30px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    font-size: 0.7rem;
    font-weight: 700;
  }

  .hud-btn.danger {
    color: var(--accent-crimson);
  }

  .live-wp {
    display: flex;
    align-items: center;
    gap: 8px;
    font-family: var(--font-display);
    font-size: 0.96rem;
    font-weight: 800;
  }

  .p-ally { color: #60A5FA; }
  .p-enemy { color: var(--accent-crimson); }
  .p-vs { color: var(--text-muted); font-size: 0.78rem; }

  .wp-track {
    flex: 1;
    height: 7px;
    border-radius: 999px;
    background: var(--accent-crimson);
    overflow: hidden;
  }

  .wp-fill {
    height: 100%;
    background: var(--accent-cobalt);
    transition: width 240ms ease;
  }

  .board {
    display: grid;
    gap: 8px;
    padding: 10px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .ban-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .ban-side {
    display: flex;
    gap: 4px;
  }

  .ban-dot {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    overflow: hidden;
    display: grid;
    place-items: center;
    filter: grayscale(0.5);
  }

  .ban-lbl {
    font-size: 0.58rem;
    font-weight: 800;
    letter-spacing: 0.06em;
    color: var(--text-muted);
  }

  .team-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .team-col {
    display: grid;
    gap: 5px;
    min-width: 0;
  }

  .team-tag {
    font-size: 0.6rem;
    font-weight: 800;
    letter-spacing: 0.05em;
    color: #60A5FA;
  }

  .team-col.enemy .team-tag {
    color: var(--accent-crimson);
    text-align: right;
  }

  .slots-5 {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 4px;
  }

  .pick-slot {
    position: relative;
    aspect-ratio: 1 / 1.05;
    border-radius: 8px;
    border: 1px dashed var(--border-default);
    background: var(--bg-elevated);
    display: grid;
    place-items: center;
    overflow: hidden;
  }

  .pick-slot.filled {
    border-style: solid;
    border-color: rgba(59, 130, 246, 0.45);
  }

  .pick-slot.enemy.filled {
    border-color: rgba(244, 63, 94, 0.45);
  }

  .plus {
    font-size: 0.9rem;
    color: var(--text-muted);
  }

  .slot-l {
    position: absolute;
    bottom: 1px;
    left: 1px;
    right: 1px;
    background: rgba(11, 13, 18, 0.86);
    font-size: 0.5rem;
    font-weight: 800;
    text-align: center;
    color: var(--text-secondary);
    line-height: 1.25;
  }

  .comp-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 11px;
    border-radius: 12px;
    border: 1px solid rgba(245, 184, 65, 0.4);
    background: var(--accent-gold-bg);
  }

  .cb-copy {
    min-width: 0;
  }

  .cb-copy strong {
    display: block;
    font-size: 0.72rem;
    font-weight: 800;
    color: var(--accent-gold);
  }

  .cb-copy span {
    display: block;
    font-size: 0.68rem;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cb-btn {
    min-height: 34px;
    padding: 0 12px;
    border-radius: 9px;
    border: none;
    background: var(--accent-gold);
    color: #0B0D12;
    font-size: 0.74rem;
    font-weight: 800;
    flex-shrink: 0;
  }

  .rec-section {
    display: grid;
    gap: 8px;
  }

  .rec-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .rec-head h2 {
    font-size: 0.84rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-secondary);
  }

  .rec-tabs {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    border-radius: 999px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .rec-tabs button {
    min-height: 26px;
    padding: 0 8px;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: var(--text-muted);
    font-size: 0.66rem;
    font-weight: 800;
  }

  .rec-tabs button.active {
    background: var(--bg-interactive);
    color: var(--text-primary);
  }

  .rec-list,
  .skel-list {
    display: grid;
    gap: 7px;
  }

  .rec-card {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 9px;
    border-radius: 12px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .rec-main {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 9px;
    background: transparent;
    border: none;
    padding: 0;
    color: var(--text-primary);
    text-align: left;
    min-width: 0;
  }

  .rec-info {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 2px;
  }

  .rec-name {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .rec-name strong {
    font-size: 0.86rem;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .star {
    color: var(--accent-gold);
    font-size: 0.78rem;
  }

  .rec-reason {
    font-size: 0.66rem;
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .rec-delta {
    font-family: var(--font-display);
    font-size: 0.96rem;
    font-weight: 800;
    color: var(--accent-emerald);
    flex-shrink: 0;
  }

  .rec-delta.neg {
    color: var(--accent-crimson);
  }

  .pick-btn {
    min-height: 36px;
    padding: 0 12px;
    border-radius: 9px;
    border: none;
    background: var(--accent-gold);
    color: #0B0D12;
    font-size: 0.74rem;
    font-weight: 800;
    flex-shrink: 0;
  }

  .pick-btn.ban {
    background: var(--accent-crimson);
    color: #fff;
  }

  .pool-trigger {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 100%;
    min-height: 44px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 0.82rem;
    font-weight: 700;
  }

  /* Post-Draft */
  .post-draft {
    display: grid;
    gap: 12px;
  }

  .post-head {
    display: grid;
    gap: 8px;
  }

  .post-head h2 {
    font-size: 1.05rem;
    font-weight: 800;
  }

  .post-head p {
    font-size: 0.76rem;
    color: var(--text-secondary);
  }

  .post-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .tuner-grid {
    display: grid;
    gap: 10px;
  }

  .tuner-card {
    display: grid;
    gap: 8px;
    padding: 12px;
    border-radius: var(--radius-md);
    border: 1px solid rgba(59, 130, 246, 0.3);
    background: var(--bg-surface);
  }

  .tuner-card.enemy {
    border-color: rgba(244, 63, 94, 0.3);
  }

  .tuner-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .tuner-head h3 {
    font-size: 0.84rem;
    font-weight: 800;
  }

  .cov-tag {
    font-size: 0.64rem;
    font-weight: 800;
    color: var(--accent-emerald);
  }

  .cov-tag.warn {
    color: var(--accent-gold);
  }

  .slot-list {
    display: grid;
    gap: 6px;
  }

  .lane-slot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
  }

  .lane-slot.active {
    border-color: var(--accent-gold);
    background: var(--accent-gold-bg);
  }

  .l-tag {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 0.66rem;
    font-weight: 800;
    color: var(--text-secondary);
    width: 56px;
  }

  .l-hero {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 0.82rem;
  }

  .l-empty {
    flex: 1;
    font-size: 0.78rem;
    color: var(--text-muted);
    text-align: left;
  }

  .swap-cue {
    font-size: 0.6rem;
    font-weight: 800;
    color: var(--accent-gold);
  }

  .analyze-btn {
    min-height: 46px;
    border-radius: var(--radius-md);
    border: none;
    background: var(--accent-gold);
    color: #0B0D12;
    font-size: 0.88rem;
    font-weight: 800;
  }

  .verdict-card {
    display: grid;
    gap: 10px;
    padding: 14px;
    border-radius: var(--radius-lg);
    border: 1px solid rgba(245, 184, 65, 0.35);
    background: var(--bg-surface);
  }

  .verdict-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .verdict-head h2 {
    font-family: var(--font-display);
    font-size: 1.4rem;
    font-weight: 800;
  }

  .probs {
    display: flex;
    align-items: baseline;
    gap: 5px;
    font-family: var(--font-display);
    font-size: 1.2rem;
    font-weight: 800;
  }

  .kpi-row {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .kpi {
    padding: 8px;
    border-radius: 10px;
    background: var(--bg-elevated);
    display: grid;
    gap: 2px;
  }

  .kpi span {
    font-size: 0.6rem;
    font-weight: 700;
    color: var(--text-muted);
    text-transform: uppercase;
  }

  .kpi strong {
    font-family: var(--font-display);
    font-size: 0.96rem;
  }

  .err-box {
    padding: 10px;
    border-radius: 10px;
    background: var(--accent-crimson-bg);
    color: var(--accent-crimson);
    font-size: 0.8rem;
  }

  /* Sheet */
  .sheet-bg {
    position: fixed;
    inset: 0;
    z-index: 120;
    background: rgba(5, 7, 12, 0.75);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    touch-action: none;
    overscroll-behavior: contain;
  }

  .picker-sheet {
    width: 100%;
    max-width: 560px;
    max-height: 85dvh;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    border-bottom: none;
    border-radius: 22px 22px 0 0;
    padding: 8px 14px calc(18px + env(safe-area-inset-bottom));
  }

  .handle {
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: rgba(235, 240, 255, 0.22);
    margin: 0 auto;
  }

  .picker-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .picker-head h2 {
    font-size: 0.95rem;
    font-weight: 800;
  }

  .close-btn {
    width: 34px;
    height: 34px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-interactive);
    color: var(--text-primary);
    font-size: 1.2rem;
    padding: 0;
  }

  .picker-search {
    min-height: 40px;
    padding: 0 12px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 0.86rem;
  }

  .picker-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 7px;
    overflow-y: auto;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
    padding-bottom: 6px;
  }

  .picker-tile {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 8px 4px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
  }

  .picker-tile.fearless {
    border-color: rgba(244, 63, 94, 0.4);
  }

  .lock-tag {
    position: absolute;
    top: 3px;
    right: 3px;
    font-style: normal;
    font-size: 0.54rem;
    font-weight: 800;
    padding: 1px 4px;
    border-radius: 5px;
    background: rgba(11, 13, 18, 0.9);
    color: var(--accent-crimson);
  }

  /* Phase 2: Series, Fearless & Squad Pool styles */
  .series-pills {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
  }

  .fearless-pills {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }

  .sp-btn,
  .fp-btn {
    min-height: 36px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 0.74rem;
    font-weight: 800;
  }

  .sp-btn.active,
  .fp-btn.active {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .fearless-note {
    font-size: 0.7rem;
    color: var(--text-secondary);
    line-height: 1.35;
  }

  .squad-setup-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 11px 14px;
    border-radius: 12px;
    border: 1px solid rgba(245, 184, 65, 0.3);
    background: rgba(245, 184, 65, 0.08);
    color: var(--accent-gold);
    font-size: 0.8rem;
    font-weight: 800;
  }

  .squad-setup-btn em {
    font-style: normal;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--accent-gold);
    color: #0b0d12;
    font-size: 0.68rem;
  }

  .series-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 10px;
    border: 1px solid rgba(245, 184, 65, 0.3);
    background: rgba(245, 184, 65, 0.08);
    font-size: 0.72rem;
    color: var(--text-primary);
  }

  .sb-info strong {
    color: var(--accent-gold);
  }

  .sb-lock-btn {
    margin-left: auto;
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid rgba(244, 63, 94, 0.35);
    background: var(--accent-crimson-bg);
    color: var(--accent-crimson);
    font-size: 0.66rem;
    font-weight: 800;
  }

  .sb-reset {
    width: 24px;
    height: 24px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 0.9rem;
    line-height: 1;
    padding: 0;
  }

  .fearless-strip {
    display: flex;
    gap: 5px;
    overflow-x: auto;
    scrollbar-width: none;
    padding-bottom: 2px;
  }

  .fl-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 7px 3px 3px;
    border-radius: 999px;
    border: 1px solid rgba(244, 63, 94, 0.3);
    background: var(--bg-surface);
    font-size: 0.64rem;
    font-weight: 700;
    color: var(--text-secondary);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .fl-chip em {
    font-style: normal;
    color: var(--accent-crimson);
    font-weight: 800;
  }

  .sq-tag {
    font-size: 0.56rem;
    font-weight: 800;
    padding: 1px 5px;
    border-radius: 999px;
    background: var(--accent-gold-bg);
    border: 1px solid rgba(245, 184, 65, 0.32);
    color: var(--accent-gold);
    white-space: nowrap;
  }

  .squad-empty {
    display: grid;
    justify-items: center;
    gap: 8px;
    padding: 16px;
    border-radius: 12px;
    border: 1px dashed var(--border-default);
    background: var(--bg-surface);
    text-align: center;
    font-size: 0.76rem;
    color: var(--text-secondary);
  }

  .series-card {
    display: grid;
    gap: 10px;
    padding: 14px;
    border-radius: var(--radius-lg);
    border: 1px solid rgba(245, 184, 65, 0.34);
    background: linear-gradient(155deg, rgba(245, 184, 65, 0.08) 0%, var(--bg-surface) 60%);
  }

  .sc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .sc-head h3 {
    font-family: var(--font-display);
    font-size: 1.08rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .sc-score {
    font-size: 0.72rem;
    color: var(--text-secondary);
  }

  .sc-score strong {
    color: var(--accent-gold);
  }

  .next-side-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.74rem;
    color: var(--text-secondary);
  }

  .ns-pill {
    min-height: 28px;
    padding: 0 12px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 0.7rem;
    font-weight: 800;
  }

  .ns-pill.active {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .series-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .sa-btn {
    min-height: 40px;
    border-radius: 10px;
    border: 1px solid transparent;
    font-size: 0.74rem;
    font-weight: 800;
    padding: 0 10px;
  }

  .sa-btn.win {
    background: var(--accent-emerald-bg);
    border-color: rgba(16, 185, 129, 0.35);
    color: var(--accent-emerald);
  }

  .sa-btn.lose {
    background: var(--accent-crimson-bg);
    border-color: rgba(244, 63, 94, 0.35);
    color: var(--accent-crimson);
  }

  .series-done-msg {
    text-align: center;
    font-size: 0.88rem;
    font-weight: 800;
    color: var(--accent-gold);
    padding: 8px 0;
  }

  .series-hist {
    display: grid;
    gap: 5px;
    padding-top: 6px;
    border-top: 1px solid var(--border-subtle);
  }

  .sh-lbl {
    font-size: 0.62rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
  }

  .sh-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .sh-num {
    font-size: 0.7rem;
    font-weight: 800;
    color: var(--text-secondary);
    width: 22px;
  }

  .sh-win {
    font-size: 0.6rem;
    font-weight: 800;
    padding: 2px 6px;
    border-radius: 5px;
    background: var(--accent-emerald-bg);
    color: var(--accent-emerald);
  }

  .sh-win.enemy {
    background: var(--accent-crimson-bg);
    color: var(--accent-crimson);
  }

  .sh-avatars {
    display: flex;
    gap: 4px;
  }

  .sh-diff {
    margin-left: auto;
    font-size: 0.56rem;
    font-weight: 800;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
    white-space: nowrap;
  }

  .picker-tile:disabled {
    opacity: 0.3;
  }

  .picker-tile span {
    font-size: 0.66rem;
    font-weight: 700;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (min-width: 720px) {
    .tuner-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .side-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .picker-grid {
      grid-template-columns: repeat(6, minmax(0, 1fr));
    }
  }

  @media (min-width: 1024px) {
    .dm-page {
      padding: 0 0 32px;
    }
    .sheet-bg {
      align-items: center;
    }
    .picker-sheet {
      border-bottom: 1px solid var(--border-default);
      border-radius: 20px;
    }
    .handle {
      display: none;
    }
  }
</style>
