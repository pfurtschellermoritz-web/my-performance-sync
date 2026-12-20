// Kleiner Datei-Speicher fuer den Hintergrund-Sync (Testversion).
// Bewusst @zos/fs statt @zos/storage: Laut Zepp-OS-Doku duerfen
// App Services nur eine begrenzte API-Liste nutzen, @zos/fs gehoert dazu.
import { readFileSync, writeFileSync } from '@zos/fs'
import { localStorage } from '@zos/storage'

const CONFIG_FILE = 'auto_sync_config.json'
const MAX_LOG_ENTRIES = 20

function readJson(path, fallback) {
  try {
    const text = readFileSync({ path, options: { encoding: 'utf8' } })
    if (typeof text !== 'string' || text.length === 0) {
      return fallback
    }
    const parsed = JSON.parse(text)
    return parsed === null || parsed === undefined ? fallback : parsed
  } catch (e) {
    return fallback
  }
}

function writeJson(path, value) {
  try {
    writeFileSync({ path, data: JSON.stringify(value), options: { encoding: 'utf8' } })
    return true
  } catch (e) {
    console.log('[MyPerformanceSync] writeJson error:', path)
    try {
      localStorage.setItem('log_write_error', `${path}: ${String((e && e.message) || e).slice(0, 30)}`)
    } catch (e2) {
      // ignorieren
    }
    return false
  }
}

// Getrennte Protokolldateien je Schreiber: Dienst und Seite laufen getrennt
// und duerfen sich nicht gegenseitig ueberschreiben (Test v3 hat genau das gezeigt).
export const LOG_SOURCES = {
  SERVICE: 'auto_sync_service_log.json',
  PAGE: 'auto_sync_page_log.json',
}

function readLogFile(path) {
  const log = readJson(path, [])
  return Array.isArray(log) ? log : []
}

// entry: { at, trigger, result, detail }; ts wird automatisch ergaenzt
let logSeq = 0

export function appendRunLog(entry, source = LOG_SOURCES.SERVICE) {
  const log = readLogFile(source)
  logSeq += 1
  // ts mit Zaehler, damit Eintraege aus derselben Millisekunde in Reihenfolge bleiben
  log.unshift({ ...entry, ts: Date.now() + logSeq / 1000 })
  return writeJson(source, log.slice(0, MAX_LOG_ENTRIES))
}

// Beide Protokolle zusammengefuehrt, neueste zuerst.
export function readRunLog() {
  const merged = readLogFile(LOG_SOURCES.SERVICE).concat(readLogFile(LOG_SOURCES.PAGE))
  return merged.sort((a, b) => (b.ts || 0) - (a.ts || 0))
}

export function readLogWriteError() {
  try {
    return localStorage.getItem('log_write_error', '') || ''
  } catch (e) {
    return ''
  }
}

export function clearRunLog() {
  try {
    localStorage.setItem('log_write_error', '')
  } catch (e) {
    // ignorieren
  }
  const a = writeJson(LOG_SOURCES.SERVICE, [])
  const b = writeJson(LOG_SOURCES.PAGE, [])
  return a && b
}

const DEFAULT_CONFIG = {
  morningHour: 7,
  morningMinute: 30,
  eveningHour: 23,
  eveningMinute: 30,
  morningAlarmId: 0,
  eveningAlarmId: 0,
  testAlarmId: 0,
}

export function readAutoSyncConfig() {
  const stored = readJson(CONFIG_FILE, {})
  return { ...DEFAULT_CONFIG, ...(stored && typeof stored === 'object' ? stored : {}) }
}

export function writeAutoSyncConfig(config) {
  return writeJson(CONFIG_FILE, config)
}

function pad2(num) {
  return num < 10 ? `0${num}` : `${num}`
}

export function nowLocalLabel() {
  const d = new Date()
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}. ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}
