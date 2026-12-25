import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { config as loadEnv } from "dotenv";

const workspaceRoot = resolve(process.cwd());
for (const file of [".env", ".env.local", ".env.production"]) {
  const path = resolve(workspaceRoot, file);
  if (existsSync(path)) {
    loadEnv({ path, override: file !== ".env" });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const requestedIds = args.filter((arg) => !arg.startsWith("--"));

  const [{ TOURNAMENT_ENGINE_CONFIG }, store, mplId, mplPh, mct] = await Promise.all([
    import("../lib/tournament-engine-config.js"),
    import("../lib/tournament-snapshot-store.js"),
    import("../lib/mpl-id-s18-engine.js"),
    import("../lib/mpl-ph-s18-engine.js"),
    import("../lib/mct-2026-engine.js")
  ]);

  const runners = {
    mpl_id_s18: { status: mplId.getMplIdS18Status, forceRefresh: mplId.forceRefreshMplIdS18 },
    mpl_ph_s18: { status: mplPh.getMplPhS18Status, forceRefresh: mplPh.forceRefreshMplPhS18 },
    mct_2026: { status: mct.getMct2026Status, forceRefresh: mct.forceRefreshMct2026 }
  } as const;

  type EngineKey = keyof typeof TOURNAMENT_ENGINE_CONFIG;
  const allKeys = Object.keys(TOURNAMENT_ENGINE_CONFIG) as EngineKey[];
  const targetKeys: EngineKey[] = requestedIds.length > 0
    ? requestedIds.map((id) => {
        if (!(id in TOURNAMENT_ENGINE_CONFIG)) {
          throw new Error(`Unknown tournament engine id: ${id}. Valid: ${allKeys.join(", ")}`);
        }
        return id as EngineKey;
      })
    : allKeys;

  const summary: Array<{
    engineId: string;
    status: string;
    totalMaps: number;
    totalMatches: number;
    generatedAt: string;
    source: string;
  }> = [];

  for (const engineId of targetKeys) {
    const cfg = TOURNAMENT_ENGINE_CONFIG[engineId];
    const runner = runners[engineId];

    if (force) {
      console.info(`[tournament:sync] force refreshing ${engineId} from upstream...`);
      const fresh = await runner.forceRefresh();
      summary.push({
        engineId,
        status: cfg.status,
        totalMaps: fresh.totalMaps,
        totalMatches: fresh.matches.length,
        generatedAt: fresh.generatedAt,
        source: "scraped->postgres"
      });
      continue;
    }

    const existing = await store.loadPersistedTournamentDatasetWithSource<{
      generatedAt: string;
      totalMaps: number;
      matches?: unknown[];
    }>(engineId);

    if (existing) {
      const hasPg = existing.source === "postgres"
        ? true
        : await store.hasPostgresTournamentSnapshot(engineId);
      const totalMaps = Number(existing.dataset.totalMaps ?? 0);
      const totalMatches = Array.isArray(existing.dataset.matches) ? existing.dataset.matches.length : 0;
      const generatedAt = existing.dataset.generatedAt;

      if (!hasPg) {
        await store.savePersistedTournamentDataset({
          engineId,
          status: cfg.status,
          pages: cfg.pages,
          totalMaps,
          totalMatches,
          generatedAt,
          dataset: existing.dataset
        });
        summary.push({
          engineId,
          status: cfg.status,
          totalMaps,
          totalMatches,
          generatedAt,
          source: "redis->postgres"
        });
      } else {
        summary.push({
          engineId,
          status: cfg.status,
          totalMaps,
          totalMatches,
          generatedAt,
          source: existing.source
        });
      }
      continue;
    }

    console.info(`[tournament:sync] no snapshot found for ${engineId}, scraping once into PostgreSQL...`);
    const fresh = await runner.forceRefresh();
    summary.push({
      engineId,
      status: cfg.status,
      totalMaps: fresh.totalMaps,
      totalMatches: fresh.matches.length,
      generatedAt: fresh.generatedAt,
      source: "scraped->postgres"
    });
  }

  console.table(summary);
  process.exit(0);
}

main().catch((error) => {
  console.error("[tournament:sync] failed:", error);
  process.exit(1);
});
