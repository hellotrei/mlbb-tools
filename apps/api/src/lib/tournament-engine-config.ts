// Active tournament retention policy: max 3 tournaments (evicted legacy sources are
// hard-deleted after rollup; see handoff draftarenax-engine-retention).
export const MAX_ACTIVE_TOURNAMENTS = 3;

export type TournamentEngineLifecycle = "completed" | "live";

export const TOURNAMENT_ENGINE_CONFIG = {
  mpl_id_s18: {
    engineId: "mpl_id_s18",
    status: "completed" as TournamentEngineLifecycle,
    pages: [
      "MPL/Indonesia/Season_18/Regular_Season",
      "MPL/Indonesia/Season_18/Playoffs"
    ] as const
  },
  mpl_ph_s18: {
    engineId: "mpl_ph_s18",
    status: "completed" as TournamentEngineLifecycle,
    pages: [
      "MPL/Philippines/Season_18/Regular_Season",
      "MPL/Philippines/Season_18/Playoffs"
    ] as const
  },
  mct_2026: {
    engineId: "mct_2026",
    status: "completed" as TournamentEngineLifecycle,
    pages: [
      "MCT/2026/Southeast_Asia/Group_Stage",
      "MCT/2026/Southeast_Asia/Last_Chance_Qualifier",
      "MCT/2026/Southeast_Asia/Knockout_Stage"
    ] as const
  }
} as const;

export type TournamentEngineKey = keyof typeof TOURNAMENT_ENGINE_CONFIG;

const activeKeys = Object.keys(TOURNAMENT_ENGINE_CONFIG);
if (activeKeys.length > MAX_ACTIVE_TOURNAMENTS) {
  throw new Error(
    `TOURNAMENT_ENGINE_CONFIG has ${activeKeys.length} tournaments, exceeds MAX_ACTIVE_TOURNAMENTS=${MAX_ACTIVE_TOURNAMENTS}`
  );
}
