# MLBB Tools — Draft Arena Intelligence Platform

TypeScript monorepo powering **Draft Arena** (`https://draftarenax.com`) — a Mobile Legends: Bang Bang analytics, counter-pick laboratory, tournament meta intelligence platform, and **5v5 Draft Mastermind** engine running on Hono, SvelteKit, Drizzle ORM, PostgreSQL, Redis, and BullMQ.

---

## Table of Contents

1. [Platform Highlights](#platform-highlights)
2. [System Architecture](#system-architecture)
3. [Draft Arena Intelligence ("The Brain")](#draft-arena-intelligence-the-brain)
4. [Product Modules & UX Architecture](#product-modules--ux-architecture)
5. [API Reference](#api-reference)
6. [Worker & Ingestion Pipeline](#worker--ingestion-pipeline)
7. [Repository Structure](#repository-structure)
8. [Prerequisites & Local Development](#prerequisites--local-development)
9. [Environment Variables](#environment-variables)
10. [Database Operations](#database-operations)
11. [VPS Fresh Install & Operations](#vps-fresh-install--operations)
12. [CI/CD & Release Management](#cicd--release-management)
13. [Scripts Reference](#scripts-reference)
14. [Troubleshooting](#troubleshooting)

---

## Platform Highlights

- **7 Dedicated Draft Engines:** Switch seamlessly between **Community Ranked** (live GMS rank telemetry + community votes) and **6 Pro Tournament Engines** (`MPL ID`, `MPL ID S18`, `MPL PH`, `MPL PH S18`, `M7 World Championship`, `MSC 2026`).
- **Hierarchical Empirical Bayes Scoring:** Cold-start and sparse tournament datasets shrink smoothly toward a pooled cross-league pro consensus prior and live community counter feedback — no blind guesses or `0.5` flat defaults.
- **Composition Physics & Win Probability:** Evaluates Physical/Magic/Mixed damage split, 6-archetype macro matchup matrices (`dive`, `sustain`, `poke`, `teamfight`, `burst`, `splitpush`), bipartite 5-lane role feasibility, and per-pick **What-If Win Probability Delta (`+X.X% WR`)**.
- **Sub-50ms Cached & Pre-Warmed Serving:** L1 in-memory cache (`Map`) + L2 Redis (`stale-while-revalidate`) + non-blocking server boot pre-warming across all 7 engines + prior dataset.
- **Zero-Login Repeat-Visit Hooks:** Persistent `★ Comfort Pool` (`localStorage`, synced across Draft Room & Counter Lab), shareable draft permalinks (`?eng=&side=&a=&e=&ab=&eb=`), 7-day **Patch Pulse Movers**, and live `👍`/`👎` counter usefulness voting that feeds directly back into the engine prior.
- **Tournaments & Telegram Bot Ops:** End-to-end bracket generator (`Regular Season`, `Round Robin`, `Double Round Robin`, `Playoffs`), pairing shuffle preview, standings, and public team rosters.

---

## System Architecture

```mermaid
flowchart TB
  User["Mobile / Desktop Browser (draftarenax.com)"] --> Nginx["mlbb-nginx (TLS Edge)"]
  Telegram["Telegram Webhook"] --> Nginx

  Nginx -->|"/"| Web["mlbb-web (SvelteKit SSR, blue/green)"]
  Nginx -->|"/api/*"| Api["mlbb-api (Hono + Node 22, blue/green)"]

  subgraph Brain["Draft & Meta Engines (In-Memory + L1/L2 Cache)"]
    Prewarm["Boot Pre-Warm (8 targets)"]
    Prior["consensus-prior.ts\n(6 Pro Leagues + Votes + Feedback)"]
    CommEng["community-engine.ts\n(Matrix Cache + Bayes Blend)"]
    TournEng["tournament-engine.ts\n(SWR Redis + Multi-League)"]
    Physics["packages/shared\n(Physics, Archetype, Feasibility)"]
  end

  Api --> Brain
  Brain --> Redis["mlbb-redis (Redis 7 L2 Cache + BullMQ)"]
  Api --> PG["mlbb-postgres (PostgreSQL 16 + Drizzle ORM)"]

  Worker["mlbb-worker (BullMQ + Cron */30m)"] --> PG
  Worker --> Redis
  GMS["Upstream GMS & Liquipedia APIs"] --> Worker
  Supabase["Supabase Community Votes (optional)"] --> Worker
```

### Multi-Tier Caching Strategy

| Tier | Mechanism | TTL / Scope | Purpose |
|------|-----------|-------------|---------|
| **Boot Pre-Warm** | `Promise.allSettled` on server startup | App lifecycle (`apps/api/src/index.ts`) | Eliminates cold first-request compiles across all 7 hero pools + consensus prior |
| **L1 In-Memory** | Process-local `Map` & matrix cache | `30s`–`5m` (`cache.ts`, `consensus-prior.ts`, `community-engine.ts`) | Zero-hop lookup for counter/synergy/stat matrices |
| **L2 Redis SWR** | Redis with `stale-while-revalidate` | `6h` fresh / `24h` stale (`tournament:<id>:dataset:v2`), `30m` movers | Instant response with async background refresh; survives container restarts |
| **CDN / HTTP Edge** | `Cache-Control: public` + `stale-while-revalidate` | `300s`–`900s` | Offloads repeat reads for static/public endpoints |

---

## Draft Arena Intelligence ("The Brain")

Every pick/ban recommendation and matchup evaluation flows through a shared intelligence pipeline across `apps/api/src/lib/` and `packages/shared/src/`.

### 1. Hierarchical Consensus Prior & Empirical Bayes Shrinkage
File: [`apps/api/src/lib/consensus-prior.ts`](apps/api/src/lib/consensus-prior.ts)

Tournament leagues often have uneven sample sizes (e.g., an early-week tournament split vs. 300+ maps in MPL ID). Rather than treating 1–2 games as truth or falling back to a flat `0.50`, `loadConsensusPrior()` builds a unified cross-source prior from all 6 tournament datasets (`tournament:<engineId>:dataset:v2`), Supabase `community:votes`, and live user feedback (`community:feedback:v1`).

For any hero matchup $(c, e)$ or synergy pair $(a, b)$, `resolveHierarchicalCounter()` and `resolveHierarchicalSynergy()` blend three evidence tiers via Empirical Bayes shrinkage:

$$
w_{\text{local}} = \frac{n_{\text{local}}}{n_{\text{local}} + k}, \quad w_{\text{pro}} = \frac{n_{\text{ext}}}{n_{\text{ext}} + 5} \cdot (1 - w_{\text{local}}), \quad w_{\text{comm}} = \min\!\left(0.48, \frac{\log_2(v_{\text{comm}} + 1)}{5} \cdot 0.48\right)
$$

$$
S_{\text{final}} = \text{clamp}_{0..1}\!\left(\frac{w_{\text{local}} S_{\text{local}} + w_{\text{pro}} S_{\text{pro\_ext}} + w_{\text{comm}} S_{\text{comm}} + w_{\text{base}} \cdot 0.50}{\sum w}\right)
$$

- **`local`**: Matches from the active engine (`k = 6` when pro pool exists, `k = 4` otherwise).
- **`pro_consensus`**: External pro league matches excluding the active dataset (prevents double-counting).
- **`community`**: Community vote density boosted in real time by net user `👍`/`👎` feedback (`netBoost = max(0, 2 * up - down)` via `POST /draft/feedback` + `invalidateConsensusPriorCache()`).
- **Direct vs. Comp Classification (`classifyCounterRelation`)**: Distinguishes direct lane counters (`lane`, when candidate and enemy share a canonical role-pool lane) from macro/teamfight counters (`comp`) and surfaces proven `proMatches` & lane context inside tactical explanations.

### 2. Composition Physics & Calibrated Win Probability
File: [`packages/shared/src/composition-physics.ts`](packages/shared/src/composition-physics.ts)

Pure hero statistics fail when a draft lacks magic damage or walks into a hard dive/sustain win condition. The physics layer models real MLBB draft constraints:

| Function | Responsibility | Key Signals |
|----------|----------------|-------------|
| `classifyHeroDamageType(hero)` | Classifies each hero as `physical`, `magic`, or `mixed` | Hero primary/secondary roles + `specialities` (`Magic Damage`, `Mixed Damage`) |
| `analyzeDamageBalance(heroes)` | Audits team damage split (3+ picks) | Applies `-0.06` (3 picks) / `-0.12` (4–5 picks) mono-damage penalty + emits `"Heavy Physical..."` / `"Heavy Magic..."` warnings |
| `damageBalanceBonus(cand, team)` | Scores candidate heroes fixing a mono-damage gap | `+0.10` to `+0.14` bonus for filling missing damage type; `-0.05` penalty for worsening mono-damage skew |
| `counterArchetypeBonus(cand, enemyArch)` | Rewards kits that structurally shut down enemy macro style | Matches 6 enemy archetypes (`dive`, `sustain`, `poke`, `teamfight`, `burst`, `splitpush`) against counter roles & specialities (`maxBonus` up to `+0.12`) |
| `buildTacticalReasons(input)` | Generates human-readable tactical bullet reasons | Always resolves hero catalog names (including off-meta picks), same-lane matchup count, synergy win rate, lane fill, damage fix, and early-blind safety |
| `computeCalibratedWinProb(input)` | Logistic win probability calibrated by draft completeness | Combines Tier (`28`), Counter Edge (`34`), Synergy (`16`), Lane Coverage (`14`), Archetype Edge (`12`), minus Damage Penalty (`-24`), scaled by sample confidence |
| `computeWhatIfPreview(opts)` | Simulates drafting candidate $h$ right now | Returns `winProbDelta` (`+X.X% WR`), `projectedWinProb`, `fillsLane`, and `damageFix` for top candidates |

### 3. Bipartite Role Feasibility & Archetype Detection
- **5-Lane Bipartite Solver ([`packages/shared/src/draft-feasibility.ts`](packages/shared/src/draft-feasibility.ts)):** `buildRolePoolMap()` and `evaluateDraftFeasibility()` use recursive backtracking over `(EXP, Jungle, Mid, Gold, Roam)` using multi-lane hero flexibility to determine optimal lane assignments (`heroToLane`) and missing positions (`missingRoles`).
- **Archetype Profiler ([`packages/shared/src/archetypes.ts`](packages/shared/src/archetypes.ts)):** `detectArchetypes()` and `summarizeArchetype()` inspect specialities & roles across a drafting lineup to surface dominant and secondary strategic identities (e.g., `Dive · Teamfight`) in the live HUD.

### 4. Phase-Adaptive Scoring Curves
File: [`packages/shared/src/scoring.ts`](packages/shared/src/scoring.ts)

`phaseWeights()` shifts recommendation priorities across the 5-pick progression:
- **Early Picks (`Pick 1–2` · Meta / Flex Phase):** Prioritizes tier power, flex-lane ambiguity, side advantage, and **Blind Pick Safety** (penalizes easily hard-countered heroes early).
- **Mid Picks (`Pick 3` · Transition Phase):** Balances synergy hooks, archetype stabilization, and lane completion.
- **Late Picks (`Pick 4–5` · Counter / Closure Phase):** Heavily weights enemy matchup counters, same-lane dominance, damage-split repair (`damageBalanceBonus`), enemy archetype shutdown (`counterArchetypeBonus`), and 5/5 lane feasibility closure.

### 5. Community vs. Tournament Engines
- **Community Ranked Engine ([`apps/api/src/lib/community-engine.ts`](apps/api/src/lib/community-engine.ts)):** Uses pre-indexed `Map` caches built from `counter_matrix` & `synergy_matrix` (fixed self-synergy SQL leak via `hero_a <> hero_b`), ranked timeframe weights, community votes, and shared physics/What-If simulation.
- **Multi-League Tournament Engine ([`apps/api/src/lib/tournament-engine.ts`](apps/api/src/lib/tournament-engine.ts)):** Factory powering `mpl_id`, `mpl_id_s18`, `mpl_ph`, `mpl_ph_s18`, `m7`, and `msc_2026` with Liquipedia draft ingestion, catalog fallbacks for off-meta picks, protection-ban intelligence, post-match swap diagnostics, and Redis-first SWR hydration.

---

## Product Modules & UX Architecture

All web views (`apps/web/src/routes/`) follow a **Mobile-First Draft Arena** design system (`#020712` / `#06172E` / `#00E5FF`) with zero horizontal overflow (`minmax(0, 1fr)`), accessible `>= 44px` touch targets, and instant cross-module deep links:

| Route | Module | Key Capabilities |
|-------|--------|------------------|
| `/` | **Command Hub** | Quick hero jump, engine switcher, **Live Meta Snapshot**, **Patch Pulse · 7D Movers** (`Rising ↑` / `Ban Surge` / `Falling ↓` powered by `GET /meta/movers`), Pro Match Breakdown cards, and Upcoming Tournaments |
| `/draft-master` | **Draft Mastermind Cockpit** | Single-viewport 5v5 Ranked/Tournament pick-ban simulator with AI recommendation rail (`+X.X% WR` delta, Archetype pill, Damage balance warning), Floating Tactical Breakdown sheet, **Shareable Draft Permalinks** (`?eng=&side=&a=&e=&ab=&eb=`), **`★ Comfort Pool`** filter/badges, and `👍`/`👎` counter voting |
| `/counter-pick` | **Counter Lab** | Doom-scrolling enemy selector (up to 5 heroes) + live ranked counter feed with lane/role filters, `★ Pool` filter & toggle, per-enemy matchup proof, and direct `👍`/`👎` feedback |
| `/hero-tier` | **Arena Tier List** | Mobile-first `SS–D` hierarchy grouped by tier/lane with deep links into Counter Lab, Arena Stats, and Draft Room |
| `/hero-statistics` | **Arena Statistics** | Win/Pick/Ban telemetry across rank scopes and timeframes (`1d`–`30d`) with hero quick-jump |
| `/tournaments` | **Tournament Hub & Brackets** | Public event directory, rules/tutorial, live standings, and interactive bracket views (`/tournaments/[id]`) |

---

## API Reference

Base URL (production): `https://draftarenax.com/api` (proxied to `mlbb-api` `:8787`).

### Core Meta, Stats & Movers

| Method | Endpoint | Purpose |
|--------|----------|---------|
| `GET` | `/health` | Liveness probe (PostgreSQL connectivity) |
| `GET` | `/health/full` | Readiness probe (PostgreSQL + Redis latency check) |
| `GET` | `/heroes` | Canonical hero catalog (`mlid`, `name`, `roles`, `lanes`, `specialities`, `imageKey`) |
| `GET` | `/stats` | Hero statistics filtered by `timeframe` (`1d..30d`), `rank`, and sorting |
| `GET` | `/tier` | Computed `SS–D` tier list per segment and timeframe |
| `GET` | `/meta/last-updated` | Freshness timestamps (`statsFetchedAt`, `tierComputedAt`, `countersComputedAt`) |
| `GET` | `/meta/movers` | **7-Day Meta Movers** (`rising`, `banSurge`, `falling` deltas from `hero_stats_snapshots`, cached 30m in Redis) |
| `POST` | `/counters` | Multi-enemy counter ranking for Counter Lab |

### Draft Intelligence & Feedback Engines

Each engine slug (`community`, `mpl-id`, `mpl-id-s18`, `mpl-ph`, `mpl-ph-s18`, `m7`, `msc-2026`) exposes a uniform contract:

| Method | Endpoint Pattern | Purpose |
|--------|------------------|---------|
| `GET` | `/draft/<engine>/status` | Readiness, total maps covered, and last ingestion timestamp |
| `GET` | `/draft/<engine>/heroes` | Engine hero stats, win/pick/ban rates, and role pools |
| `GET` | `/draft/<engine>/heroes/:mlid` | Deep hero profile (lane splits, top counters, best allies) |
| `GET` | `/draft/<engine>/heroes/:mlid/counters` | Sorted counter & synergy pairs for a single hero |
| `POST` | `/draft/<engine>/analyze` | Turn-aware pick/ban recommendations, phase weights, archetype summary, damage warnings, What-If preview & win prob |
| `POST` | `/draft/<engine>/matchup` | Full 5v5 matchup evaluation (`allyWinProb`, `enemyWinProb`, top counter pairs, key strategic factors) |
| `GET` | `/draft/<engine>/postmatch` | Pro match composition intelligence & swap patterns |
| `POST` | `/draft/feedback` | Records user `👍`/`👎` counter pair telemetry (`community:feedback:v1`) and invalidates hierarchical prior cache |

---

## Worker & Ingestion Pipeline

```text
GMS API (cron: */30 * * * * via INGEST_CRON)
  └─ heroStatsLatest + heroStatsSnapshots
       └─ tierResults (42 segments per timeframe)
            ├─ counterMatrix (top-40 counters per hero)
            └─ synergyMatrix (top-30 synergies per hero)

Hourly Community Vote Sync (worker)
  └─ Supabase `counter_pick_votes` → Redis `community:votes` (3h TTL)

POST /draft/<engine>/analyze
  ├─ Hero stats + tier map       (L1 Memory → Redis → PostgreSQL)
  ├─ Counter + synergy matrices  (L1 Memory → Redis → PostgreSQL)
  ├─ Hero role pool              (Bipartite feasibility solver)
  ├─ consensus-prior.ts          (Pooled 6-league pro data + community votes + feedback)
  └─ composition-physics.ts      (Damage split + Archetype counters + What-If + Win Prob)
```

---

## Repository Structure

```text
mlbb-tools/
├── apps/
│   ├── api/                        @mlbb/api — Hono REST API, Draft Engines & Telegram Bot
│   │   └── src/
│   │       ├── index.ts            API routes, boot pre-warm & graceful shutdown
│   │       └── lib/
│   │           ├── cache.ts                L1 Map + L2 Redis wrapper
│   │           ├── consensus-prior.ts      Cross-league pro + community Empirical Bayes prior
│   │           ├── community-engine.ts     Community ranked analyzer & matrix cache
│   │           ├── tournament-engine.ts    Multi-league tournament analyzer + SWR hydration
│   │           └── tournament-engine-config.ts
│   ├── web/                        @mlbb/web — SvelteKit frontend (draftarenax.com)
│   │   └── src/
│   │       ├── lib/comfort-pool.ts         Zero-login localStorage ★ Comfort Pool store
│   │       └── routes/                     Command Hub, Draft Master, Counter Lab, Tier, Stats, Tournaments
│   └── worker/                     @mlbb/worker — BullMQ cron jobs (stats, tiers, counters, votes)
├── packages/
│   ├── db/                         @mlbb/db — Drizzle PostgreSQL schema & SQL migrations
│   ├── shared/                     @mlbb/shared — Scoring, feasibility, archetypes & composition physics
│   ├── ui/                         @mlbb/ui — Shared Svelte UI components (`HeroAvatar`, `Skeleton`, etc.)
│   └── config/                     Shared TypeScript, ESLint & Prettier configs
├── infra/
│   ├── docker-compose.yml          Local development stack (Postgres + Redis)
│   ├── bluegreen/                  VPS Nginx + Blue/Green API/Web compose stacks & Dockerfiles
│   └── worker/                     VPS Worker compose stack
├── data/                           Bundled canonical hero metadata (`hero-meta-final.json`)
├── scripts/                        Deploy, API-only deploy, checklist, rollback & env prep scripts
└── .github/workflows/              CI (`ci.yml`), Blue/Green deploy (`deploy.yml`), Worker (`deploy-worker.yml`)
```

---

## Prerequisites & Local Development

### Required Versions

| Tool | Minimum | Check |
|------|---------|-------|
| Docker | 24.0+ | `docker --version` |
| Docker Compose | v2.20+ | `docker compose version` |
| Node.js | 22 LTS | `node --version` (local dev) |
| pnpm | 10.6.2 | `pnpm --version` (local dev) |
| Git | 2.x | `git --version` |

### Quick Start

```bash
git clone <repo-url> mlbb-tools && cd mlbb-tools
pnpm install
cp .env.example .env
pnpm dev
```

`pnpm dev` starts PostgreSQL + Redis, applies pending migrations, and runs `@mlbb/api` and `@mlbb/web` in parallel.

| Service | Local URL |
|---------|-----------|
| Web | http://localhost:5173 |
| API health | http://localhost:8787/health |
| API full health | http://localhost:8787/health/full |

### Worker (separate terminal)

```bash
pnpm worker:dev
```

---

## Environment Variables

### Local — `.env`

| Variable | Default | Description |
|----------|---------|-------------|
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/mlbb_tools` | PostgreSQL connection string |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection string |
| `API_PORT` | `8787` | API listen port |
| `WEB_PORT` | `5173` | Web listen port |
| `CORS_ORIGINS` | `*` | Allowed CORS origins |
| `VERCEL_API` | `https://<upstream-api-domain>/api.php` | Upstream Liquipedia endpoint or proxy URL |
| `VERCEL_API_PROXY_TOKEN` | _(blank)_ | Optional header token (`x-proxy-token`) |
| `WEB_APP_BASE_URL` | `http://localhost:5173` | Base URL for Telegram event links |
| `TELEGRAM_BOT_TOKEN` | _(blank)_ | Telegram bot token for webhook flow |
| `TELEGRAM_WEBHOOK_SECRET` | _(blank)_ | Secret validated on Telegram webhook requests |
| `INGEST_CRON` | `*/30 * * * *` | Worker ingestion cron schedule |
| `ACTIVE_TIMEFRAMES` | `7d,15d,30d` | Valid timeframes (`1d,3d,7d,15d,30d`) |
| `GMS_API_KEY` | _(blank)_ | Optional GMS bearer token |
| `SUPABASE_URL` | _(blank)_ | Optional Supabase project URL for community votes |
| `SUPABASE_ANON_KEY` | _(blank)_ | Optional Supabase anon key |

### VPS App Env — `.env.production` & Per-Service Overrides

Initialize service env overrides on VPS after editing `/opt/mlbb-tools/.env.production`:

```bash
cd /opt/mlbb-tools
ENV_FILE=/opt/mlbb-tools/.env.production ./scripts/prepare-service-env.sh
```

| File | Purpose |
|------|---------|
| `.env.production` | Shared baseline (DB, Redis, `WEB_APP_BASE_URL`, `PUBLIC_WEB_BASE_URL`, `POSTGRES_*`, `REDIS_PASSWORD`, Telegram) |
| `.env.api.production` | API-only overrides |
| `.env.web.production` | Web-only overrides (`PUBLIC_API_BASE_URL`, `PUBLIC_API_PROXY_ENABLED`) |
| `.env.worker.production` | Worker baseline prep |
| `/opt/mlbb-worker/infra/worker/.env.worker` | Production worker runtime env (`mlbb-postgres:5432`, `mlbb-redis:6379`) |

### Draft Engine Tuning Overrides (Optional)

```bash
COUNTERS_BLEND_WEIGHTS=community=55%,counter=25%,tier=20%
COUNTERS_BLEND_SOURCES=community,counter,tier
DRAFT_COUNTER_LANE_SATURATION_PENALTY_MAX=18%
DRAFT_COUNTER_FLEX_EARLY_BONUS=10%
DRAFT_COUNTER_UNCERTAINTY_MAX=35%
DRAFT_COUNTER_COMMUNITY_DAMPING_MIN=45%
DRAFT_COUNTER_COMMUNITY_VOTE_REF=250
DRAFT_COUNTER_DIVERSITY_ROLE_PENALTY=6%
DRAFT_COUNTER_DIVERSITY_ARCHETYPE_PENALTY=4%
DRAFT_COUNTER_DIVERSITY_LANE_PENALTY=5%
DRAFT_COUNTER_DIVERSITY_FLOOR=35%
```

---

## Database Operations

```bash
pnpm db:migrate         # apply pending SQL migrations (auto-loads .env / .env.local / .env.production)
pnpm db:studio          # open Drizzle Studio
pnpm meta:refresh       # re-fetch hero metadata snapshot
pnpm --filter @mlbb/db db:generate   # generate migration after schema update

# Apply migrations against remote VPS PostgreSQL
DATABASE_URL="postgresql://postgres:<pw>@<VPS_IP>:5432/mlbb_tools" pnpm db:migrate
```

All SQL migrations live in [`packages/db/migrations`](packages/db/migrations):
- Tournament bot features require `0004_tournament_events.sql`.
- Configurable playoff advance slots require `0010_tournament_advance_to_playoffs.sql` (`advance_to_playoffs` default `4`).

---

## VPS Fresh Install & Operations

Execute on a fresh Ubuntu/Debian VPS to stand up the full production stack (`Nginx + API + Web + PostgreSQL + Redis + Worker`):

### 1. Install Docker, Compose v2 & Git

```bash
apt-get update
apt-get remove -y docker docker-engine docker.io containerd runc 2>/dev/null || true
curl -fsSL https://get.docker.com | sh
usermod -aG docker "$USER"
apt-get install -y git
docker --version && docker compose version && git --version
```

### 2. Clone Repository & Configure Environment

```bash
git clone <repo-url> /opt/mlbb-tools
cd /opt/mlbb-tools
cp .env.production.example .env.production
# Set POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB, REDIS_PASSWORD, and app URLs
mkdir -p /opt/mlbb-worker/infra/worker
cp /opt/mlbb-tools/infra/worker/.env.example /opt/mlbb-worker/infra/worker/.env.worker
```

### 3. Start Shared Infrastructure (`mlbb-postgres` + `mlbb-redis`)

```bash
cd /opt/mlbb-tools
docker compose -f infra/bluegreen/docker-compose.shared.yml --env-file .env.production up -d postgres redis
docker exec mlbb-postgres pg_isready -U postgres -d mlbb_tools
REDIS_PASS=$(grep ^REDIS_PASSWORD /opt/mlbb-tools/.env.production | cut -d= -f2)
docker exec mlbb-redis redis-cli -a "$REDIS_PASS" --no-auth-warning ping
```

### 4. Firewall, Migrations & Worker Bootstrap

```bash
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
DATABASE_URL="postgresql://postgres:<pw>@<VPS_IP>:5432/mlbb_tools" pnpm db:migrate

cp /opt/mlbb-tools/infra/worker/docker-compose.yml /opt/mlbb-worker/infra/worker/docker-compose.yml
cd /opt/mlbb-worker/infra/worker
IMAGE_PREFIX=ghcr.io/<owner>/mlbb-tools IMAGE_TAG=latest docker compose pull
IMAGE_PREFIX=ghcr.io/<owner>/mlbb-tools IMAGE_TAG=latest docker compose up -d
```

### Blue/Green Slot Management & Health Probes

- Active API/Web containers run on `mlbb_net` (`mlbb-api-green` / `mlbb-web-green` or `-blue`) behind `mlbb-nginx`.
- Release metadata is tracked in `infra/bluegreen/.deploy/releases.jsonl`.
- Verify live deployment:

```bash
cd /opt/mlbb-tools
bash scripts/deploy-checklist.sh
curl -sf https://draftarenax.com/api/health/full
curl -sf https://draftarenax.com/api/meta/movers | head -c 300
```

---

## CI/CD & Release Management

| Workflow | Trigger | What it does |
|----------|---------|--------------|
| `.github/workflows/ci.yml` | push / PR | Lint, typecheck, and build verification |
| `.github/workflows/deploy.yml` | push to `main` (`api/web/infra/shared/data`) or manual | Path-aware (`api-only` or `full`) image build → push to GHCR → blue/green VPS rollout |
| `.github/workflows/deploy-worker.yml` | push to `main` (`worker/db/shared`) | Builds worker image → pushes to GHCR → restarts `mlbb-worker` on VPS |

Required GitHub repository secrets: `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `WORKER_HOST`, `WORKER_USER`, `WORKER_SSH_KEY`, `GHCR_USERNAME`, `GHCR_TOKEN`.

---

## Scripts Reference

| Script | Command | Description |
|--------|---------|-------------|
| Dev stack | `pnpm dev` | Start Postgres + Redis + API + Web locally |
| Dev worker | `pnpm worker:dev` | Start worker with hot-reload |
| Background services | `pnpm services:start` / `pnpm services:stop` | Manage local background services |
| Shared engine tests | `pnpm --filter @mlbb/shared test` | Run unit tests (feasibility, archetypes, composition physics) |
| Build all | `pnpm build` | Compile all workspace packages |
| Lint / Typecheck | `pnpm lint` / `pnpm typecheck` | Workspace linting & type validation |
| DB migrate / studio | `pnpm db:migrate` / `pnpm db:studio` | Run migrations or launch Drizzle Studio |
| Meta refresh | `pnpm meta:refresh` | Re-fetch bundled hero metadata snapshot |
| Deploy checklist | `bash scripts/deploy-checklist.sh` | Post-deploy guardrail across env, DB, Redis, engines & Telegram |
| Rollback release | `bash scripts/rollback-release.sh [full\|api-only] [tag]` | Instant rollback to previous release tag |

---

## Troubleshooting

- **API `/health/full` reports `redis: false`:** Verify `mlbb-redis` health (`docker ps`), confirm `REDIS_URL` matches `redis://:<password>@mlbb-redis:6379` (note leading colon before password), and ensure container joined `mlbb_net`.
- **Cold-start slow first query?** Confirm `[api] engines pre-warmed (8/8)` appears in `docker logs mlbb-api-green` within 2–5 seconds after container boot.
- **Worker community vote logs:** `SUPABASE_URL` and `SUPABASE_ANON_KEY` are optional; without them, `consensus-prior.ts` relies cleanly on pooled multi-league pro data plus live `POST /draft/feedback` votes.
- **GMS upstream outage:** Worker falls back to deterministic seeded snapshots so tier and matrix jobs keep running without downtime.

---

## Tournament Bot Notes

- Supported formats: `Regular Season` (`Round Robin`, `Double Round Robin`, `5 Round`, `Custom Round`) and `Playoffs` (independent BO rules for early rounds, semifinal, and final; configurable Top N advance).
- Scoring: `win = 1`, `draw = 0.5`, `loss = 0`, `bye = 1` (`BO1` supports `Draw (20m+)`).
- Operator guide is published live at `/tournaments/tutorial`.
