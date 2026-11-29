-- ============================================================================
-- Phase 3 Migration: Structured Daily Health & Performance Metrics
-- Projekt: my-performance (Zepp OS Mini Program -> Supabase)
--
-- WICHTIG:
-- - Bestehende Tabelle public.health_snapshots bleibt unveraendert als Roharchiv.
-- - Row Level Security (RLS) ist auf allen neuen Tabellen aktiviert.
-- - Schreibrechte ausschliesslich serverseitig ueber service_role.
-- - Leserechte fuer authenticated ausschliesslich auf eigene Datensaetze (auth.uid() = user_id).
-- - Idempotente Snapshot-Zaehlung ueber public.daily_health_metric_snapshots.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabelle: public.daily_health_metrics
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.daily_health_metrics (
  -- Primaerschluessel & eindeutige Nutzer-/Tageszuordnung
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  metric_date date NOT NULL,
  timezone text NOT NULL DEFAULT 'Europe/Vienna',

  -- Herzfrequenz
  resting_hr_bpm smallint CHECK (resting_hr_bpm IS NULL OR resting_hr_bpm BETWEEN 20 AND 220),
  hr_avg_bpm smallint CHECK (hr_avg_bpm IS NULL OR hr_avg_bpm BETWEEN 20 AND 240),
  hr_min_bpm smallint CHECK (hr_min_bpm IS NULL OR hr_min_bpm BETWEEN 20 AND 240),
  hr_max_bpm smallint CHECK (hr_max_bpm IS NULL OR hr_max_bpm BETWEEN 20 AND 250),
  hr_sample_count integer NOT NULL DEFAULT 0 CHECK (hr_sample_count >= 0),

  -- Schlaf (Hauptschlaf, Schlafphasen, Nickerchen)
  sleep_total_minutes smallint CHECK (sleep_total_minutes IS NULL OR sleep_total_minutes BETWEEN 0 AND 1440),
  sleep_score smallint CHECK (sleep_score IS NULL OR sleep_score BETWEEN 0 AND 100),
  sleep_deep_minutes smallint CHECK (sleep_deep_minutes IS NULL OR sleep_deep_minutes BETWEEN 0 AND 1440),
  sleep_rem_minutes smallint CHECK (sleep_rem_minutes IS NULL OR sleep_rem_minutes BETWEEN 0 AND 1440),
  sleep_light_minutes smallint CHECK (sleep_light_minutes IS NULL OR sleep_light_minutes BETWEEN 0 AND 1440),
  sleep_wake_minutes smallint CHECK (sleep_wake_minutes IS NULL OR sleep_wake_minutes BETWEEN 0 AND 1440),
  sleep_start_minute smallint CHECK (sleep_start_minute IS NULL OR sleep_start_minute BETWEEN 0 AND 1440),
  sleep_end_minute smallint CHECK (sleep_end_minute IS NULL OR sleep_end_minute BETWEEN 0 AND 1440),
  nap_total_minutes smallint CHECK (nap_total_minutes IS NULL OR nap_total_minutes BETWEEN 0 AND 720),

  -- Stress
  stress_avg smallint CHECK (stress_avg IS NULL OR stress_avg BETWEEN 1 AND 100),
  stress_max smallint CHECK (stress_max IS NULL OR stress_max BETWEEN 1 AND 100),
  stress_latest smallint CHECK (stress_latest IS NULL OR stress_latest BETWEEN 1 AND 100),
  stress_sample_count smallint NOT NULL DEFAULT 0 CHECK (stress_sample_count >= 0),

  -- SpO2
  spo2_avg_pct numeric(4,1) CHECK (spo2_avg_pct IS NULL OR spo2_avg_pct BETWEEN 50 AND 100),
  spo2_min_pct smallint CHECK (spo2_min_pct IS NULL OR spo2_min_pct BETWEEN 50 AND 100),
  spo2_latest_pct smallint CHECK (spo2_latest_pct IS NULL OR spo2_latest_pct BETWEEN 50 AND 100),
  spo2_sample_count smallint NOT NULL DEFAULT 0 CHECK (spo2_sample_count >= 0),

  -- Aktivitaet (Tageskumulativ)
  steps integer CHECK (steps IS NULL OR steps >= 0),
  steps_target integer CHECK (steps_target IS NULL OR steps_target >= 0),
  calories_kcal integer CHECK (calories_kcal IS NULL OR calories_kcal >= 0),
  calories_target_kcal integer CHECK (calories_target_kcal IS NULL OR calories_target_kcal >= 0),

  -- Trainingsstatus (Zepp OS Workout.getStatus - exakt nach realen Datentypen)
  -- Hinweis: full_recovery_time_raw speichert den unveraenderten Rohwert ohne Einheiten-Annahme.
  vo2_max integer CHECK (vo2_max IS NULL OR vo2_max BETWEEN 10 AND 100),
  training_load integer CHECK (training_load IS NULL OR training_load >= 0),
  full_recovery_time_raw text CHECK (
    full_recovery_time_raw IS NULL OR length(btrim(full_recovery_time_raw)) > 0
  ),

  -- Zukunftssichere Erweiterungsfelder (externe HRV-Quelle & Strava-Tagesaggregate)
  hrv_rmssd_ms numeric(6,2) CHECK (hrv_rmssd_ms IS NULL OR hrv_rmssd_ms > 0),
  hrv_source text,
  strava_workout_count smallint CHECK (strava_workout_count IS NULL OR strava_workout_count >= 0),
  strava_duration_sec integer CHECK (strava_duration_sec IS NULL OR strava_duration_sec >= 0),
  strava_distance_m numeric(10,2) CHECK (strava_distance_m IS NULL OR strava_distance_m >= 0),
  strava_elevation_gain_m numeric(8,2) CHECK (
    strava_elevation_gain_m IS NULL OR strava_elevation_gain_m >= 0
  ),

  -- Herkunft, Zeitstempel & Audit
  data_sources text[] NOT NULL DEFAULT ARRAY[]::text[],
  first_snapshot_id uuid REFERENCES public.health_snapshots(id) ON DELETE SET NULL,
  last_snapshot_id uuid REFERENCES public.health_snapshots(id) ON DELETE SET NULL,
  first_recorded_at timestamptz NOT NULL,
  last_recorded_at timestamptz NOT NULL,
  snapshot_count integer NOT NULL DEFAULT 0 CHECK (snapshot_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT uq_daily_health_metrics_user_date UNIQUE (user_id, metric_date)
);

COMMENT ON TABLE public.daily_health_metrics IS
  'Strukturierte Tageswerte fuer Gesundheits- und Performance-Analysen (1 Zeile pro user_id und lokalem metric_date).';
COMMENT ON COLUMN public.daily_health_metrics.full_recovery_time_raw IS
  'Unveraenderter Rohwert aus Zepp OS Workout.getStatus().fullRecoveryTime ohne Einheiten-Umrechnung.';

-- ----------------------------------------------------------------------------
-- 2. Dedup-/Zuordnungstabelle: public.daily_health_metric_snapshots
-- Garantiert, dass jeder Snapshot pro Nutzer und lokalem Tag hoechstens 1x gezaehlt wird.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.daily_health_metric_snapshots (
  daily_metric_id uuid NOT NULL REFERENCES public.daily_health_metrics(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  metric_date date NOT NULL,
  snapshot_id uuid NOT NULL REFERENCES public.health_snapshots(id) ON DELETE CASCADE,
  recorded_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (user_id, metric_date, snapshot_id)
);

COMMENT ON TABLE public.daily_health_metric_snapshots IS
  'Idempotente Zuordnung bereits verarbeiteter Roh-Snapshots (health_snapshots) zu Tagesdatensaetzen (daily_health_metrics).';

-- ----------------------------------------------------------------------------
-- 3. Indizes
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_daily_health_metrics_user_date_desc
  ON public.daily_health_metrics (user_id, metric_date DESC);

CREATE INDEX IF NOT EXISTS idx_daily_health_metrics_last_snapshot
  ON public.daily_health_metrics (last_snapshot_id);

CREATE INDEX IF NOT EXISTS idx_daily_health_metric_snapshots_daily_id
  ON public.daily_health_metric_snapshots (daily_metric_id);

CREATE INDEX IF NOT EXISTS idx_daily_health_metric_snapshots_snapshot_id
  ON public.daily_health_metric_snapshots (snapshot_id);

-- ----------------------------------------------------------------------------
-- 4. Atomare, vollstaendig idempotente Merge-/Upsert-Funktion
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_daily_health_metrics(
  p_user_id uuid,
  p_metric_date date,
  p_timezone text DEFAULT 'Europe/Vienna',
  p_snapshot_id uuid DEFAULT NULL,
  p_recorded_at timestamptz DEFAULT now(),
  p_data_source text DEFAULT 'zepp_os',

  -- Herzfrequenz
  p_resting_hr_bpm smallint DEFAULT NULL,
  p_hr_avg_bpm smallint DEFAULT NULL,
  p_hr_min_bpm smallint DEFAULT NULL,
  p_hr_max_bpm smallint DEFAULT NULL,
  p_hr_sample_count integer DEFAULT 0,

  -- Schlaf
  p_sleep_total_minutes smallint DEFAULT NULL,
  p_sleep_score smallint DEFAULT NULL,
  p_sleep_deep_minutes smallint DEFAULT NULL,
  p_sleep_rem_minutes smallint DEFAULT NULL,
  p_sleep_light_minutes smallint DEFAULT NULL,
  p_sleep_wake_minutes smallint DEFAULT NULL,
  p_sleep_start_minute smallint DEFAULT NULL,
  p_sleep_end_minute smallint DEFAULT NULL,
  p_nap_total_minutes smallint DEFAULT NULL,

  -- Stress
  p_stress_avg smallint DEFAULT NULL,
  p_stress_max smallint DEFAULT NULL,
  p_stress_latest smallint DEFAULT NULL,
  p_stress_sample_count smallint DEFAULT 0,

  -- SpO2
  p_spo2_avg_pct numeric(4,1) DEFAULT NULL,
  p_spo2_min_pct smallint DEFAULT NULL,
  p_spo2_latest_pct smallint DEFAULT NULL,
  p_spo2_sample_count smallint DEFAULT 0,

  -- Aktivitaet
  p_steps integer DEFAULT NULL,
  p_steps_target integer DEFAULT NULL,
  p_calories_kcal integer DEFAULT NULL,
  p_calories_target_kcal integer DEFAULT NULL,

  -- Trainingsstatus
  p_vo2_max integer DEFAULT NULL,
  p_training_load integer DEFAULT NULL,
  p_full_recovery_time_raw text DEFAULT NULL
)
RETURNS public.daily_health_metrics
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_result public.daily_health_metrics;
  v_source text := NULLIF(btrim(COALESCE(p_data_source, '')), '');
  v_sources text[] := CASE
    WHEN v_source IS NOT NULL THEN ARRAY[v_source]
    ELSE ARRAY[]::text[]
  END;
  v_tz text := COALESCE(NULLIF(btrim(p_timezone), ''), 'Europe/Vienna');
  v_recovery_raw text := NULLIF(btrim(COALESCE(p_full_recovery_time_raw, '')), '');
  v_recorded_at timestamptz := COALESCE(p_recorded_at, now());
  v_exact_snapshot_count integer;
BEGIN
  INSERT INTO public.daily_health_metrics AS d (
    user_id,
    metric_date,
    timezone,
    resting_hr_bpm,
    hr_avg_bpm,
    hr_min_bpm,
    hr_max_bpm,
    hr_sample_count,
    sleep_total_minutes,
    sleep_score,
    sleep_deep_minutes,
    sleep_rem_minutes,
    sleep_light_minutes,
    sleep_wake_minutes,
    sleep_start_minute,
    sleep_end_minute,
    nap_total_minutes,
    stress_avg,
    stress_max,
    stress_latest,
    stress_sample_count,
    spo2_avg_pct,
    spo2_min_pct,
    spo2_latest_pct,
    spo2_sample_count,
    steps,
    steps_target,
    calories_kcal,
    calories_target_kcal,
    vo2_max,
    training_load,
    full_recovery_time_raw,
    data_sources,
    first_snapshot_id,
    last_snapshot_id,
    first_recorded_at,
    last_recorded_at,
    snapshot_count
  )
  VALUES (
    p_user_id,
    p_metric_date,
    v_tz,
    p_resting_hr_bpm,
    p_hr_avg_bpm,
    p_hr_min_bpm,
    p_hr_max_bpm,
    GREATEST(COALESCE(p_hr_sample_count, 0), 0),
    p_sleep_total_minutes,
    p_sleep_score,
    p_sleep_deep_minutes,
    p_sleep_rem_minutes,
    p_sleep_light_minutes,
    p_sleep_wake_minutes,
    p_sleep_start_minute,
    p_sleep_end_minute,
    p_nap_total_minutes,
    p_stress_avg,
    p_stress_max,
    p_stress_latest,
    GREATEST(COALESCE(p_stress_sample_count, 0), 0),
    p_spo2_avg_pct,
    p_spo2_min_pct,
    p_spo2_latest_pct,
    GREATEST(COALESCE(p_spo2_sample_count, 0), 0),
    p_steps,
    p_steps_target,
    p_calories_kcal,
    p_calories_target_kcal,
    p_vo2_max,
    p_training_load,
    v_recovery_raw,
    v_sources,
    p_snapshot_id,
    p_snapshot_id,
    v_recorded_at,
    v_recorded_at,
    CASE WHEN p_snapshot_id IS NOT NULL THEN 1 ELSE 0 END
  )
  ON CONFLICT (user_id, metric_date) DO UPDATE
  SET
    timezone = COALESCE(NULLIF(btrim(EXCLUDED.timezone), ''), d.timezone),

    -- Ruhepuls: neuerer nicht-NULL Wert oder NULL-Luecke fuellen
    resting_hr_bpm = CASE
      WHEN EXCLUDED.resting_hr_bpm IS NOT NULL
        AND (d.resting_hr_bpm IS NULL OR EXCLUDED.last_recorded_at >= d.last_recorded_at)
        THEN EXCLUDED.resting_hr_bpm
      ELSE d.resting_hr_bpm
    END,

    -- Herzfrequenz-Tagesstatistik: vollstaendigere Messreihe gewinnt; Min/Max kumulativ
    hr_avg_bpm = CASE
      WHEN EXCLUDED.hr_avg_bpm IS NOT NULL
        AND (d.hr_avg_bpm IS NULL OR EXCLUDED.hr_sample_count >= d.hr_sample_count)
        THEN EXCLUDED.hr_avg_bpm
      ELSE d.hr_avg_bpm
    END,
    hr_min_bpm = LEAST(d.hr_min_bpm, EXCLUDED.hr_min_bpm),
    hr_max_bpm = GREATEST(d.hr_max_bpm, EXCLUDED.hr_max_bpm),
    hr_sample_count = GREATEST(d.hr_sample_count, EXCLUDED.hr_sample_count),

    -- Schlaf: bestehende Schlafdaten werden niemals durch leere/kuerzere Uploads ueberschrieben
    sleep_total_minutes = CASE
      WHEN EXCLUDED.sleep_total_minutes IS NOT NULL
        AND EXCLUDED.sleep_total_minutes > 0
        AND (d.sleep_total_minutes IS NULL OR EXCLUDED.sleep_total_minutes >= d.sleep_total_minutes)
        THEN EXCLUDED.sleep_total_minutes
      ELSE d.sleep_total_minutes
    END,
    sleep_score = CASE
      WHEN EXCLUDED.sleep_score IS NOT NULL
        AND (
          d.sleep_score IS NULL
          OR (
            EXCLUDED.sleep_total_minutes IS NOT NULL
            AND (d.sleep_total_minutes IS NULL OR EXCLUDED.sleep_total_minutes >= d.sleep_total_minutes)
          )
        )
        THEN EXCLUDED.sleep_score
      ELSE d.sleep_score
    END,
    sleep_deep_minutes = CASE
      WHEN EXCLUDED.sleep_deep_minutes IS NOT NULL
        AND (
          d.sleep_deep_minutes IS NULL
          OR (
            EXCLUDED.sleep_total_minutes IS NOT NULL
            AND (d.sleep_total_minutes IS NULL OR EXCLUDED.sleep_total_minutes >= d.sleep_total_minutes)
          )
        )
        THEN EXCLUDED.sleep_deep_minutes
      ELSE d.sleep_deep_minutes
    END,
    sleep_rem_minutes = CASE
      WHEN EXCLUDED.sleep_rem_minutes IS NOT NULL
        AND (
          d.sleep_rem_minutes IS NULL
          OR (
            EXCLUDED.sleep_total_minutes IS NOT NULL
            AND (d.sleep_total_minutes IS NULL OR EXCLUDED.sleep_total_minutes >= d.sleep_total_minutes)
          )
        )
        THEN EXCLUDED.sleep_rem_minutes
      ELSE d.sleep_rem_minutes
    END,
    sleep_light_minutes = CASE
      WHEN EXCLUDED.sleep_light_minutes IS NOT NULL
        AND (
          d.sleep_light_minutes IS NULL
          OR (
            EXCLUDED.sleep_total_minutes IS NOT NULL
            AND (d.sleep_total_minutes IS NULL OR EXCLUDED.sleep_total_minutes >= d.sleep_total_minutes)
          )
        )
        THEN EXCLUDED.sleep_light_minutes
      ELSE d.sleep_light_minutes
    END,
    sleep_wake_minutes = CASE
      WHEN EXCLUDED.sleep_wake_minutes IS NOT NULL
        AND (
          d.sleep_wake_minutes IS NULL
          OR (
            EXCLUDED.sleep_total_minutes IS NOT NULL
            AND (d.sleep_total_minutes IS NULL OR EXCLUDED.sleep_total_minutes >= d.sleep_total_minutes)
          )
        )
        THEN EXCLUDED.sleep_wake_minutes
      ELSE d.sleep_wake_minutes
    END,
    sleep_start_minute = CASE
      WHEN EXCLUDED.sleep_start_minute IS NOT NULL
        AND (
          d.sleep_start_minute IS NULL
          OR (
            EXCLUDED.sleep_total_minutes IS NOT NULL
            AND (d.sleep_total_minutes IS NULL OR EXCLUDED.sleep_total_minutes >= d.sleep_total_minutes)
          )
        )
        THEN EXCLUDED.sleep_start_minute
      ELSE d.sleep_start_minute
    END,
    sleep_end_minute = CASE
      WHEN EXCLUDED.sleep_end_minute IS NOT NULL
        AND (
          d.sleep_end_minute IS NULL
          OR (
            EXCLUDED.sleep_total_minutes IS NOT NULL
            AND (d.sleep_total_minutes IS NULL OR EXCLUDED.sleep_total_minutes >= d.sleep_total_minutes)
          )
        )
        THEN EXCLUDED.sleep_end_minute
      ELSE d.sleep_end_minute
    END,
    nap_total_minutes = GREATEST(d.nap_total_minutes, EXCLUDED.nap_total_minutes),

    -- Stress: vollstaendigere Messreihe fuer Durchschnitt; Max kumulativ; Latest nach Zeitstempel
    stress_avg = CASE
      WHEN EXCLUDED.stress_avg IS NOT NULL
        AND (d.stress_avg IS NULL OR EXCLUDED.stress_sample_count >= d.stress_sample_count)
        THEN EXCLUDED.stress_avg
      ELSE d.stress_avg
    END,
    stress_max = GREATEST(d.stress_max, EXCLUDED.stress_max),
    stress_latest = CASE
      WHEN EXCLUDED.stress_latest IS NOT NULL
        AND (d.stress_latest IS NULL OR EXCLUDED.last_recorded_at >= d.last_recorded_at)
        THEN EXCLUDED.stress_latest
      ELSE d.stress_latest
    END,
    stress_sample_count = GREATEST(d.stress_sample_count, EXCLUDED.stress_sample_count),

    -- SpO2: vollstaendigere Messreihe fuer Durchschnitt; Min kumulativ; Latest nach Zeitstempel
    spo2_avg_pct = CASE
      WHEN EXCLUDED.spo2_avg_pct IS NOT NULL
        AND (d.spo2_avg_pct IS NULL OR EXCLUDED.spo2_sample_count >= d.spo2_sample_count)
        THEN EXCLUDED.spo2_avg_pct
      ELSE d.spo2_avg_pct
    END,
    spo2_min_pct = LEAST(d.spo2_min_pct, EXCLUDED.spo2_min_pct),
    spo2_latest_pct = CASE
      WHEN EXCLUDED.spo2_latest_pct IS NOT NULL
        AND (d.spo2_latest_pct IS NULL OR EXCLUDED.last_recorded_at >= d.last_recorded_at)
        THEN EXCLUDED.spo2_latest_pct
      ELSE d.spo2_latest_pct
    END,
    spo2_sample_count = GREATEST(d.spo2_sample_count, EXCLUDED.spo2_sample_count),

    -- Aktivitaet: Tageskumulativ -> GREATEST verhindert Zuruecksetzen
    steps = GREATEST(d.steps, EXCLUDED.steps),
    steps_target = COALESCE(EXCLUDED.steps_target, d.steps_target),
    calories_kcal = GREATEST(d.calories_kcal, EXCLUDED.calories_kcal),
    calories_target_kcal = COALESCE(EXCLUDED.calories_target_kcal, d.calories_target_kcal),

    -- Trainingsstatus: neuerer nicht-NULL Wert oder NULL-Luecke fuellen
    vo2_max = CASE
      WHEN EXCLUDED.vo2_max IS NOT NULL
        AND (d.vo2_max IS NULL OR EXCLUDED.last_recorded_at >= d.last_recorded_at)
        THEN EXCLUDED.vo2_max
      ELSE d.vo2_max
    END,
    training_load = CASE
      WHEN EXCLUDED.training_load IS NOT NULL
        AND (d.training_load IS NULL OR EXCLUDED.last_recorded_at >= d.last_recorded_at)
        THEN EXCLUDED.training_load
      ELSE d.training_load
    END,
    full_recovery_time_raw = CASE
      WHEN EXCLUDED.full_recovery_time_raw IS NOT NULL
        AND (d.full_recovery_time_raw IS NULL OR EXCLUDED.last_recorded_at >= d.last_recorded_at)
        THEN EXCLUDED.full_recovery_time_raw
      ELSE d.full_recovery_time_raw
    END,

    -- Datenquellen eindeutig zusammenfuehren
    data_sources = (
      SELECT ARRAY(
        SELECT DISTINCT src
        FROM unnest(d.data_sources || EXCLUDED.data_sources) AS src
        WHERE src IS NOT NULL AND length(btrim(src)) > 0
        ORDER BY src
      )
    ),

    -- Snapshot-Referenzen & Zeitstempel
    first_snapshot_id = CASE
      WHEN EXCLUDED.first_recorded_at < d.first_recorded_at
        THEN COALESCE(EXCLUDED.first_snapshot_id, d.first_snapshot_id)
      ELSE COALESCE(d.first_snapshot_id, EXCLUDED.first_snapshot_id)
    END,
    last_snapshot_id = CASE
      WHEN EXCLUDED.last_recorded_at >= d.last_recorded_at
        THEN COALESCE(EXCLUDED.last_snapshot_id, d.last_snapshot_id)
      ELSE COALESCE(d.last_snapshot_id, EXCLUDED.last_snapshot_id)
    END,
    first_recorded_at = LEAST(d.first_recorded_at, EXCLUDED.first_recorded_at),
    last_recorded_at = GREATEST(d.last_recorded_at, EXCLUDED.last_recorded_at),
    updated_at = now()
  RETURNING * INTO v_result;

  -- Idempotente Registrierung des Snapshots & exakte Neuberechnung von snapshot_count
  IF p_snapshot_id IS NOT NULL THEN
    INSERT INTO public.daily_health_metric_snapshots (
      daily_metric_id,
      user_id,
      metric_date,
      snapshot_id,
      recorded_at
    )
    VALUES (
      v_result.id,
      p_user_id,
      p_metric_date,
      p_snapshot_id,
      v_recorded_at
    )
    ON CONFLICT (user_id, metric_date, snapshot_id) DO NOTHING;

    SELECT COUNT(*)::integer
    INTO v_exact_snapshot_count
    FROM public.daily_health_metric_snapshots
    WHERE user_id = p_user_id
      AND metric_date = p_metric_date;

    IF v_result.snapshot_count IS DISTINCT FROM v_exact_snapshot_count THEN
      UPDATE public.daily_health_metrics
      SET snapshot_count = v_exact_snapshot_count
      WHERE id = v_result.id
      RETURNING * INTO v_result;
    END IF;
  END IF;

  RETURN v_result;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Row Level Security (RLS) & Berechtigungen (Defense-in-Depth)
-- ----------------------------------------------------------------------------
ALTER TABLE public.daily_health_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_health_metric_snapshots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.daily_health_metrics FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.daily_health_metric_snapshots FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role, authenticated;

-- Serverseitige Schreib-/Leserechte ausschliesslich fuer service_role
GRANT SELECT, INSERT, UPDATE ON TABLE public.daily_health_metrics TO service_role;
GRANT SELECT, INSERT ON TABLE public.daily_health_metric_snapshots TO service_role;

-- Ausschliesslich Leserechte fuer authenticated (durch RLS auf eigene user_id begrenzt)
GRANT SELECT ON TABLE public.daily_health_metrics TO authenticated;
GRANT SELECT ON TABLE public.daily_health_metric_snapshots TO authenticated;

REVOKE ALL ON FUNCTION public.upsert_daily_health_metrics(
  uuid, date, text, uuid, timestamptz, text,
  smallint, smallint, smallint, smallint, integer,
  smallint, smallint, smallint, smallint, smallint, smallint, smallint, smallint, smallint,
  smallint, smallint, smallint, smallint,
  numeric, smallint, smallint, smallint,
  integer, integer, integer, integer,
  integer, integer, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.upsert_daily_health_metrics(
  uuid, date, text, uuid, timestamptz, text,
  smallint, smallint, smallint, smallint, integer,
  smallint, smallint, smallint, smallint, smallint, smallint, smallint, smallint, smallint,
  smallint, smallint, smallint, smallint,
  numeric, smallint, smallint, smallint,
  integer, integer, integer, integer,
  integer, integer, text
) TO service_role;

DROP POLICY IF EXISTS "Users can read own daily health metrics" ON public.daily_health_metrics;
CREATE POLICY "Users can read own daily health metrics"
  ON public.daily_health_metrics
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can read own daily metric snapshots" ON public.daily_health_metric_snapshots;
CREATE POLICY "Users can read own daily metric snapshots"
  ON public.daily_health_metric_snapshots
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 6. Auswertungs-Views (Woche, Monat, Jahr) mit security_invoker = true
-- Hinweis: full_recovery_time_raw wird bewusst nicht gemittelt/summiert.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_weekly_health_metrics
WITH (security_invoker = true) AS
SELECT
  user_id,
  date_trunc('week', metric_date::timestamp)::date AS week_start,
  COUNT(*)::integer AS tracked_days,
  ROUND(AVG(resting_hr_bpm), 1) AS avg_resting_hr_bpm,
  ROUND(AVG(hr_avg_bpm), 1) AS avg_hr_bpm,
  MIN(hr_min_bpm) AS min_hr_bpm,
  MAX(hr_max_bpm) AS max_hr_bpm,
  ROUND(AVG(sleep_total_minutes), 1) AS avg_sleep_total_minutes,
  ROUND(AVG(sleep_score), 1) AS avg_sleep_score,
  ROUND(AVG(sleep_deep_minutes), 1) AS avg_sleep_deep_minutes,
  ROUND(AVG(sleep_rem_minutes), 1) AS avg_sleep_rem_minutes,
  ROUND(AVG(sleep_light_minutes), 1) AS avg_sleep_light_minutes,
  ROUND(AVG(sleep_wake_minutes), 1) AS avg_sleep_wake_minutes,
  ROUND(AVG(stress_avg), 1) AS avg_stress,
  MAX(stress_max) AS max_stress,
  ROUND(AVG(spo2_avg_pct), 1) AS avg_spo2_pct,
  MIN(spo2_min_pct) AS min_spo2_pct,
  SUM(steps) AS total_steps,
  ROUND(AVG(steps), 0) AS avg_steps,
  SUM(calories_kcal) AS total_calories_kcal,
  ROUND(AVG(calories_kcal), 0) AS avg_calories_kcal,
  ROUND(AVG(vo2_max), 1) AS avg_vo2_max,
  MAX(vo2_max) AS max_vo2_max,
  ROUND(AVG(training_load), 1) AS avg_training_load,
  MAX(training_load) AS max_training_load,
  ROUND(AVG(hrv_rmssd_ms), 1) AS avg_hrv_rmssd_ms,
  SUM(strava_workout_count) AS total_strava_workouts,
  SUM(strava_duration_sec) AS total_strava_duration_sec,
  SUM(strava_distance_m) AS total_strava_distance_m
FROM public.daily_health_metrics
GROUP BY user_id, date_trunc('week', metric_date::timestamp)::date;

CREATE OR REPLACE VIEW public.v_monthly_health_metrics
WITH (security_invoker = true) AS
SELECT
  user_id,
  date_trunc('month', metric_date::timestamp)::date AS month_start,
  COUNT(*)::integer AS tracked_days,
  ROUND(AVG(resting_hr_bpm), 1) AS avg_resting_hr_bpm,
  ROUND(AVG(hr_avg_bpm), 1) AS avg_hr_bpm,
  MIN(hr_min_bpm) AS min_hr_bpm,
  MAX(hr_max_bpm) AS max_hr_bpm,
  ROUND(AVG(sleep_total_minutes), 1) AS avg_sleep_total_minutes,
  ROUND(AVG(sleep_score), 1) AS avg_sleep_score,
  ROUND(AVG(sleep_deep_minutes), 1) AS avg_sleep_deep_minutes,
  ROUND(AVG(sleep_rem_minutes), 1) AS avg_sleep_rem_minutes,
  ROUND(AVG(sleep_light_minutes), 1) AS avg_sleep_light_minutes,
  ROUND(AVG(sleep_wake_minutes), 1) AS avg_sleep_wake_minutes,
  ROUND(AVG(stress_avg), 1) AS avg_stress,
  MAX(stress_max) AS max_stress,
  ROUND(AVG(spo2_avg_pct), 1) AS avg_spo2_pct,
  MIN(spo2_min_pct) AS min_spo2_pct,
  SUM(steps) AS total_steps,
  ROUND(AVG(steps), 0) AS avg_steps,
  SUM(calories_kcal) AS total_calories_kcal,
  ROUND(AVG(calories_kcal), 0) AS avg_calories_kcal,
  ROUND(AVG(vo2_max), 1) AS avg_vo2_max,
  MAX(vo2_max) AS max_vo2_max,
  ROUND(AVG(training_load), 1) AS avg_training_load,
  MAX(training_load) AS max_training_load,
  ROUND(AVG(hrv_rmssd_ms), 1) AS avg_hrv_rmssd_ms,
  SUM(strava_workout_count) AS total_strava_workouts,
  SUM(strava_duration_sec) AS total_strava_duration_sec,
  SUM(strava_distance_m) AS total_strava_distance_m
FROM public.daily_health_metrics
GROUP BY user_id, date_trunc('month', metric_date::timestamp)::date;

CREATE OR REPLACE VIEW public.v_yearly_health_metrics
WITH (security_invoker = true) AS
SELECT
  user_id,
  date_trunc('year', metric_date::timestamp)::date AS year_start,
  COUNT(*)::integer AS tracked_days,
  ROUND(AVG(resting_hr_bpm), 1) AS avg_resting_hr_bpm,
  ROUND(AVG(hr_avg_bpm), 1) AS avg_hr_bpm,
  MIN(hr_min_bpm) AS min_hr_bpm,
  MAX(hr_max_bpm) AS max_hr_bpm,
  ROUND(AVG(sleep_total_minutes), 1) AS avg_sleep_total_minutes,
  ROUND(AVG(sleep_score), 1) AS avg_sleep_score,
  ROUND(AVG(sleep_deep_minutes), 1) AS avg_sleep_deep_minutes,
  ROUND(AVG(sleep_rem_minutes), 1) AS avg_sleep_rem_minutes,
  ROUND(AVG(stress_avg), 1) AS avg_stress,
  ROUND(AVG(spo2_avg_pct), 1) AS avg_spo2_pct,
  SUM(steps) AS total_steps,
  ROUND(AVG(steps), 0) AS avg_steps,
  SUM(calories_kcal) AS total_calories_kcal,
  ROUND(AVG(vo2_max), 1) AS avg_vo2_max,
  MAX(vo2_max) AS max_vo2_max,
  ROUND(AVG(training_load), 1) AS avg_training_load,
  MAX(training_load) AS max_training_load,
  ROUND(AVG(hrv_rmssd_ms), 1) AS avg_hrv_rmssd_ms,
  SUM(strava_workout_count) AS total_strava_workouts,
  SUM(strava_duration_sec) AS total_strava_duration_sec,
  SUM(strava_distance_m) AS total_strava_distance_m
FROM public.daily_health_metrics
GROUP BY user_id, date_trunc('year', metric_date::timestamp)::date;

REVOKE ALL ON public.v_weekly_health_metrics FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.v_monthly_health_metrics FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.v_yearly_health_metrics FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.v_weekly_health_metrics TO authenticated, service_role;
GRANT SELECT ON public.v_monthly_health_metrics TO authenticated, service_role;
GRANT SELECT ON public.v_yearly_health_metrics TO authenticated, service_role;

COMMIT;
