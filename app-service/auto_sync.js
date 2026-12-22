// Hintergrund-Sync (Testversion, Schritt 1)
// Wird vom Weckalarm (@zos/alarm) oder einmalig von der Testseite gestartet,
// liest die Sensoren und schickt den Snapshot ohne Tippen an die Zepp-App.
// Ob das ohne geoeffnete Seite klappt, ist genau die Frage dieses Tests.
// Bewusst ohne zml-BgService im Dienst: Das Ergebnis landet nur im Protokoll,
// die Testseite liest es regelmaessig neu ein. So haengt der Dienst an moeglichst wenig.
import { BasePage } from '@zeppos/zml/base-page'
import { parse } from '@zeppos/zml/3.0/module/qs/index'
import { exit } from '@zos/app-service'
import { writeFileSync } from '@zos/fs'
import { localStorage } from '@zos/storage'
import * as zosTimer from '@zos/timer'
import { BACKEND_STATUS, RPC_METHODS, SYNC_TRIGGERS } from '../shared/protocol'
import { appendRunLog, nowLocalLabel } from '../shared/auto-sync-store'
import { requestPhone } from '../shared/phone-request'
import { collectHealthSnapshot } from '../utils/health-collector'

// Timer wie in zml selbst aus @zos/timer, mit Rueckfall auf die globalen Funktionen.
const setTimeout = (zosTimer && zosTimer.setTimeout) || globalThis.setTimeout
const clearTimeout = (zosTimer && zosTimer.clearTimeout) || globalThis.clearTimeout

const REQUEST_TIMEOUT_MS = 40000
const WATCHDOG_MS = 45000
// Ein Lauf, der laenger als das ohne Abschluss haengt, gilt als verwaist.
const STALE_RUN_MS = 60000
const MAX_DETAIL_CHARS = 40

function readTrigger(params) {
  if (!params) {
    return SYNC_TRIGGERS.SERVICE_START
  }
  try {
    const parsed = typeof params === 'string' ? parse(params) : params
    if (parsed && typeof parsed.trigger === 'string' && parsed.trigger.length > 0) {
      return parsed.trigger
    }
  } catch (e) {
    // ungueltige Parameter: Standard-Ausloeser verwenden
  }
  return SYNC_TRIGGERS.SERVICE_START
}

function describeError(error) {
  if (!error) return 'unbekannt'
  if (typeof error === 'string') return error
  if (error.message) return String(error.message)
  try {
    return JSON.stringify(error)
  } catch (e) {
    return String(error)
  }
}

function classifyResponse(res) {
  if (!res || !res.ok) {
    return { result: 'no_ack', detail: 'Zepp-App hat nicht bestaetigt' }
  }
  const backend = res.backend || {}
  if (backend.ok && backend.status === BACKEND_STATUS.UPLOADED) {
    return {
      result: 'ok',
      detail: `${res.metricsAvailable}/${res.metricsTotal} Gruppen, HTTP ${backend.httpStatus || 201}`,
    }
  }
  return {
    result: backend.status || 'phone_only',
    detail: backend.message || 'Nur bis zum iPhone gekommen',
  }
}


// --- Diagnose (Test v3): jeder Schritt landet im Protokoll ---
function safeLog(result, detail) {
  try {
    appendRunLog({ at: nowLocalLabel(), trigger: 'diagnose', result, detail: String(detail || '').slice(0, MAX_DETAIL_CHARS) })
  } catch (e) {
    // Protokoll nicht schreibbar: nichts zu tun
  }
}

safeLog('loaded', 'Dienst-Datei geladen')

// Zweiter, unabhaengiger Nachweis, dass der Dienst laeuft: eigene Probe-Datei
// und zusaetzlich localStorage. Die Testseite zeigt beides an.
function writeProbe(step) {
  const stamp = `${nowLocalLabel()} ${step}`
  try {
    writeFileSync({ path: 'svc_probe.txt', data: stamp, options: { encoding: 'utf8' } })
  } catch (e) {
    try {
      localStorage.setItem('svc_probe_fs_error', describeError(e))
    } catch (e2) {
      // ignorieren
    }
  }
  try {
    localStorage.setItem('svc_probe', stamp)
  } catch (e) {
    // ignorieren
  }
  console.log(`[MyPerformanceSync][Service] ${stamp}`)
}

writeProbe('geladen')

const serviceDefinition = {
    onInit(params) {
      safeLog('init', 'onInit erreicht')
      writeProbe('onInit')
      try {
        this.runSync(params)
      } catch (e) {
        safeLog('init_error', describeError(e))
      }
    },

    onEvent(params) {
      this.runSync(params)
    },

    // Jeder Lauf hat einen eigenen Zustand. Test v4 hat gezeigt: Der Dienst bleibt nach exit()
    // weiter aktiv, spaetere Starts und Weckalarme landen in derselben Instanz (onEvent).
    // Deshalb darf ein abgeschlossener Lauf neue Laeufe nicht blockieren.
    runSync(params) {
      const trigger = readTrigger(params)
      const now = Date.now()
      const current = this.currentRun
      if (current && !current.finished && now - current.startedAt < STALE_RUN_MS) {
        appendRunLog({ at: nowLocalLabel(), trigger, result: 'busy', detail: 'Lauf aktiv, ignoriert' })
        return
      }
      const run = { id: now, trigger, startedAt: now, finished: false, watchdog: null }
      this.currentRun = run
      appendRunLog({ at: nowLocalLabel(), trigger, result: 'started', detail: 'Dienst gestartet' })
      writeProbe('gestartet')

      // Sicherheitsnetz: falls weder Antwort noch Timeout kommen, Lauf trotzdem abschliessen.
      try {
        run.watchdog = setTimeout(() => {
          this.finish(run, 'timeout', `Keine Antwort nach ${WATCHDOG_MS / 1000} s`)
        }, WATCHDOG_MS)
      } catch (e) {
        run.watchdog = null
      }

      let snapshot
      try {
        snapshot = collectHealthSnapshot()
        snapshot.syncTrigger = trigger
      } catch (e) {
        this.finish(run, 'sensor_error', describeError(e))
        return
      }

      writeProbe('sende an iPhone')
      requestPhone(
        this,
        { method: RPC_METHODS.SYNC_HEALTH_SNAPSHOT, params: snapshot },
        { totalMs: REQUEST_TIMEOUT_MS },
      ).then(
        (res) => {
          const outcome = classifyResponse(res)
          this.finish(run, outcome.result, outcome.detail)
        },
        (error) => {
          this.finish(run, 'bt_error', describeError(error))
        },
      )
    },

    // Schliesst genau diesen Lauf einmal ab.
    finish(run, result, detail) {
      if (!run || run.finished) {
        return
      }
      run.finished = true
      try {
        if (run.watchdog) {
          clearTimeout(run.watchdog)
          run.watchdog = null
        }
      } catch (e) {
        // ignorieren
      }
      const shortDetail = String(detail || '').slice(0, MAX_DETAIL_CHARS)
      appendRunLog({ at: nowLocalLabel(), trigger: run.trigger, result, detail: shortDetail })
      if (this.currentRun === run) {
        writeProbe(`fertig: ${result}`)
      }
      // Versuch, den Dienst zu beenden, um Akku zu sparen. Bleibt er trotzdem aktiv,
      // ist das unkritisch: der naechste Start wird wieder normal ausgefuehrt.
      // Nur beenden, wenn in der Zwischenzeit kein neuerer Lauf gestartet ist.
      try {
        setTimeout(() => {
          if (this.currentRun !== run || !run.finished) return
          try {
            exit()
          } catch (e) {
            console.log('[MyPerformanceSync][Service] exit error')
          }
        }, 1000)
      } catch (e) {
        if (this.currentRun === run) {
          try {
            exit()
          } catch (e2) {
            console.log('[MyPerformanceSync][Service] exit error')
          }
        }
      }
    },
  }

// zml-Huelle mit Absicherung: Scheitert zml im Dienst, sehen wir das im Protokoll.
let serviceOptions
try {
  serviceOptions = BasePage(serviceDefinition)
  const zmlOnInit = serviceOptions.onInit
  serviceOptions.onInit = function (params) {
    safeLog('zml_init', 'zml startet')
    writeProbe('zml startet')
    let result
    try {
      result = zmlOnInit.call(this, params)
    } catch (e) {
      safeLog('zml_init_error', describeError(e))
      // zml ist gescheitert: unseren Start trotzdem ausfuehren, damit der echte Fehler sichtbar wird.
      try {
        serviceDefinition.onInit.call(this, params)
      } catch (e2) {
        safeLog('init_error', describeError(e2))
      }
    }
    safeLog('zml_state', `request=${typeof this.request} msg=${typeof this.messaging}`)
    return result
  }
} catch (e) {
  safeLog('zml_error', describeError(e))
  serviceOptions = {
    ...serviceDefinition,
    request() {
      return Promise.reject(new Error('zml im Dienst nicht verfuegbar'))
    },
  }
}

AppService(serviceOptions)
