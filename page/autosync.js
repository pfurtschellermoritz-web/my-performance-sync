// Testseite fuer den Hintergrund-Sync (Schritt 1).
// Prueft drei Dinge auf der echten Uhr:
//  1. Kann der App Service ohne geoeffnete Seite bis Supabase senden?
//  2. Startet ein Weckalarm den Dienst zuverlaessig (auch bei gesperrter Uhr)?
//  3. Laufen taegliche Morgen- und Abend-Syncs (Abend-Sync deckt den Puls vor Mitternacht ab)?
import * as alarm from '@zos/alarm'
import { Time } from '@zos/sensor'
import * as zosTimer from '@zos/timer'
import { readFileSync } from '@zos/fs'
import { localStorage } from '@zos/storage'
import { createWidget, prop, widget } from '@zos/ui'
import { BasePage } from '@zeppos/zml/base-page'
import { BgService, pagePlugin as servicePagePlugin } from '@zeppos/zml/3.0/module/app-service/plugin/page'
import * as Styles from 'zosLoader:./autosync.[pf].layout.js'
import { AUTO_SYNC_SERVICE_PATH, SYNC_TRIGGERS } from '../shared/protocol'
import {
  LOG_SOURCES,
  appendRunLog,
  clearRunLog,
  nowLocalLabel,
  readAutoSyncConfig,
  readLogWriteError,
  readRunLog,
  writeAutoSyncConfig,
} from '../shared/auto-sync-store'

BasePage.use(servicePagePlugin)

const ALARM_TEST_DELAY_SEC = 120
const REFRESH_MS = 2000
const setIntervalFn = (zosTimer && zosTimer.setInterval) || globalThis.setInterval
const clearIntervalFn = (zosTimer && zosTimer.clearInterval) || globalThis.clearInterval
const MORNING_OPTIONS = [
  [6, 0],
  [6, 30],
  [7, 0],
  [7, 30],
  [8, 0],
  [8, 30],
  [9, 0],
]

function pad2(num) {
  return num < 10 ? `0${num}` : `${num}`
}

function timeLabel(hour, minute) {
  return `${pad2(hour)}:${pad2(minute)}`
}

// Naechster Zeitpunkt hour:minute in Ortszeit der Uhr, als UTC-Sekunden.
// Ortszeit kommt bewusst vom Time-Sensor der Uhr (nicht von Date), damit die Zeitzone sicher stimmt.
function nextOccurrenceUtcSec(hour, minute) {
  const time = new Time()
  const nowSec = Math.floor(time.getTime() / 1000)
  const nowMinuteOfDay = time.getHours() * 60 + time.getMinutes()
  let diffSec = (hour * 60 + minute - nowMinuteOfDay) * 60 - time.getSeconds()
  if (diffSec <= 30) {
    diffSec += 24 * 60 * 60
  }
  return nowSec + diffSec
}

function cancelAlarmSafe(id) {
  if (!id) return
  try {
    alarm.cancel(id)
  } catch (e) {
    console.log('[MyPerformanceSync] alarm.cancel error')
  }
}

// Raeumt verwaiste Alarme dieser App auf (z. B. nach einer Neuinstallation).
function cancelAllAppAlarms() {
  try {
    const ids = alarm.getAllAlarms()
    if (Array.isArray(ids)) {
      ids.forEach((id) => cancelAlarmSafe(id))
    }
  } catch (e) {
    console.log('[MyPerformanceSync] getAllAlarms error')
  }
}

function setDailyAlarm(hour, minute, trigger) {
  try {
    return alarm.set({
      url: AUTO_SYNC_SERVICE_PATH,
      time: nextOccurrenceUtcSec(hour, minute),
      repeat_type: alarm.REPEAT_DAY,
      repeat_period: 1,
      repeat_duration: 1,
      store: true,
      param: `trigger=${trigger}`,
    })
  } catch (e) {
    console.log('[MyPerformanceSync] alarm.set error')
    return 0
  }
}

// Liest die unabhaengigen Lebenszeichen des Dienstes (Datei und localStorage).
function readProbeText() {
  let fileProbe = '-'
  let storeProbe = '-'
  let fsError = ''
  try {
    const text = readFileSync({ path: 'svc_probe.txt', options: { encoding: 'utf8' } })
    if (typeof text === 'string' && text.length > 0) fileProbe = text
  } catch (e) {
    fileProbe = '-'
  }
  try {
    storeProbe = localStorage.getItem('svc_probe', '-') || '-'
    fsError = localStorage.getItem('svc_probe_fs_error', '') || ''
  } catch (e) {
    storeProbe = '?'
  }
  return `Probe Datei: ${fileProbe}\nProbe Speicher: ${storeProbe}${fsError ? `\nFS-Fehler: ${fsError.slice(0, 30)}` : ''}`
}

const RESULT_LABELS = {
  started: 'gestartet',
  loaded: 'Dienst-Datei geladen',
  init: 'Dienst onInit',
  zml_init: 'zml startet',
  zml_init_error: 'zml-Fehler beim Start',
  zml_error: 'zml-Fehler',
  zml_state: 'zml-Zustand',
  init_error: 'Fehler im Start',
  requested: 'Start angefordert',
  start_cb: 'Startmeldung',
  start_error: 'Start fehlgeschlagen',
  busy: 'Lauf aktiv, ignoriert',
  timeout: 'keine Antwort (Timeout)',
  idle: 'nicht gesendet',
  ok: 'OK bis Supabase',
  no_ack: 'keine Bestaetigung',
  bt_error: 'Bluetooth/Zepp-App-Fehler',
  sensor_error: 'Sensorfehler',
  phone_only: 'nur bis iPhone',
  missing_config: 'Konfig fehlt',
  invalid_url: 'URL ungueltig',
  network_error: 'Netzfehler',
  http_error: 'HTTP-Fehler',
}

const TRIGGER_LABELS = {
  [SYNC_TRIGGERS.SERVICE_START]: 'Test jetzt',
  [SYNC_TRIGGERS.ALARM_TEST]: 'Weckalarm-Test',
  [SYNC_TRIGGERS.ALARM_MORNING]: 'Morgen',
  [SYNC_TRIGGERS.ALARM_EVENING]: 'Abend',
  diagnose: 'Diagnose',
  seite: 'Seite',
}

function formatLog(entries) {
  if (!entries || entries.length === 0) {
    return 'Noch keine Laeufe.'
  }
  return entries
    .slice(0, 10)
    .map((e) => {
      const trigger = TRIGGER_LABELS[e.trigger] || e.trigger
      const result = RESULT_LABELS[e.result] || e.result
      const detail = e.result === 'started' ? '' : `\n  ${e.detail || ''}`
      return `${e.at} ${trigger}: ${result}${detail}`
    })
    .join('\n')
}

Page(
  BasePage({
    state: {
      widgets: {},
    },

    onInit() {
      this.service = BgService.instance(AUTO_SYNC_SERVICE_PATH)
      this.statusMessage = 'Bereit.'
    },

    build() {
      createWidget(widget.TEXT, { ...Styles.TITLE_STYLE, text: 'Auto-Sync Test' })
      createWidget(widget.FILL_RECT, Styles.STATUS_CARD_BG)
      this.state.widgets.status = createWidget(widget.TEXT, { ...Styles.STATUS_TEXT_STYLE, text: '' })

      createWidget(widget.BUTTON, { ...Styles.START_BUTTON, click_func: () => this.startNow() })
      createWidget(widget.BUTTON, { ...Styles.ALARM_TEST_BUTTON, click_func: () => this.scheduleAlarmTest() })
      createWidget(widget.BUTTON, { ...Styles.DAILY_BUTTON, click_func: () => this.toggleDaily() })
      createWidget(widget.BUTTON, { ...Styles.MORNING_TIME_BUTTON, click_func: () => this.cycleMorningTime() })
      createWidget(widget.BUTTON, { ...Styles.CLEAR_BUTTON, click_func: () => this.clearLog() })

      createWidget(widget.TEXT, { ...Styles.LOG_HEADER_STYLE, text: 'Protokoll (neueste oben)' })
      createWidget(widget.FILL_RECT, Styles.LOG_CARD_BG)
      this.state.widgets.log = createWidget(widget.TEXT, { ...Styles.LOG_TEXT_STYLE, text: '' })
      createWidget(widget.FILL_RECT, Styles.BOTTOM_SPACER_STYLE)

      this.render('Bereit.')

      // Protokoll alle 2 s neu einlesen, solange die Seite offen ist.
      try {
        this.refreshTimer = setIntervalFn(() => this.render(), REFRESH_MS)
      } catch (e) {
        this.refreshTimer = null
      }
    },

    render(message) {
      if (message) {
        this.statusMessage = message
      }
      const config = readAutoSyncConfig()
      const daily = config.morningAlarmId || config.eveningAlarmId
      const logError = readLogWriteError()
      const lines = [
        this.statusMessage,
        readProbeText(),
        ...(logError ? [`Log-Fehler: ${logError}`] : []),
        daily
          ? `Täglich AN: ${timeLabel(config.morningHour, config.morningMinute)} + ${timeLabel(
              config.eveningHour,
              config.eveningMinute,
            )}`
          : `Täglich AUS (Morgen ${timeLabel(config.morningHour, config.morningMinute)})`,
      ]
      if (this.state.widgets.status) {
        this.state.widgets.status.setProperty(prop.TEXT, lines.join('\n'))
      }
      if (this.state.widgets.log) {
        this.state.widgets.log.setProperty(prop.TEXT, formatLog(readRunLog()))
      }
    },

    // Test 1: Dienst einmal starten (fragt beim ersten Mal nach der Hintergrund-Erlaubnis).
    startNow() {
      this.render('Starte Dienst ...')
      appendRunLog({ at: nowLocalLabel(), trigger: 'seite', result: 'requested', detail: 'Knopf 1 gedrueckt' }, LOG_SOURCES.PAGE)
      this.service.start({ trigger: SYNC_TRIGGERS.SERVICE_START }, (info) => {
        let infoText = ''
        try {
          infoText = JSON.stringify(info && info.error ? { error: String(info.error.message || info.error) } : info)
        } catch (e) {
          infoText = String(info)
        }
        appendRunLog({
          at: nowLocalLabel(),
          trigger: 'seite',
          result: info && info.error ? 'start_error' : 'start_cb',
          detail: String(infoText).slice(0, 40),
        }, LOG_SOURCES.PAGE)
        if (info && info.error) {
          this.render(`Start fehlgeschlagen: ${info.error.message || info.error}`)
          return
        }
        this.render('Dienst laeuft, Ergebnis erscheint im Protokoll (bis 45 s).')
      })
    },

    // Test 2: Weckalarm in 2 Minuten. Danach Seite verlassen und Uhr sperren.
    scheduleAlarmTest() {
      const config = readAutoSyncConfig()
      cancelAlarmSafe(config.testAlarmId)
      let id = 0
      try {
        id = alarm.set({
          url: AUTO_SYNC_SERVICE_PATH,
          delay: ALARM_TEST_DELAY_SEC,
          store: false,
          param: `trigger=${SYNC_TRIGGERS.ALARM_TEST}`,
        })
      } catch (e) {
        id = 0
      }
      writeAutoSyncConfig({ ...config, testAlarmId: id })
      this.render(
        id
          ? 'Alarm gesetzt. Jetzt App verlassen, Uhr sperren, in 3 Min wiederkommen.'
          : 'Alarm konnte nicht gesetzt werden.',
      )
    },

    // Test 3: taegliche Alarme an/aus.
    toggleDaily() {
      const config = readAutoSyncConfig()
      if (config.morningAlarmId || config.eveningAlarmId) {
        cancelAlarmSafe(config.morningAlarmId)
        cancelAlarmSafe(config.eveningAlarmId)
        writeAutoSyncConfig({ ...config, morningAlarmId: 0, eveningAlarmId: 0 })
        this.render('Tägliche Syncs ausgeschaltet.')
        return
      }
      cancelAllAppAlarms()
      const morningAlarmId = setDailyAlarm(config.morningHour, config.morningMinute, SYNC_TRIGGERS.ALARM_MORNING)
      const eveningAlarmId = setDailyAlarm(config.eveningHour, config.eveningMinute, SYNC_TRIGGERS.ALARM_EVENING)
      if (!morningAlarmId || !eveningAlarmId) {
        cancelAlarmSafe(morningAlarmId)
        cancelAlarmSafe(eveningAlarmId)
        writeAutoSyncConfig({ ...config, morningAlarmId: 0, eveningAlarmId: 0, testAlarmId: 0 })
        this.render('Alarm konnte nicht gesetzt werden. Täglich bleibt AUS.')
        return
      }
      writeAutoSyncConfig({ ...config, morningAlarmId, eveningAlarmId, testAlarmId: 0 })
      this.render('Tägliche Syncs eingeschaltet.')
    },

    cycleMorningTime() {
      const config = readAutoSyncConfig()
      const index = MORNING_OPTIONS.findIndex(
        ([h, m]) => h === config.morningHour && m === config.morningMinute,
      )
      const next = MORNING_OPTIONS[(index + 1) % MORNING_OPTIONS.length]
      const updated = { ...config, morningHour: next[0], morningMinute: next[1] }
      if (config.morningAlarmId) {
        cancelAlarmSafe(config.morningAlarmId)
        updated.morningAlarmId = setDailyAlarm(next[0], next[1], SYNC_TRIGGERS.ALARM_MORNING)
        if (!updated.morningAlarmId) {
          cancelAlarmSafe(config.eveningAlarmId)
          updated.eveningAlarmId = 0
          writeAutoSyncConfig(updated)
          this.render('Alarm fehlgeschlagen. Täglich ist jetzt AUS.')
          return
        }
      }
      writeAutoSyncConfig(updated)
      this.render(`Morgenzeit: ${timeLabel(next[0], next[1])}`)
    },

    clearLog() {
      clearRunLog()
      this.render('Protokoll geleert.')
    },

    onDestroy() {
      try {
        if (this.refreshTimer) {
          clearIntervalFn(this.refreshTimer)
          this.refreshTimer = null
        }
      } catch (e) {
        // ignorieren
      }
    },
  }),
)
