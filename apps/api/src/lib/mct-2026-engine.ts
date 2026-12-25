import { createTournamentEngine } from "./tournament-engine.js";
import { TOURNAMENT_ENGINE_CONFIG } from "./tournament-engine-config.js";

const config = TOURNAMENT_ENGINE_CONFIG.mct_2026;
const engine = createTournamentEngine({
  pages: config.pages,
  engineId: config.engineId,
  status: config.status
});

export const getMct2026Status = engine.getStatus;
export const getMct2026HeroList = engine.getHeroList;
export const getMct2026HeroCounters = engine.getHeroCounters;
export const getMct2026HeroProfile = engine.getHeroProfile;
export const analyzeMct2026Draft = engine.analyzeDraft;
export const matchupMct2026Draft = engine.matchupDraft;
export const getMct2026PostmatchIntelligence = engine.getPostmatchIntelligence;
export const getMct2026TeamScouting = engine.getTeamScouting;
export const forceRefreshMct2026 = engine.forceRefresh;
