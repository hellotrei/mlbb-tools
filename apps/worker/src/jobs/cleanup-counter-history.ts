import { lt } from "drizzle-orm";
import { counterPickHistory, db, heroStatsSnapshots } from "@mlbb/db";

const RETENTION_DAYS = 30;

export async function runCleanupCounterPickHistory() {
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
  await db.delete(counterPickHistory).where(lt(counterPickHistory.createdAt, cutoff));
  await db.delete(heroStatsSnapshots).where(lt(heroStatsSnapshots.fetchedAt, cutoff));
}
