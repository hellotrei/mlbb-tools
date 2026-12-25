export type Role = "tank" | "fighter" | "assassin" | "mage" | "marksman" | "support";
export type Lane = "gold" | "exp" | "mid" | "roam" | "jungle";
export type Timeframe = "1d" | "3d" | "7d" | "15d" | "30d";
export type Tier = "SS" | "S" | "A" | "B" | "C" | "D";
export type DraftMode = "ranked" | "tournament" | "custom";
export type RankScope =
  | "all_rank"
  | "epic"
  | "legend"
  | "mythic"
  | "mythic_honor"
  | "mythic_glory"
  | "grandmaster"
  | "master"
  | "elite"
  | "warrior";

export interface HeroMeta {
  mlid: number;
  name: string;
  rolePrimary: Role;
  roleSecondary?: Role | null;
  lanes: Lane[];
  specialities: string[];
  slug: string;
  imageKey: string;
  counters?: number[];
}

export interface HeroStatRow {
  mlid: number;
  winRate: number;
  pickRate: number;
  banRate: number;
  appearance?: number;
  timeframe: Timeframe;
}

export interface TierResultRow {
  mlid: number;
  tier: Tier;
  score: number;
}

export interface ResolvedBuildItem {
  id: string;
  name: string;
  type: string;
  price: number;
  imageUrl: string;
}

export interface ResolvedEmblemTalent {
  tier: 1 | 2 | 3;
  name: string;
  imageUrl: string;
  description?: string;
}

export interface HeroBuildVariant {
  id: string;
  source: "pro_consensus" | "pro_match" | "community";
  badge: string;
  label: string;
  patchVersion: string;
  isActivePatch: boolean;
  sampleCount: number;
  likesCount: number;
  items: ResolvedBuildItem[];
  situationalItems: ResolvedBuildItem[];
  battleSpell: {
    name: string;
    imageUrl: string;
    cooldown: number | null;
  };
  emblem: {
    name: string;
    imageUrl: string;
    talents: ResolvedEmblemTalent[];
  };
  updatedAt: string;
}

export interface HeroBuildsPayload {
  mlid: number;
  heroName: string;
  activePatch: string | null;
  syncedAt: string | null;
  variants: HeroBuildVariant[];
}

export type MetaCompPlayStyle =
  | "early_snowball"
  | "pick_off"
  | "late_teamfight"
  | "sustain_obj"
  | "siege_poke";

export interface MetaCompositionHeroSlot {
  mlid: number;
  name: string;
  imageKey: string;
  rolePrimary: string;
  lane: Lane;
  tier: Tier | null;
  winRate: number;
  pickRate: number;
  banRate: number;
}

export interface MetaCompositionItem {
  rank: number;
  id: string;
  playStyle: MetaCompPlayStyle;
  synergyScore: number;
  avgWinRate: number;
  proMatches: number;
  proWinRate: number | null;
  proSourceLabel: string;
  damageSplit: {
    physical: number;
    magic: number;
    mixed: number;
  };
  lanes: Record<Lane, MetaCompositionHeroSlot>;
  heroMlids: number[];
}

export interface MetaCompositionsResponse {
  engine: string;
  generatedAt: string;
  items: MetaCompositionItem[];
}

export type DraftBanIntelCategory = "protect_ally" | "break_combo" | "lane_denial" | "meta_threat";

export interface DraftBanIntelTarget {
  mlid: number;
  denialScore: number;
  fillsEnemyLane: Lane | null;
  category: DraftBanIntelCategory;
  protectsAllyName: string | null;
  breaksComboWithName: string | null;
}

export interface DraftBanIntel {
  phase: "phase1" | "phase2";
  enemyMissingLanes: Lane[];
  targets: DraftBanIntelTarget[];
}
