export interface DailyMetricsRpcParams {
  p_user_id: string
  p_metric_date: string
  p_timezone: string
  p_snapshot_id: string | null
  p_recorded_at: string
  p_data_source: string

  p_resting_hr_bpm: number | null
  p_hr_avg_bpm: number | null
  p_hr_min_bpm: number | null
  p_hr_max_bpm: number | null
  p_hr_sample_count: number

  p_sleep_total_minutes: number | null
  p_sleep_score: number | null
  p_sleep_deep_minutes: number | null
  p_sleep_rem_minutes: number | null
  p_sleep_light_minutes: number | null
  p_sleep_wake_minutes: number | null
  p_sleep_start_minute: number | null
  p_sleep_end_minute: number | null
  p_nap_total_minutes: number | null

  p_stress_avg: number | null
  p_stress_max: number | null
  p_stress_latest: number | null
  p_stress_sample_count: number

  p_spo2_avg_pct: number | null
  p_spo2_min_pct: number | null
  p_spo2_latest_pct: number | null
  p_spo2_sample_count: number

  p_steps: number | null
  p_steps_target: number | null
  p_calories_kcal: number | null
  p_calories_target_kcal: number | null

  p_vo2_max: number | null
  p_training_load: number | null
  p_full_recovery_time_raw: string | null
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.length > 0) {
      const parsed = Number(trimmed)
      if (Number.isFinite(parsed)) {
        return parsed
      }
    }
  }
  return null
}

function toBoundedInt(value: unknown, min: number, max: number): number | null {
  const num = toFiniteNumber(value)
  if (num === null) {
    return null
  }
  const rounded = Math.round(num)
  if (rounded < min || rounded > max) {
    return null
  }
  return rounded
}

function toRawNonEmptyString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed.slice(0, 64) : null
  }
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return String(value)
  }
  return null
}

function isValidIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false
  }
  const [y, m, d] = dateStr.split('-').map((n) => Number(n))
  if (y < 2020 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) {
    return false
  }
  const check = new Date(Date.UTC(y, m - 1, d))
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() === m - 1 &&
    check.getUTCDate() === d
  )
}

function formatDateInTimezone(isoTimestamp: string, timezone: string): string {
  const date = new Date(isoTimestamp)
  const effectiveDate = Number.isNaN(date.getTime()) ? new Date() : date

  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(effectiveDate)

    const year = parts.find((p) => p.type === 'year')?.value
    const month = parts.find((p) => p.type === 'month')?.value
    const day = parts.find((p) => p.type === 'day')?.value

    if (year && month && day) {
      return `${year}-${month}-${day}`
    }
  } catch {
    // Fallback to UTC ISO date if timezone string is invalid
  }

  return effectiveDate.toISOString().slice(0, 10)
}

export function resolveMetricDate(
  payload: Record<string, unknown>,
  recordedAtIso: string,
  timezone: string,
): string {
  if (isPlainObject(payload.capturedAt) && typeof payload.capturedAt.localDate === 'string') {
    const candidate = payload.capturedAt.localDate.trim()
    if (isValidIsoDate(candidate)) {
      return candidate
    }
  }
  return formatDateInTimezone(recordedAtIso, timezone)
}

export function normalizeSnapshotToDailyMetrics(params: {
  userId: string
  snapshotId: string | null
  recordedAtIso: string
  timezone: string
  payload: Record<string, unknown>
  dataSource?: string
}): DailyMetricsRpcParams {
  const { userId, snapshotId, recordedAtIso, payload } = params
  const timezone = (params.timezone || '').trim() || 'Europe/Vienna'
  const dataSource = (params.dataSource || 'zepp_os').trim() || 'zepp_os'
  const metricDate = resolveMetricDate(payload, recordedAtIso, timezone)

  const metrics = isPlainObject(payload.metrics) ? payload.metrics : {}

  // --- 1. Herzfrequenz ---
  const hr = isPlainObject(metrics.heartRate) && metrics.heartRate.available === true
    ? metrics.heartRate
    : null

  const restingHrBpm = hr ? toBoundedInt(hr.restingBpm, 20, 220) : null
  const todayStats = hr && isPlainObject(hr.todayStats) ? hr.todayStats : null
  const dailySummaryMax = hr && isPlainObject(hr.dailySummaryMax) ? hr.dailySummaryMax : null

  let hrSamplesMin: number | null = null
  let hrSamplesMax: number | null = null
  let hrSamplesSum = 0
  let hrSamplesValidCount = 0

  if (hr && Array.isArray(hr.todaySamples)) {
    for (const sample of hr.todaySamples) {
      if (!isPlainObject(sample)) continue
      const bpm = toBoundedInt(sample.bpm, 20, 250)
      if (bpm === null) continue
      hrSamplesValidCount += 1
      hrSamplesSum += bpm
      if (hrSamplesMin === null || bpm < hrSamplesMin) hrSamplesMin = bpm
      if (hrSamplesMax === null || bpm > hrSamplesMax) hrSamplesMax = bpm
    }
  }

  const statsCount = todayStats ? toBoundedInt(todayStats.sampleCount, 0, 1440) : null
  const hrSampleCount = Math.max(statsCount ?? 0, hrSamplesValidCount)

  const hrAvgBpm =
    (todayStats ? toBoundedInt(todayStats.avgBpm, 20, 240) : null) ??
    (hrSamplesValidCount > 0 ? toBoundedInt(hrSamplesSum / hrSamplesValidCount, 20, 240) : null)

  const hrMinBpm =
    (todayStats ? toBoundedInt(todayStats.minBpm, 20, 240) : null) ?? hrSamplesMin

  const candidateMaxValues = [
    todayStats ? toBoundedInt(todayStats.maxBpm, 20, 250) : null,
    dailySummaryMax ? toBoundedInt(dailySummaryMax.bpm, 20, 250) : null,
    hrSamplesMax,
  ].filter((v): v is number => v !== null)

  const hrMaxBpm = candidateMaxValues.length > 0 ? Math.max(...candidateMaxValues) : null

  // --- 2. Schlaf ---
  const sleep = isPlainObject(metrics.sleep) && metrics.sleep.available === true
    ? metrics.sleep
    : null

  const sleepTotalRaw = sleep ? toBoundedInt(sleep.totalTimeMinutes, 0, 1440) : null
  const hasSleepData = Boolean(
    sleep &&
      (sleep.hasData === true ||
        (sleepTotalRaw !== null && sleepTotalRaw > 0) ||
        (Array.isArray(sleep.stages) && sleep.stages.length > 0)),
  )

  const rawStageTotals =
    hasSleepData && sleep && isPlainObject(sleep.stageTotalsMinutes)
      ? sleep.stageTotalsMinutes
      : null

  const hasStageBreakdown = Boolean(
    hasSleepData &&
      ((sleep && Array.isArray(sleep.stages) && sleep.stages.length > 0) ||
        (rawStageTotals &&
          ((toFiniteNumber(rawStageTotals.deepMinutes) ?? 0) > 0 ||
            (toFiniteNumber(rawStageTotals.remMinutes) ?? 0) > 0 ||
            (toFiniteNumber(rawStageTotals.lightMinutes) ?? 0) > 0 ||
            (toFiniteNumber(rawStageTotals.wakeMinutes) ?? 0) > 0))),
  )

  const stageTotals = hasStageBreakdown ? rawStageTotals : null

  const sleepTotalMinutes = hasSleepData && sleepTotalRaw !== null && sleepTotalRaw > 0
    ? sleepTotalRaw
    : null
  const sleepScore = hasSleepData && sleep ? toBoundedInt(sleep.score, 0, 100) : null
  const sleepDeepMinutes = hasSleepData
    ? toBoundedInt(stageTotals ? stageTotals.deepMinutes : sleep?.deepTimeMinutes, 0, 1440)
    : null
  const sleepRemMinutes = hasSleepData && stageTotals
    ? toBoundedInt(stageTotals.remMinutes, 0, 1440)
    : null
  const sleepLightMinutes = hasSleepData && stageTotals
    ? toBoundedInt(stageTotals.lightMinutes, 0, 1440)
    : null
  const sleepWakeMinutes = hasSleepData && stageTotals
    ? toBoundedInt(stageTotals.wakeMinutes, 0, 1440)
    : null
  const sleepStartMinute = hasSleepData && sleep
    ? toBoundedInt(sleep.startMinuteOfDay, 0, 1440)
    : null
  const sleepEndMinute = hasSleepData && sleep
    ? toBoundedInt(sleep.endMinuteOfDay, 0, 1440)
    : null

  let napTotalMinutes: number | null = null
  if (sleep && Array.isArray(sleep.naps) && sleep.naps.length > 0) {
    let napSum = 0
    let validNapCount = 0
    for (const nap of sleep.naps) {
      if (!isPlainObject(nap)) continue
      const len = toBoundedInt(nap.lengthMinutes, 1, 720)
      if (len !== null) {
        napSum += len
        validNapCount += 1
      }
    }
    if (validNapCount > 0) {
      napTotalMinutes = Math.min(napSum, 720)
    }
  }

  // --- 3. Stress ---
  const stress = isPlainObject(metrics.stress) && metrics.stress.available === true
    ? metrics.stress
    : null

  const stressLatest = stress ? toBoundedInt(stress.currentValue, 1, 100) : null
  const validStressHourly: number[] = []
  if (stress && Array.isArray(stress.todayByHour)) {
    for (const item of stress.todayByHour) {
      const val = toBoundedInt(item, 1, 100)
      if (val !== null) {
        validStressHourly.push(val)
      }
    }
  }

  const stressSampleCount = Math.min(validStressHourly.length, 32767)
  const stressAvg =
    validStressHourly.length > 0
      ? toBoundedInt(
          validStressHourly.reduce((acc, v) => acc + v, 0) / validStressHourly.length,
          1,
          100,
        )
      : null

  const stressCandidates = [...validStressHourly, ...(stressLatest !== null ? [stressLatest] : [])]
  const stressMax = stressCandidates.length > 0 ? Math.max(...stressCandidates) : null

  // --- 4. SpO2 ---
  const spo2 = isPlainObject(metrics.spo2) && metrics.spo2.available === true
    ? metrics.spo2
    : null

  const spo2LatestPct = spo2 ? toBoundedInt(spo2.currentPercent, 50, 100) : null
  const spo2Values: number[] = []

  if (spo2 && Array.isArray(spo2.recentMeasurements)) {
    for (const entry of spo2.recentMeasurements) {
      if (!isPlainObject(entry)) continue
      const val = toBoundedInt(entry.spo2, 50, 100)
      if (val !== null) {
        spo2Values.push(val)
      }
    }
  }

  if (spo2Values.length === 0 && spo2 && Array.isArray(spo2.last24hHourlyAvg)) {
    for (const item of spo2.last24hHourlyAvg) {
      const val = toBoundedInt(item, 50, 100)
      if (val !== null) {
        spo2Values.push(val)
      }
    }
  }

  const spo2SampleCount = Math.min(spo2Values.length, 32767)
  const spo2AvgPct =
    spo2Values.length > 0
      ? Math.round((spo2Values.reduce((acc, v) => acc + v, 0) / spo2Values.length) * 10) / 10
      : null

  const spo2MinCandidates = [...spo2Values, ...(spo2LatestPct !== null ? [spo2LatestPct] : [])]
  const spo2MinPct = spo2MinCandidates.length > 0 ? Math.min(...spo2MinCandidates) : null

  // --- 5. Schritte & Kalorien ---
  const stepsObj = isPlainObject(metrics.steps) && metrics.steps.available === true
    ? metrics.steps
    : null
  const steps = stepsObj ? toBoundedInt(stepsObj.current, 0, 1_000_000) : null
  const stepsTarget = stepsObj ? toBoundedInt(stepsObj.target, 0, 1_000_000) : null

  const calObj = isPlainObject(metrics.calories) && metrics.calories.available === true
    ? metrics.calories
    : null
  const caloriesKcal = calObj ? toBoundedInt(calObj.currentKcal, 0, 100_000) : null
  const caloriesTargetKcal = calObj ? toBoundedInt(calObj.targetKcal, 0, 100_000) : null

  // --- 6. Trainingsstatus (exakt nach realem Datensatz, fullRecoveryTime als Rohwert) ---
  const workoutStatus =
    isPlainObject(metrics.workoutStatus) && metrics.workoutStatus.available === true
      ? metrics.workoutStatus
      : null

  const vo2Max = workoutStatus ? toBoundedInt(workoutStatus.vo2Max, 10, 100) : null
  const trainingLoad = workoutStatus ? toBoundedInt(workoutStatus.trainingLoad, 0, 100_000) : null
  const fullRecoveryTimeRaw = workoutStatus
    ? toRawNonEmptyString(workoutStatus.fullRecoveryTime)
    : null

  return {
    p_user_id: userId,
    p_metric_date: metricDate,
    p_timezone: timezone,
    p_snapshot_id: snapshotId,
    p_recorded_at: recordedAtIso,
    p_data_source: dataSource,

    p_resting_hr_bpm: restingHrBpm,
    p_hr_avg_bpm: hrAvgBpm,
    p_hr_min_bpm: hrMinBpm,
    p_hr_max_bpm: hrMaxBpm,
    p_hr_sample_count: hrSampleCount,

    p_sleep_total_minutes: sleepTotalMinutes,
    p_sleep_score: sleepScore,
    p_sleep_deep_minutes: sleepDeepMinutes,
    p_sleep_rem_minutes: sleepRemMinutes,
    p_sleep_light_minutes: sleepLightMinutes,
    p_sleep_wake_minutes: sleepWakeMinutes,
    p_sleep_start_minute: sleepStartMinute,
    p_sleep_end_minute: sleepEndMinute,
    p_nap_total_minutes: napTotalMinutes,

    p_stress_avg: stressAvg,
    p_stress_max: stressMax,
    p_stress_latest: stressLatest,
    p_stress_sample_count: stressSampleCount,

    p_spo2_avg_pct: spo2AvgPct,
    p_spo2_min_pct: spo2MinPct,
    p_spo2_latest_pct: spo2LatestPct,
    p_spo2_sample_count: spo2SampleCount,

    p_steps: steps,
    p_steps_target: stepsTarget,
    p_calories_kcal: caloriesKcal,
    p_calories_target_kcal: caloriesTargetKcal,

    p_vo2_max: vo2Max,
    p_training_load: trainingLoad,
    p_full_recovery_time_raw: fullRecoveryTimeRaw,
  }
}
