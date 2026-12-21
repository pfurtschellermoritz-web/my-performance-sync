import { getDeviceInfo } from '@zos/device'
import {
  BloodOxygen,
  Calorie,
  checkSensor,
  HeartRate,
  Sleep,
  Step,
  Stress,
  Time,
  Workout,
} from '@zos/sensor'
import { SCHEMA_VERSION } from '../shared/protocol'

function isValidNumber(value) {
  return typeof value === 'number' && !Number.isNaN(value) && Number.isFinite(value)
}

function isPositiveNumber(value) {
  return isValidNumber(value) && value > 0
}

function safeRun(fn, fallback) {
  try {
    return fn()
  } catch (error) {
    console.log('[health-collector] sensor read error:', error && error.message ? error.message : String(error))
    return fallback
  }
}

function pad2(num) {
  return num < 10 ? `0${num}` : `${num}`
}

function getDeviceDateInfo() {
  return safeRun(
    () => {
      const time = new Time()
      const year = time.getFullYear()
      const month = time.getMonth()
      const date = time.getDate()
      const hours = time.getHours()
      const minutes = time.getMinutes()
      const seconds = time.getSeconds()
      const timestampMs = time.getTime()

      return {
        timestampMs: isValidNumber(timestampMs) ? timestampMs : null,
        localDate: `${year}-${pad2(month)}-${pad2(date)}`,
        localTime: `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`,
      }
    },
    {
      timestampMs: null,
      localDate: null,
      localTime: null,
    },
  )
}

function collectDeviceMetadata() {
  return safeRun(
    () => {
      const info = getDeviceInfo()
      return {
        deviceName: info && info.deviceName ? info.deviceName : null,
        deviceSource: info && isValidNumber(info.deviceSource) ? info.deviceSource : null,
        screenShape: info && isValidNumber(info.screenShape) ? info.screenShape : null,
        width: info && isValidNumber(info.width) ? info.width : null,
        height: info && isValidNumber(info.height) ? info.height : null,
      }
    },
    {
      deviceName: null,
      deviceSource: null,
      screenShape: null,
      width: null,
      height: null,
    },
  )
}

function collectHeartRate() {
  if (!checkSensor(HeartRate)) {
    return { available: false, reason: 'sensor_unavailable' }
  }

  return safeRun(
    () => {
      const hr = new HeartRate()
      const last = hr.getLast()
      const resting = hr.getResting()
      const dailySummary = hr.getDailySummary()
      const rawToday = hr.getToday()

      const todaySamples = []
      let minHr = null
      let maxHr = null
      let sumHr = 0

      if (Array.isArray(rawToday)) {
        for (let minute = 0; minute < rawToday.length; minute++) {
          const val = rawToday[minute]
          if (isPositiveNumber(val)) {
            todaySamples.push({ minute, bpm: val })
            if (minHr === null || val < minHr) minHr = val
            if (maxHr === null || val > maxHr) maxHr = val
            sumHr += val
          }
        }
      }

      const avgHr = todaySamples.length > 0 ? Math.round(sumHr / todaySamples.length) : null
      const summaryMax =
        dailySummary && dailySummary.maximum && isPositiveNumber(dailySummary.maximum.hr_value)
          ? {
              bpm: dailySummary.maximum.hr_value,
              time: isValidNumber(dailySummary.maximum.time) ? dailySummary.maximum.time : null,
            }
          : null

      return {
        available: true,
        lastBpm: isPositiveNumber(last) ? last : null,
        restingBpm: isPositiveNumber(resting) ? resting : null,
        dailySummaryMax: summaryMax,
        todayStats: {
          sampleCount: todaySamples.length,
          minBpm: minHr,
          maxBpm: maxHr,
          avgBpm: avgHr,
        },
        todaySamples,
      }
    },
    { available: false, reason: 'read_error' },
  )
}

function collectSteps() {
  if (!checkSensor(Step)) {
    return { available: false, reason: 'sensor_unavailable' }
  }

  return safeRun(
    () => {
      const step = new Step()
      const current = step.getCurrent()
      const target = step.getTarget()
      return {
        available: true,
        current: isValidNumber(current) ? current : null,
        target: isValidNumber(target) ? target : null,
      }
    },
    { available: false, reason: 'read_error' },
  )
}

function collectCalories() {
  if (!checkSensor(Calorie)) {
    return { available: false, reason: 'sensor_unavailable' }
  }

  return safeRun(
    () => {
      const calorie = new Calorie()
      const current = calorie.getCurrent()
      const target = calorie.getTarget()
      return {
        available: true,
        currentKcal: isValidNumber(current) ? current : null,
        targetKcal: isValidNumber(target) ? target : null,
      }
    },
    { available: false, reason: 'read_error' },
  )
}

function collectSleep() {
  if (!checkSensor(Sleep)) {
    return { available: false, reason: 'sensor_unavailable' }
  }

  return safeRun(
    () => {
      const sleep = new Sleep()
      sleep.updateInfo()

      const info = sleep.getInfo() || {}
      const constants = sleep.getStageConstantObj() || {}
      const rawStages = sleep.getStage()
      const rawNaps = sleep.getNap()
      const sleepingStatus = sleep.getSleepingStatus()

      const stageTotals = {
        wakeMinutes: 0,
        remMinutes: 0,
        lightMinutes: 0,
        deepMinutes: 0,
      }

      const stages = []
      if (Array.isArray(rawStages)) {
        for (let i = 0; i < rawStages.length; i++) {
          const item = rawStages[i]
          if (!item || !isValidNumber(item.start) || !isValidNumber(item.stop)) {
            continue
          }

          let stageName = 'unknown'
          if (item.model === constants.WAKE_STAGE) stageName = 'wake'
          else if (item.model === constants.REM_STAGE) stageName = 'rem'
          else if (item.model === constants.LIGHT_STAGE) stageName = 'light'
          else if (item.model === constants.DEEP_STAGE) stageName = 'deep'

          // Die Stopp-Minute gehört noch zur Phase (die nächste beginnt bei stop + 1),
          // daher +1 – sonst fehlt pro Phase eine Minute (bis ~20 min pro Nacht).
          const durationMinutes =
            (item.stop >= item.start ? item.stop - item.start : 1440 - item.start + item.stop) + 1

          if (stageName === 'wake') stageTotals.wakeMinutes += durationMinutes
          else if (stageName === 'rem') stageTotals.remMinutes += durationMinutes
          else if (stageName === 'light') stageTotals.lightMinutes += durationMinutes
          else if (stageName === 'deep') stageTotals.deepMinutes += durationMinutes

          stages.push({
            stage: stageName,
            startMinuteOfDay: item.start,
            stopMinuteOfDay: item.stop,
            durationMinutes,
          })
        }
      }

      const naps = Array.isArray(rawNaps)
        ? rawNaps.map((nap) => ({
            lengthMinutes: isValidNumber(nap.length) ? nap.length : null,
            startMinuteOfDay: isValidNumber(nap.start) ? nap.start : null,
            stopMinuteOfDay: isValidNumber(nap.stop) ? nap.stop : null,
          }))
        : []

      const hasSleepData = isPositiveNumber(info.totalTime) || stages.length > 0

      return {
        available: true,
        hasData: hasSleepData,
        score: isPositiveNumber(info.score) ? info.score : null,
        totalTimeMinutes: isPositiveNumber(info.totalTime) ? info.totalTime : null,
        deepTimeMinutes: isValidNumber(info.deepTime) && hasSleepData ? info.deepTime : null,
        startMinuteOfDay: isValidNumber(info.startTime) && hasSleepData ? info.startTime : null,
        endMinuteOfDay: isValidNumber(info.endTime) && hasSleepData ? info.endTime : null,
        stageTotalsMinutes: hasSleepData ? stageTotals : null,
        stages,
        naps,
        sleepingStatus: isValidNumber(sleepingStatus) ? sleepingStatus : null,
      }
    },
    { available: false, reason: 'read_error' },
  )
}

function collectStress() {
  if (!checkSensor(Stress)) {
    return { available: false, reason: 'sensor_unavailable' }
  }

  return safeRun(
    () => {
      const stress = new Stress()
      const current = stress.getCurrent() || {}
      const todayByHour = stress.getTodayByHour()
      const lastWeek = stress.getLastWeek()

      return {
        available: true,
        currentValue: isPositiveNumber(current.value) ? current.value : null,
        currentTime: isValidNumber(current.time) && isPositiveNumber(current.value) ? current.time : null,
        todayByHour: Array.isArray(todayByHour) ? todayByHour : [],
        lastWeekDailyAvg: Array.isArray(lastWeek) ? lastWeek : [],
      }
    },
    { available: false, reason: 'read_error' },
  )
}

function collectBloodOxygen() {
  if (!checkSensor(BloodOxygen)) {
    return { available: false, reason: 'sensor_unavailable' }
  }

  return safeRun(
    () => {
      const spo2 = new BloodOxygen()
      const current = spo2.getCurrent() || {}
      const lastDay = spo2.getLastDay()
      const last24h = spo2.getLastFewHour(24)

      const recentMeasurements = Array.isArray(last24h)
        ? last24h
            .filter((entry) => entry && isPositiveNumber(entry.spo2))
            .map((entry) => ({
              spo2: entry.spo2,
              timeUtcSec: isValidNumber(entry.time) ? entry.time : null,
            }))
        : []

      return {
        available: true,
        currentPercent: isPositiveNumber(current.value) ? current.value : null,
        currentTime: isValidNumber(current.time) && isPositiveNumber(current.value) ? current.time : null,
        retCode: isValidNumber(current.retCode) ? current.retCode : null,
        last24hHourlyAvg: Array.isArray(lastDay) ? lastDay : [],
        recentMeasurements,
      }
    },
    { available: false, reason: 'read_error' },
  )
}

function collectWorkoutStatus() {
  if (!checkSensor(Workout)) {
    return { available: false, reason: 'sensor_unavailable' }
  }

  return safeRun(
    () => {
      const workout = new Workout()
      const status = workout.getStatus() || {}
      return {
        available: true,
        vo2Max: isPositiveNumber(status.vo2Max) ? status.vo2Max : null,
        trainingLoad: isValidNumber(status.trainingLoad) && status.trainingLoad >= 0 ? status.trainingLoad : null,
        fullRecoveryTime:
          isValidNumber(status.fullRecoveryTime) && status.fullRecoveryTime >= 0
            ? status.fullRecoveryTime
            : null,
      }
    },
    { available: false, reason: 'read_error' },
  )
}

export function collectHealthSnapshot() {
  const captured = getDeviceDateInfo()
  const device = collectDeviceMetadata()
  const heartRate = collectHeartRate()
  const steps = collectSteps()
  const calories = collectCalories()
  const sleep = collectSleep()
  const stress = collectStress()
  const spo2 = collectBloodOxygen()
  const workoutStatus = collectWorkoutStatus()

  return {
    schemaVersion: SCHEMA_VERSION,
    capturedAt: captured,
    device,
    metrics: {
      heartRate,
      steps,
      calories,
      sleep,
      stress,
      spo2,
      workoutStatus,
    },
    unsupported: {
      hrv: {
        supported: false,
        reason: 'Keine offizielle Zepp-OS-API (API Level 4.0) verfügbar',
      },
      workoutHistoryDetails: {
        supported: false,
        reason: 'Vergangene Trainingsdetails (Distanz, Pace, Ø-HF) folgen später über Strava',
      },
    },
  }
}
