# My Performance Sync

**My Performance Sync** is a **Zepp OS 4.0 Mini Program** for the **Amazfit Balance 2**, paired with a smartphone App-Side Service and a **Supabase Edge Function** (`sync-health-snapshot`).

It reads official on-device health and workout-status sensors directly on the watch and uploads structured daily snapshots to Supabase for use in the companion mobile app [`my-performance`](https://github.com/pfurtschellermoritz-web/my-performance).

> **UI Language Note:** The on-watch interface and Zepp App settings page are currently written in German (`de-DE` default), while repository documentation is provided in English.

---

## Project Goals

- Provide a self-hosted, free, and reliable manual sync pipeline (e.g., morning and evening) from the **Amazfit Balance 2** to **Supabase** without third-party cloud brokers.
- Preserve raw health snapshots (`public.health_snapshots`) while maintaining clean, idempotent daily aggregates (`public.daily_health_metrics`).
- Keep credentials out of source code: backend URL and sync token are entered at runtime in the Zepp App settings page and verified server-side using constant-time comparison.

---

## Implemented Features

- **Zepp OS 4.0 Watch App (`page/index.js`, `utils/health-collector.js`):**
  - Collects 7 official Zepp OS API 4.0 sensor groups directly on the Amazfit Balance 2:
    1. **Heart Rate:** latest BPM, resting HR, daily summary max, and today's minute-level samples/stats.
    2. **Sleep:** total sleep duration, sleep score, sleep stages (deep, REM, light, awake), start/end minute of day, and naps.
    3. **Stress:** current value, hourly readings for today, and last-week daily averages.
    4. **Blood Oxygen (SpO₂):** current reading, recent 24h measurements, and hourly averages.
    5. **Steps:** current step count and daily target.
    6. **Calories:** active calories burned and daily target.
    7. **Workout Status:** `vo2Max`, `trainingLoad`, and unmodified raw `fullRecoveryTime`.
  - Manual one-tap sync button, phone connection ping (`PING`), and local sensor preview on the watch.
- **Zepp App-Side Service (`app-side/index.js`, `setting/index.js`):**
  - Runs inside the official Zepp App on iOS/Android.
  - Receives snapshots over Bluetooth via `@zeppos/zml`, forwards them via HTTPS `POST` to Supabase, and stores the last upload status/timestamp (never logging token values).
  - Settings screen in the Zepp App for configuring the HTTPS endpoint URL and personal sync token.
- **Supabase Backend (`supabase/functions/sync-health-snapshot/`, `supabase/migrations/`):**
  - Constant-time bearer/header token validation (`SYNC_API_TOKEN`) and payload size/schema validation (max 256 KB).
  - Archives raw payloads in `public.health_snapshots`.
  - Normalizes and merges daily metrics idempotently via PostgreSQL RPC `upsert_daily_health_metrics` into `public.daily_health_metrics` and `public.daily_health_metric_snapshots` (never overwriting morning sleep data with empty evening values, preserving cumulative maxima/minima).
  - Includes weekly, monthly, and yearly SQL views (`v_weekly_health_metrics`, `v_monthly_health_metrics`, `v_yearly_health_metrics`) with `security_invoker = true` and RLS (`auth.uid() = user_id`).

### Planned Features (Not Yet Implemented)

- **Automated Background Sync:** Synchronization is currently manual on the watch (designed for reliable morning and evening uploads).
- **Workout History Details:** Detailed workout tracks/splits are intentionally not collected on the watch; workout history is handled via Strava in [`my-performance`](https://github.com/pfurtschellermoritz-web/my-performance).

---

## Technology Stack

- **Watch App & Side Service:** Zepp OS API Level 4.0 (`@zeppos/zml`, `@zos/sensor`, `@zos/ui`, `@zos/storage`, `@zos/device`)
- **Backend:** Supabase Edge Function (Deno / TypeScript)
- **Database:** Supabase PostgreSQL (RLS, idempotent PL/pgSQL RPC, SQL views)

---

## Architecture & Data Flow

```text
Amazfit Balance 2 (page/index.js + utils/health-collector.js)
        │  Bluetooth / ZML RPC (SYNC_HEALTH_SNAPSHOT)
        ▼
Official Zepp App on Smartphone (app-side/index.js)
        │  HTTPS POST (Authorization: Bearer <SYNC_API_TOKEN>)
        ▼
Supabase Edge Function (sync-health-snapshot)
        ├─► INSERT public.health_snapshots (raw archive)
        └─► RPC upsert_daily_health_metrics(...)
                ├─► UPSERT public.daily_health_metrics (RLS: auth.uid() = user_id)
                └─► INSERT public.daily_health_metric_snapshots (idempotent dedup)
        │
        ▼
Companion App (my-performance)
```

---

## Prerequisites

- **Amazfit Balance 2** (or compatible Zepp OS 4.0 round 480px device) paired with the **official Zepp App**
- **Node.js** and **Zepp CLI (`zeus`)** for building/installing the Mini Program
- A **Supabase** project with an existing `public.health_snapshots` table and an authenticated user in `auth.users`

---

## Installation & Setup

### 1. Clone and install dependencies

```bash
git clone https://github.com/pfurtschellermoritz-web/my-performance-sync.git
cd my-performance-sync
npm install
```

### 2. Apply the database migration

Apply `supabase/migrations/20261126221000_create_daily_health_metrics.sql` to your Supabase database.

> **Optional Backfill Script:** If you already have historical rows in `public.health_snapshots`, you can run `supabase/sql/backfill_daily_health_metrics.sql` in the Supabase SQL Editor. **Before running it, replace the placeholder UUID `00000000-0000-0000-0000-000000000000` with your own `auth.users.id`.**

### 3. Configure Supabase Edge Function secrets

See `.env.example` for the required server-side secrets (all values below are placeholders — never commit real secrets):

```env
SYNC_API_TOKEN=your_random_sync_api_token_here
SYNC_DEFAULT_USER_ID=00000000-0000-0000-0000-000000000000
SYNC_TIMEZONE=Europe/Vienna
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key_here
```

Deploy `supabase/functions/sync-health-snapshot` to your Supabase project.

### 4. Build & configure on the watch / Zepp App

- Note: `app.json` uses `appId: 20274`. If you publish or register your own Zepp OS app in the Zepp Developer Console, update `app.appId` accordingly.
- Build and preview/install onto your Amazfit Balance 2 using the Zepp OS CLI (`zeus`).
- Open the **official Zepp App** → Mini Program settings for **My Performance Sync** and enter:
  - **Server URL:** `https://your-project-ref.supabase.co/functions/v1/sync-health-snapshot`
  - **Personal Sync Token:** Your `SYNC_API_TOKEN`

---

## Notes on Amazfit Balance 2, Strava & Gemini

- **iOS Background Suspension:** On iPhone, iOS may suspend the official Zepp App when idle in the background. Briefly opening the official Zepp App wakes the App-Side Service so the watch upload completes reliably in a few seconds.
- **Strava & Gemini Integration:** Strava OAuth/activity sync and the Google Gemini AI Running Coach live in the companion repository [`my-performance`](https://github.com/pfurtschellermoritz-web/my-performance), which reads the daily health records written by this project.

---

## Known Limitations

- **No HRV (RMSSD):** Official Zepp OS API Level 4.0 does not provide an HRV API. HRV fields (`hrv_rmssd_ms`) remain `null` unless populated by an external source.
- **No Automated Watch Background Sync:** Syncing requires tapping the sync button on the watch (intended for twice-daily morning/evening use).
- **Single-User Default Mapping:** `sync-health-snapshot` maps incoming snapshots to `SYNC_DEFAULT_USER_ID` configured as a server-side secret.
- **Raw Recovery Time:** `fullRecoveryTime` from `Workout.getStatus()` is stored unmodified as `full_recovery_time_raw` without assuming units.

---

## Security & License

- See [SECURITY.md](./SECURITY.md) for security details and vulnerability reporting.
- Licensed under the [MIT License](./LICENSE).
