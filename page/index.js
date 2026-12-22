import { push } from '@zos/router'
import { localStorage } from '@zos/storage'
import { createWidget, prop, widget } from '@zos/ui'
import { BasePage } from '@zeppos/zml/base-page'
import * as Styles from 'zosLoader:./index.[pf].layout.js'
import { BACKEND_STATUS, RPC_METHODS, SETTINGS_KEYS, SYNC_TRIGGERS } from '../shared/protocol'
import { requestPhone } from '../shared/phone-request'
import { collectHealthSnapshot } from '../utils/health-collector'

const PING_TOTAL_MS = 15000
// Enthaelt bis zu 15 s Upload der Zepp-App plus einen zweiten Versuch
const SYNC_TOTAL_MS = 40000

function pad2(num) {
  return num < 10 ? `0${num}` : `${num}`
}

function formatValue(value, unit) {
  if (value === null || value === undefined) {
    return '--'
  }
  return unit ? `${value} ${unit}` : `${value}`
}

function formatDurationMinutes(minutes) {
  if (minutes === null || minutes === undefined) {
    return '--'
  }
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${h}h ${m}m`
}

function formatIsoCompact(isoString) {
  if (!isoString || typeof isoString !== 'string') {
    return '--'
  }
  try {
    const date = new Date(isoString)
    if (Number.isNaN(date.getTime())) {
      return isoString
    }
    return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}. ${pad2(date.getHours())}:${pad2(
      date.getMinutes(),
    )}`
  } catch (e) {
    return isoString
  }
}

function readPersistedUploadTime() {
  try {
    const val = localStorage.getItem(SETTINGS_KEYS.LAST_UPLOAD_AT, '')
    return typeof val === 'string' && val.length > 0 ? val : null
  } catch (e) {
    return null
  }
}

function savePersistedUploadTime(isoString) {
  if (!isoString || typeof isoString !== 'string') {
    return
  }
  try {
    localStorage.setItem(SETTINGS_KEYS.LAST_UPLOAD_AT, isoString)
  } catch (e) {
    console.log('[MyPerformanceSync] localStorage.setItem error')
  }
}

function formatMetricsSummary(snapshot) {
  if (!snapshot || !snapshot.metrics) {
    return 'Noch keine Daten gelesen.'
  }

  const m = snapshot.metrics
  const hr = m.heartRate || {}
  const steps = m.steps || {}
  const cal = m.calories || {}
  const sleep = m.sleep || {}
  const stress = m.stress || {}
  const spo2 = m.spo2 || {}
  const workout = m.workoutStatus || {}

  const hrText = hr.available
    ? `HF: ${formatValue(hr.lastBpm, 'bpm')} | Ruhe: ${formatValue(hr.restingBpm, 'bpm')}`
    : 'HF / Ruhepuls: n/v'

  const hrTodayText =
    hr.available && hr.todayStats && hr.todayStats.sampleCount > 0
      ? `HF heute: Ø ${hr.todayStats.avgBpm} (${hr.todayStats.sampleCount} Messp.)`
      : 'HF heute: --'

  const stepsCalText = `Schritte: ${steps.available ? formatValue(steps.current) : 'n/v'} | kcal: ${
    cal.available ? formatValue(cal.currentKcal) : 'n/v'
  }`

  let sleepText = 'Schlaf: n/v'
  let sleepStagesText = 'Phasen: --'
  if (sleep.available) {
    sleepText = `Schlaf: ${formatDurationMinutes(sleep.totalTimeMinutes)} | Score: ${formatValue(sleep.score)}`
    if (sleep.stageTotalsMinutes) {
      const st = sleep.stageTotalsMinutes
      sleepStagesText = `Tief ${st.deepMinutes}m | Leicht ${st.lightMinutes}m | REM ${st.remMinutes}m | Wach ${st.wakeMinutes}m`
    }
  }

  const stressSpo2Text = `Stress: ${stress.available ? formatValue(stress.currentValue) : 'n/v'} | SpO2: ${
    spo2.available ? formatValue(spo2.currentPercent, '%') : 'n/v'
  }`

  const vo2LoadText = workout.available
    ? `VO2max: ${formatValue(workout.vo2Max)} | Load: ${formatValue(workout.trainingLoad)}`
    : 'VO2max / Load: n/v'

  const recoveryText = workout.available
    ? `Erholung: ${formatValue(workout.fullRecoveryTime)}`
    : 'Erholung: n/v'

  return [
    hrText,
    hrTodayText,
    stepsCalText,
    sleepText,
    sleepStagesText,
    stressSpo2Text,
    vo2LoadText,
    recoveryText,
  ].join('\n')
}

function formatError(error) {
  if (!error) return 'Unbekannter Fehler'
  if (typeof error === 'string') return error
  if (error.message) return String(error.message)
  try {
    return JSON.stringify(error)
  } catch (e) {
    return String(error)
  }
}

Page(
  BasePage({
    state: {
      runId: 0,
      busyUntil: 0,
      lastSnapshot: null,
      lastUploadAt: null,
      widgets: {},
    },

    build() {
      const savedUploadAt = readPersistedUploadTime()
      this.state.lastUploadAt = savedUploadAt

      createWidget(widget.TEXT, {
        ...Styles.TITLE_STYLE,
        text: 'My Performance Sync',
      })

      createWidget(widget.TEXT, {
        ...Styles.SUBTITLE_STYLE,
        text: 'Phase 2 • API Level 4.0',
      })

      createWidget(widget.FILL_RECT, Styles.STATUS_CARD_BG)

      this.state.widgets.statusTitle = createWidget(widget.TEXT, {
        ...Styles.STATUS_TITLE_STYLE,
        text: 'Bereit',
      })

      this.state.widgets.statusDetail = createWidget(widget.TEXT, {
        ...Styles.STATUS_DETAIL_STYLE,
        text: 'Lese lokale Sensoren...',
      })

      this.state.widgets.statusTime = createWidget(widget.TEXT, {
        ...Styles.STATUS_TIME_STYLE,
        text: `Letzter Upload: ${formatIsoCompact(savedUploadAt)}`,
      })

      createWidget(widget.BUTTON, {
        ...Styles.PRIMARY_BUTTON_STYLE,
        click_func: () => {
          this.captureAndSendSnapshot()
        },
      })

      createWidget(widget.BUTTON, {
        ...Styles.PING_BUTTON_STYLE,
        click_func: () => {
          this.testConnection()
        },
      })

      createWidget(widget.BUTTON, {
        ...Styles.LOCAL_BUTTON_STYLE,
        click_func: () => {
          this.refreshLocalMetrics()
        },
      })

      createWidget(widget.TEXT, {
        ...Styles.METRICS_HEADER_STYLE,
        text: 'Erfasste Echtdaten (Uhr)',
      })

      createWidget(widget.FILL_RECT, Styles.METRICS_CARD_BG)

      this.state.widgets.metricsText = createWidget(widget.TEXT, {
        ...Styles.METRICS_TEXT_STYLE,
        text: 'Wird geladen...',
      })

      createWidget(widget.FILL_RECT, Styles.NOTES_CARD_BG)

      createWidget(widget.TEXT, {
        ...Styles.NOTES_TEXT_STYLE,
        text: [
          'Hinweise:',
          '- HRV: Nicht unterstuetzt (keine Zepp-OS-API)',
          '- Trainingsdetails: Spaeter ueber Strava',
          '- Backend: URL & Token in Zepp-App setzen',
        ].join('\n'),
      })

      createWidget(widget.BUTTON, {
        ...Styles.AUTOSYNC_BUTTON_STYLE,
        click_func: () => {
          push({ url: 'page/autosync' })
        },
      })

      createWidget(widget.FILL_RECT, Styles.BOTTOM_SPACER_STYLE)

      this.refreshLocalMetrics()
    },

    setStatus(title, detail, color) {
      if (this.state.widgets.statusTitle) {
        this.state.widgets.statusTitle.setProperty(prop.MORE, {
          text: title,
          color: color || Styles.COLORS.STATUS_IDLE,
        })
      }
      if (this.state.widgets.statusDetail) {
        this.state.widgets.statusDetail.setProperty(prop.TEXT, detail)
      }
    },

    updateLastUploadTime(isoTimestamp) {
      if (!isoTimestamp) {
        return
      }
      this.state.lastUploadAt = isoTimestamp
      savePersistedUploadTime(isoTimestamp)
      if (this.state.widgets.statusTime) {
        this.state.widgets.statusTime.setProperty(
          prop.TEXT,
          `Letzter Upload: ${formatIsoCompact(isoTimestamp)}`,
        )
      }
    },

    refreshLocalMetrics() {
      const snapshot = collectHealthSnapshot()
      this.state.lastSnapshot = snapshot

      if (this.state.widgets.metricsText) {
        this.state.widgets.metricsText.setProperty(prop.TEXT, formatMetricsSummary(snapshot))
      }

      const timeStr =
        snapshot.capturedAt && snapshot.capturedAt.localTime ? snapshot.capturedAt.localTime : '--'
      this.setStatus('Sensoren gelesen', `Lokal aktualisiert um ${timeStr}`, Styles.COLORS.STATUS_IDLE)
      return snapshot
    },

    // Startet einen Lauf und liefert seine Nummer, oder 0 wenn noch einer laeuft.
    // Die Sperre hat ein Ablaufdatum: Selbst wenn ein Timer bei dunkler Uhr ausfaellt, geht Tippen danach wieder.
    beginRun(totalMs) {
      const now = Date.now()
      if (now < this.state.busyUntil) {
        return 0
      }
      this.state.busyUntil = now + totalMs + 1000
      this.state.runId += 1
      return this.state.runId
    },

    // false, wenn inzwischen ein neuerer Lauf gestartet oder die Seite geschlossen wurde.
    endRun(runId) {
      if (this.state.runId !== runId) {
        return false
      }
      this.state.busyUntil = 0
      return true
    },

    showRetry(runId, error) {
      if (this.state.runId === runId) {
        this.setStatus('Neuer Versuch...', error.message, Styles.COLORS.STATUS_BUSY)
      }
    },

    testConnection() {
      const runId = this.beginRun(PING_TOTAL_MS)
      if (!runId) {
        return
      }
      this.setStatus('Pruefe Verbindung...', 'Sende Ping an iPhone (Zepp-App)', Styles.COLORS.STATUS_BUSY)

      requestPhone(
        this,
        { method: RPC_METHODS.PING, params: {} },
        { totalMs: PING_TOTAL_MS, onRetry: (error) => this.showRetry(runId, error) },
      )
        .then((res) => {
          if (!this.endRun(runId)) return
          if (res && res.ok) {
            if (res.lastUploadAt) {
              this.updateLastUploadTime(res.lastUploadAt)
            }
            if (res.backendConfigured) {
              this.setStatus(
                'Verbunden & Bereit',
                'iPhone OK • Backend-URL & Token gesetzt',
                Styles.COLORS.STATUS_OK,
              )
            } else {
              this.setStatus(
                'iPhone verbunden',
                res.backendConfigMessage || 'Backend in Zepp-App noch nicht gesetzt',
                Styles.COLORS.STATUS_BUSY,
              )
            }
          } else {
            this.setStatus(
              'Unerwartete Antwort',
              'App-Side erreichbar, Antwort unvollstaendig',
              Styles.COLORS.STATUS_ERROR,
            )
          }
        })
        .catch((error) => {
          if (!this.endRun(runId)) return
          this.setStatus(
            'Keine Verbindung',
            formatError(error),
            Styles.COLORS.STATUS_ERROR,
          )
        })
    },

    captureAndSendSnapshot() {
      const runId = this.beginRun(SYNC_TOTAL_MS)
      if (!runId) {
        return
      }
      this.setStatus('Erfasse Daten...', 'Lese Sensoren der Balance 2', Styles.COLORS.STATUS_BUSY)

      let snapshot
      try {
        snapshot = collectHealthSnapshot()
        this.state.lastSnapshot = snapshot

        if (this.state.widgets.metricsText) {
          this.state.widgets.metricsText.setProperty(prop.TEXT, formatMetricsSummary(snapshot))
        }
      } catch (error) {
        this.endRun(runId)
        this.setStatus('Sensorfehler', formatError(error), Styles.COLORS.STATUS_ERROR)
        return
      }

      this.setStatus('Synchronisiere...', 'Sende an iPhone & Backend', Styles.COLORS.STATUS_BUSY)

      requestPhone(
        this,
        {
          method: RPC_METHODS.SYNC_HEALTH_SNAPSHOT,
          params: { ...snapshot, syncTrigger: SYNC_TRIGGERS.MANUAL },
        },
        { totalMs: SYNC_TOTAL_MS, onRetry: (error) => this.showRetry(runId, error) },
      )
        .then((res) => {
          if (!this.endRun(runId)) return
          if (!res || !res.ok) {
            this.setStatus(
              'Uebertragung fehlgeschl.',
              'App-Side hat Paket nicht bestaetigt',
              Styles.COLORS.STATUS_ERROR,
            )
            return
          }

          if (res.lastUploadAt) {
            this.updateLastUploadTime(res.lastUploadAt)
          }

          const backend = res.backend || {}
          if (backend.ok && backend.status === BACKEND_STATUS.UPLOADED) {
            this.setStatus(
              'Backend-Upload OK',
              `${res.metricsAvailable}/${res.metricsTotal} Gruppen gespeichert (HTTP ${backend.httpStatus || 201})`,
              Styles.COLORS.STATUS_OK,
            )
          } else if (
            backend.status === BACKEND_STATUS.MISSING_CONFIG ||
            backend.status === BACKEND_STATUS.INVALID_URL
          ) {
            this.setStatus(
              'iPhone OK • Konfig fehlt',
              backend.message || 'Server-URL & Token in Zepp-App setzen',
              Styles.COLORS.STATUS_BUSY,
            )
          } else if (backend.status === BACKEND_STATUS.HTTP_ERROR) {
            this.setStatus(
              'iPhone OK • HTTP-Fehler',
              backend.message || `HTTP-Fehler (${backend.httpStatus || '?'})`,
              Styles.COLORS.STATUS_ERROR,
            )
          } else if (backend.status === BACKEND_STATUS.NETWORK_ERROR) {
            this.setStatus(
              'iPhone OK • Netz-Fehler',
              backend.message || 'Backend nicht erreichbar',
              Styles.COLORS.STATUS_ERROR,
            )
          } else {
            this.setStatus(
              'iPhone Transfer OK',
              `${res.metricsAvailable}/${res.metricsTotal} Gruppen an iPhone (${res.payloadBytes} B)`,
              Styles.COLORS.STATUS_OK,
            )
          }
        })
        .catch((error) => {
          if (!this.endRun(runId)) return
          this.setStatus(
            'Uebertragung fehlgeschl.',
            formatError(error),
            Styles.COLORS.STATUS_ERROR,
          )
        })
    },

    onDestroy() {
      // Spaete Antworten duerfen die geschlossene Seite nicht mehr anfassen.
      this.state.runId += 1
      console.log('[MyPerformanceSync] page onDestroy')
    },
  }),
)


