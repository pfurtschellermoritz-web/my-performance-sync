-- ============================================================================
-- Phase 3 Backfill-Skript: Bestehende Rohdaten aus public.health_snapshots
-- chronologisch in public.daily_health_metrics ueberfuehren.
--
-- Voraussetzungen:
-- 1. Migration 20261126221000_create_daily_health_metrics.sql wurde bereits ausgefuehrt.
-- 2. WICHTIG VOR DER AUSFUEHRUNG: Ersetze den UUID-Platzhalter
--    '00000000-0000-0000-0000-000000000000' (in DECLARE und im abschliessenden SELECT)
--    durch deine eigene Benutzer-UUID aus auth.users.
--
-- Hinweise:
-- - public.health_snapshots wird ausschliesslich lesend abgefragt (keine Aenderung/Loeschung).
-- - Vollstaendig idempotent ueber public.daily_health_metric_snapshots:
--   Wiederholtes Ausfuehren erzeugt weder doppelte Tageszeilen noch falsche snapshot_count-Werte.
-- - full_recovery_time_raw wird als unveraenderter Rohwert gespeichert.
-- ============================================================================

DO $$
DECLARE
  -- PLATZHALTER: Vor der Ausfuehrung durch deine eigene UUID aus auth.users ersetzen!
  v_user_id uuid := '00000000-0000-0000-0000-000000000000';
  v_default_tz text := 'Europe/Vienna';
  v_user_exists boolean;
  rec record;

  v_metrics jsonb;
  v_hr jsonb;
  v_sleep jsonb;
  v_stress jsonb;
  v_spo2 jsonb;
  v_steps jsonb;
  v_calories jsonb;
  v_workout jsonb;

  v_local_date_str text;
  v_metric_date date;
  v_num numeric;

  -- Herzfrequenz
  v_resting_hr smallint;
  v_hr_avg smallint;
  v_hr_min smallint;
  v_hr_max smallint;
  v_hr_count integer;
  v_hr_samples_avg smallint;
  v_hr_samples_min smallint;
  v_hr_samples_max smallint;
  v_hr_samples_count integer;

  -- Schlaf
  v_has_sleep boolean;
  v_has_stages boolean;
  v_sleep_total smallint;
  v_sleep_score smallint;
  v_sleep_deep smallint;
  v_sleep_rem smallint;
  v_sleep_light smallint;
  v_sleep_wake smallint;
  v_sleep_start smallint;
  v_sleep_end smallint;
  v_nap_total smallint;

  -- Stress
  v_stress_avg smallint;
  v_stress_max smallint;
  v_stress_latest smallint;
  v_stress_count smallint;

  -- SpO2
  v_spo2_avg numeric(4,1);
  v_spo2_min smallint;
  v_spo2_latest smallint;
  v_spo2_count smallint;

  -- Aktivitaet
  v_steps_val integer;
  v_steps_target integer;
  v_cal_val integer;
  v_cal_target integer;

  -- Trainingsstatus
  v_vo2_max integer;
  v_training_load integer;
  v_recovery_raw text;

  v_processed integer := 0;
BEGIN
  SELECT EXISTS (SELECT 1 FROM auth.users WHERE id = v_user_id)
  INTO v_user_exists;

  IF NOT v_user_exists THEN
    RAISE EXCEPTION 'Benutzer % existiert nicht in auth.users. Backfill abgebrochen.', v_user_id;
  END IF;

  FOR rec IN
    SELECT id, recorded_at, payload
    FROM public.health_snapshots
    WHERE payload IS NOT NULL
      AND jsonb_typeof(payload) = 'object'
    ORDER BY recorded_at ASC, created_at ASC
  LOOP
    v_metrics := COALESCE(rec.payload -> 'metrics', '{}'::jsonb);

    -- 1. Lokales Datum (capturedAt.localDate mit Schutz gegen ungueltige Kalenderdaten)
    v_metric_date := NULL;
    v_local_date_str := NULLIF(btrim(rec.payload -> 'capturedAt' ->> 'localDate'), '');
    IF v_local_date_str ~ '^\d{4}-\d{2}-\d{2}$' THEN
      BEGIN
        v_metric_date := v_local_date_str::date;
        IF EXTRACT(YEAR FROM v_metric_date) < 2020 OR EXTRACT(YEAR FROM v_metric_date) > 2100 THEN
          v_metric_date := NULL;
        END IF;
      EXCEPTION WHEN others THEN
        v_metric_date := NULL;
      END;
    END IF;

    IF v_metric_date IS NULL THEN
      v_metric_date := (rec.recorded_at AT TIME ZONE v_default_tz)::date;
    END IF;

    -- 2. Herzfrequenz (inkl. Fallback auf todaySamples wie in normalize.ts)
    v_resting_hr := NULL;
    v_hr_avg := NULL;
    v_hr_min := NULL;
    v_hr_max := NULL;
    v_hr_count := 0;
    v_hr_samples_avg := NULL;
    v_hr_samples_min := NULL;
    v_hr_samples_max := NULL;
    v_hr_samples_count := 0;

    v_hr := v_metrics -> 'heartRate';
    IF jsonb_typeof(v_hr) = 'object' AND (v_hr -> 'available') = 'true'::jsonb THEN
      IF (v_hr ->> 'restingBpm') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_hr ->> 'restingBpm')::numeric);
        IF v_num BETWEEN 20 AND 220 THEN v_resting_hr := v_num::smallint; END IF;
      END IF;

      IF jsonb_typeof(v_hr -> 'todaySamples') = 'array' THEN
        SELECT
          CASE WHEN ROUND(AVG(val)) BETWEEN 20 AND 240 THEN ROUND(AVG(val))::smallint END,
          CASE WHEN MIN(val) BETWEEN 20 AND 240 THEN MIN(val)::smallint END,
          CASE WHEN MAX(val) BETWEEN 20 AND 250 THEN MAX(val)::smallint END,
          COUNT(*)::integer
        INTO v_hr_samples_avg, v_hr_samples_min, v_hr_samples_max, v_hr_samples_count
        FROM (
          SELECT ROUND((elem ->> 'bpm')::numeric) AS val
          FROM jsonb_array_elements(v_hr -> 'todaySamples') AS elem
          WHERE jsonb_typeof(elem) = 'object'
            AND (elem ->> 'bpm') ~ '^\d+(\.\d+)?$'
            AND ROUND((elem ->> 'bpm')::numeric) BETWEEN 20 AND 250
        ) hs;
      END IF;

      IF (v_hr -> 'todayStats' ->> 'avgBpm') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_hr -> 'todayStats' ->> 'avgBpm')::numeric);
        IF v_num BETWEEN 20 AND 240 THEN v_hr_avg := v_num::smallint; END IF;
      END IF;
      v_hr_avg := COALESCE(v_hr_avg, v_hr_samples_avg);

      IF (v_hr -> 'todayStats' ->> 'minBpm') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_hr -> 'todayStats' ->> 'minBpm')::numeric);
        IF v_num BETWEEN 20 AND 240 THEN v_hr_min := v_num::smallint; END IF;
      END IF;
      v_hr_min := COALESCE(v_hr_min, v_hr_samples_min);

      v_hr_max := GREATEST(
        CASE WHEN (v_hr -> 'todayStats' ->> 'maxBpm') ~ '^\d+(\.\d+)?$'
          AND ROUND((v_hr -> 'todayStats' ->> 'maxBpm')::numeric) BETWEEN 20 AND 250
          THEN ROUND((v_hr -> 'todayStats' ->> 'maxBpm')::numeric)::smallint END,
        CASE WHEN (v_hr -> 'dailySummaryMax' ->> 'bpm') ~ '^\d+(\.\d+)?$'
          AND ROUND((v_hr -> 'dailySummaryMax' ->> 'bpm')::numeric) BETWEEN 20 AND 250
          THEN ROUND((v_hr -> 'dailySummaryMax' ->> 'bpm')::numeric)::smallint END,
        v_hr_samples_max
      );

      IF (v_hr -> 'todayStats' ->> 'sampleCount') ~ '^\d+$' THEN
        v_num := (v_hr -> 'todayStats' ->> 'sampleCount')::numeric;
        IF v_num BETWEEN 0 AND 1440 THEN v_hr_count := v_num::integer; END IF;
      END IF;
      v_hr_count := GREATEST(COALESCE(v_hr_count, 0), COALESCE(v_hr_samples_count, 0));
    END IF;

    -- 3. Schlaf (Phasensummen nur uebernehmen, wenn tatsaechlich Phasen vorliegen)
    v_has_sleep := false;
    v_has_stages := false;
    v_sleep_total := NULL;
    v_sleep_score := NULL;
    v_sleep_deep := NULL;
    v_sleep_rem := NULL;
    v_sleep_light := NULL;
    v_sleep_wake := NULL;
    v_sleep_start := NULL;
    v_sleep_end := NULL;
    v_nap_total := NULL;

    v_sleep := v_metrics -> 'sleep';
    IF jsonb_typeof(v_sleep) = 'object' AND (v_sleep -> 'available') = 'true'::jsonb THEN
      IF (v_sleep ->> 'totalTimeMinutes') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_sleep ->> 'totalTimeMinutes')::numeric);
        IF v_num BETWEEN 1 AND 1440 THEN v_sleep_total := v_num::smallint; END IF;
      END IF;

      v_has_sleep := ((v_sleep -> 'hasData') = 'true'::jsonb)
        OR v_sleep_total IS NOT NULL
        OR (jsonb_typeof(v_sleep -> 'stages') = 'array' AND jsonb_array_length(v_sleep -> 'stages') > 0);

      v_has_stages := v_has_sleep AND (
        (jsonb_typeof(v_sleep -> 'stages') = 'array' AND jsonb_array_length(v_sleep -> 'stages') > 0)
        OR (
          jsonb_typeof(v_sleep -> 'stageTotalsMinutes') = 'object'
          AND (
            ((v_sleep -> 'stageTotalsMinutes' ->> 'deepMinutes') ~ '^\d+(\.\d+)?$' AND (v_sleep -> 'stageTotalsMinutes' ->> 'deepMinutes')::numeric > 0)
            OR ((v_sleep -> 'stageTotalsMinutes' ->> 'remMinutes') ~ '^\d+(\.\d+)?$' AND (v_sleep -> 'stageTotalsMinutes' ->> 'remMinutes')::numeric > 0)
            OR ((v_sleep -> 'stageTotalsMinutes' ->> 'lightMinutes') ~ '^\d+(\.\d+)?$' AND (v_sleep -> 'stageTotalsMinutes' ->> 'lightMinutes')::numeric > 0)
            OR ((v_sleep -> 'stageTotalsMinutes' ->> 'wakeMinutes') ~ '^\d+(\.\d+)?$' AND (v_sleep -> 'stageTotalsMinutes' ->> 'wakeMinutes')::numeric > 0)
          )
        )
      );

      IF v_has_sleep THEN
        IF (v_sleep ->> 'score') ~ '^\d+(\.\d+)?$' THEN
          v_num := ROUND((v_sleep ->> 'score')::numeric);
          IF v_num BETWEEN 0 AND 100 THEN v_sleep_score := v_num::smallint; END IF;
        END IF;

        IF v_has_stages AND (v_sleep -> 'stageTotalsMinutes' ->> 'deepMinutes') ~ '^\d+(\.\d+)?$' THEN
          v_num := ROUND((v_sleep -> 'stageTotalsMinutes' ->> 'deepMinutes')::numeric);
          IF v_num BETWEEN 0 AND 1440 THEN v_sleep_deep := v_num::smallint; END IF;
        ELSIF (v_sleep ->> 'deepTimeMinutes') ~ '^\d+(\.\d+)?$' THEN
          v_num := ROUND((v_sleep ->> 'deepTimeMinutes')::numeric);
          IF v_num BETWEEN 0 AND 1440 THEN v_sleep_deep := v_num::smallint; END IF;
        END IF;

        IF v_has_stages THEN
          IF (v_sleep -> 'stageTotalsMinutes' ->> 'remMinutes') ~ '^\d+(\.\d+)?$' THEN
            v_num := ROUND((v_sleep -> 'stageTotalsMinutes' ->> 'remMinutes')::numeric);
            IF v_num BETWEEN 0 AND 1440 THEN v_sleep_rem := v_num::smallint; END IF;
          END IF;

          IF (v_sleep -> 'stageTotalsMinutes' ->> 'lightMinutes') ~ '^\d+(\.\d+)?$' THEN
            v_num := ROUND((v_sleep -> 'stageTotalsMinutes' ->> 'lightMinutes')::numeric);
            IF v_num BETWEEN 0 AND 1440 THEN v_sleep_light := v_num::smallint; END IF;
          END IF;

          IF (v_sleep -> 'stageTotalsMinutes' ->> 'wakeMinutes') ~ '^\d+(\.\d+)?$' THEN
            v_num := ROUND((v_sleep -> 'stageTotalsMinutes' ->> 'wakeMinutes')::numeric);
            IF v_num BETWEEN 0 AND 1440 THEN v_sleep_wake := v_num::smallint; END IF;
          END IF;
        END IF;

        IF (v_sleep ->> 'startMinuteOfDay') ~ '^\d+(\.\d+)?$' THEN
          v_num := ROUND((v_sleep ->> 'startMinuteOfDay')::numeric);
          IF v_num BETWEEN 0 AND 1440 THEN v_sleep_start := v_num::smallint; END IF;
        END IF;

        IF (v_sleep ->> 'endMinuteOfDay') ~ '^\d+(\.\d+)?$' THEN
          v_num := ROUND((v_sleep ->> 'endMinuteOfDay')::numeric);
          IF v_num BETWEEN 0 AND 1440 THEN v_sleep_end := v_num::smallint; END IF;
        END IF;
      END IF;

      IF jsonb_typeof(v_sleep -> 'naps') = 'array' THEN
        SELECT LEAST(SUM(ROUND((elem ->> 'lengthMinutes')::numeric)), 720)::smallint
        INTO v_nap_total
        FROM jsonb_array_elements(v_sleep -> 'naps') AS elem
        WHERE jsonb_typeof(elem) = 'object'
          AND (elem ->> 'lengthMinutes') ~ '^\d+(\.\d+)?$'
          AND ROUND((elem ->> 'lengthMinutes')::numeric) BETWEEN 1 AND 720;
      END IF;
    END IF;

    -- 4. Stress
    v_stress_avg := NULL;
    v_stress_max := NULL;
    v_stress_latest := NULL;
    v_stress_count := 0;

    v_stress := v_metrics -> 'stress';
    IF jsonb_typeof(v_stress) = 'object' AND (v_stress -> 'available') = 'true'::jsonb THEN
      IF (v_stress ->> 'currentValue') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_stress ->> 'currentValue')::numeric);
        IF v_num BETWEEN 1 AND 100 THEN v_stress_latest := v_num::smallint; END IF;
      END IF;

      IF jsonb_typeof(v_stress -> 'todayByHour') = 'array' THEN
        SELECT
          ROUND(AVG(val))::smallint,
          MAX(val)::smallint,
          COUNT(*)::smallint
        INTO v_stress_avg, v_stress_max, v_stress_count
        FROM (
          SELECT ROUND(elem::text::numeric) AS val
          FROM jsonb_array_elements(v_stress -> 'todayByHour') AS elem
          WHERE jsonb_typeof(elem) = 'number'
            AND ROUND(elem::text::numeric) BETWEEN 1 AND 100
        ) s;
      END IF;

      v_stress_count := COALESCE(v_stress_count, 0);
      v_stress_max := GREATEST(v_stress_max, v_stress_latest);
    END IF;

    -- 5. SpO2
    v_spo2_avg := NULL;
    v_spo2_min := NULL;
    v_spo2_latest := NULL;
    v_spo2_count := 0;

    v_spo2 := v_metrics -> 'spo2';
    IF jsonb_typeof(v_spo2) = 'object' AND (v_spo2 -> 'available') = 'true'::jsonb THEN
      IF (v_spo2 ->> 'currentPercent') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_spo2 ->> 'currentPercent')::numeric);
        IF v_num BETWEEN 50 AND 100 THEN v_spo2_latest := v_num::smallint; END IF;
      END IF;

      IF jsonb_typeof(v_spo2 -> 'recentMeasurements') = 'array' THEN
        SELECT
          ROUND(AVG(val), 1),
          MIN(val)::smallint,
          COUNT(*)::smallint
        INTO v_spo2_avg, v_spo2_min, v_spo2_count
        FROM (
          SELECT ROUND((elem ->> 'spo2')::numeric) AS val
          FROM jsonb_array_elements(v_spo2 -> 'recentMeasurements') AS elem
          WHERE jsonb_typeof(elem) = 'object'
            AND (elem ->> 'spo2') ~ '^\d+(\.\d+)?$'
            AND ROUND((elem ->> 'spo2')::numeric) BETWEEN 50 AND 100
        ) sp;
      END IF;

      v_spo2_count := COALESCE(v_spo2_count, 0);

      IF v_spo2_count = 0 AND jsonb_typeof(v_spo2 -> 'last24hHourlyAvg') = 'array' THEN
        SELECT
          ROUND(AVG(val), 1),
          MIN(val)::smallint,
          COUNT(*)::smallint
        INTO v_spo2_avg, v_spo2_min, v_spo2_count
        FROM (
          SELECT ROUND(elem::text::numeric) AS val
          FROM jsonb_array_elements(v_spo2 -> 'last24hHourlyAvg') AS elem
          WHERE jsonb_typeof(elem) = 'number'
            AND ROUND(elem::text::numeric) BETWEEN 50 AND 100
        ) sp2;
      END IF;

      v_spo2_count := COALESCE(v_spo2_count, 0);
      v_spo2_min := LEAST(v_spo2_min, v_spo2_latest);
    END IF;

    -- 6. Schritte & Kalorien
    v_steps_val := NULL;
    v_steps_target := NULL;
    v_steps := v_metrics -> 'steps';
    IF jsonb_typeof(v_steps) = 'object' AND (v_steps -> 'available') = 'true'::jsonb THEN
      IF (v_steps ->> 'current') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_steps ->> 'current')::numeric);
        IF v_num BETWEEN 0 AND 1000000 THEN v_steps_val := v_num::integer; END IF;
      END IF;
      IF (v_steps ->> 'target') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_steps ->> 'target')::numeric);
        IF v_num BETWEEN 0 AND 1000000 THEN v_steps_target := v_num::integer; END IF;
      END IF;
    END IF;

    v_cal_val := NULL;
    v_cal_target := NULL;
    v_calories := v_metrics -> 'calories';
    IF jsonb_typeof(v_calories) = 'object' AND (v_calories -> 'available') = 'true'::jsonb THEN
      IF (v_calories ->> 'currentKcal') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_calories ->> 'currentKcal')::numeric);
        IF v_num BETWEEN 0 AND 100000 THEN v_cal_val := v_num::integer; END IF;
      END IF;
      IF (v_calories ->> 'targetKcal') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_calories ->> 'targetKcal')::numeric);
        IF v_num BETWEEN 0 AND 100000 THEN v_cal_target := v_num::integer; END IF;
      END IF;
    END IF;

    -- 7. Trainingsstatus (vo2Max & trainingLoad als integer; fullRecoveryTime als Rohwert)
    v_vo2_max := NULL;
    v_training_load := NULL;
    v_recovery_raw := NULL;

    v_workout := v_metrics -> 'workoutStatus';
    IF jsonb_typeof(v_workout) = 'object' AND (v_workout -> 'available') = 'true'::jsonb THEN
      IF (v_workout ->> 'vo2Max') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_workout ->> 'vo2Max')::numeric);
        IF v_num BETWEEN 10 AND 100 THEN v_vo2_max := v_num::integer; END IF;
      END IF;

      IF (v_workout ->> 'trainingLoad') ~ '^\d+(\.\d+)?$' THEN
        v_num := ROUND((v_workout ->> 'trainingLoad')::numeric);
        IF v_num BETWEEN 0 AND 100000 THEN v_training_load := v_num::integer; END IF;
      END IF;

      v_recovery_raw := NULLIF(btrim(COALESCE(v_workout ->> 'fullRecoveryTime', '')), '');
      IF v_recovery_raw IS NOT NULL THEN
        v_recovery_raw := left(v_recovery_raw, 64);
      END IF;
    END IF;

    -- 8. Atomarer, idempotenter Upsert ueber zentrale Merge-Funktion
    PERFORM public.upsert_daily_health_metrics(
      p_user_id => v_user_id,
      p_metric_date => v_metric_date,
      p_timezone => v_default_tz,
      p_snapshot_id => rec.id,
      p_recorded_at => rec.recorded_at,
      p_data_source => 'zepp_os',
      p_resting_hr_bpm => v_resting_hr,
      p_hr_avg_bpm => v_hr_avg,
      p_hr_min_bpm => v_hr_min,
      p_hr_max_bpm => v_hr_max,
      p_hr_sample_count => v_hr_count,
      p_sleep_total_minutes => v_sleep_total,
      p_sleep_score => v_sleep_score,
      p_sleep_deep_minutes => v_sleep_deep,
      p_sleep_rem_minutes => v_sleep_rem,
      p_sleep_light_minutes => v_sleep_light,
      p_sleep_wake_minutes => v_sleep_wake,
      p_sleep_start_minute => v_sleep_start,
      p_sleep_end_minute => v_sleep_end,
      p_nap_total_minutes => v_nap_total,
      p_stress_avg => v_stress_avg,
      p_stress_max => v_stress_max,
      p_stress_latest => v_stress_latest,
      p_stress_sample_count => v_stress_count,
      p_spo2_avg_pct => v_spo2_avg,
      p_spo2_min_pct => v_spo2_min,
      p_spo2_latest_pct => v_spo2_latest,
      p_spo2_sample_count => v_spo2_count,
      p_steps => v_steps_val,
      p_steps_target => v_steps_target,
      p_calories_kcal => v_cal_val,
      p_calories_target_kcal => v_cal_target,
      p_vo2_max => v_vo2_max,
      p_training_load => v_training_load,
      p_full_recovery_time_raw => v_recovery_raw
    );

    v_processed := v_processed + 1;
  END LOOP;

  RAISE NOTICE 'Backfill abgeschlossen: % Snapshot(s) aus public.health_snapshots verarbeitet.', v_processed;
END;
$$;

-- Kontrollabfrage nach dem Backfill (inkl. verknuepfter Snapshot-Anzahl):
SELECT
  d.metric_date,
  d.resting_hr_bpm,
  d.hr_avg_bpm,
  d.hr_min_bpm,
  d.hr_max_bpm,
  d.sleep_total_minutes,
  d.sleep_score,
  d.stress_avg,
  d.spo2_avg_pct,
  d.steps,
  d.calories_kcal,
  d.vo2_max,
  d.training_load,
  d.full_recovery_time_raw,
  d.snapshot_count,
  d.last_recorded_at
FROM public.daily_health_metrics AS d
-- PLATZHALTER: Vor der Ausfuehrung durch deine eigene UUID aus auth.users ersetzen!
WHERE d.user_id = '00000000-0000-0000-0000-000000000000'
ORDER BY d.metric_date DESC;
