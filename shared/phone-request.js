// Anfrage an die Zepp-App, die immer zu einem Ergebnis kommt.
// Grund: Kann die Uhr ein Bluetooth-Paket nicht absenden, wirft zml in request() sofort einen
// Fehler, statt das Promise abzulehnen. Ohne diese Huelle blieb die Seite dauerhaft "beschaeftigt".
import * as zosTimer from '@zos/timer'

const setTimeoutFn = (zosTimer && zosTimer.setTimeout) || globalThis.setTimeout
const clearTimeoutFn = (zosTimer && zosTimer.clearTimeout) || globalThis.clearTimeout

export const PHONE_ERROR = {
  SEND: 'send',
  HANDSHAKE: 'handshake',
  BLUETOOTH: 'bluetooth',
  SIDE_SERVICE: 'side_service',
  NO_ANSWER: 'no_answer',
  OTHER: 'other',
}

// Nur Fehler, bei denen die Zepp-App das Paket sicher nicht bekommen hat. So entsteht kein doppelter Upload.
// Nach einem Sendefehler haelt zml den alten Handshake noch 5 s offen; vorher waere ein neuer Versuch sinnlos.
const RETRY_DELAY_MS = {
  [PHONE_ERROR.SEND]: 5500,
  [PHONE_ERROR.HANDSHAKE]: 500,
  [PHONE_ERROR.BLUETOOTH]: 2000,
  [PHONE_ERROR.SIDE_SERVICE]: 1500,
}

const MESSAGES = {
  [PHONE_ERROR.SEND]: 'Uhr kann nicht senden. Bluetooth am iPhone aus/an',
  [PHONE_ERROR.HANDSHAKE]: 'Zepp-App antwortet nicht. Am iPhone oeffnen',
  [PHONE_ERROR.BLUETOOTH]: 'Bluetooth zum iPhone getrennt',
  [PHONE_ERROR.SIDE_SERVICE]: 'Sync-Dienst in der Zepp-App laeuft nicht',
  [PHONE_ERROR.NO_ANSWER]: 'Zepp-App verbunden, aber keine Antwort',
}

function errorText(error) {
  if (!error) return ''
  if (typeof error === 'string') return error
  if (error.reason || error.message) return String(error.reason || error.message)
  try {
    return JSON.stringify(error)
  } catch (e) {
    return String(error)
  }
}

export function classifyPhoneError(error) {
  const code = error && typeof error === 'object' ? error.code : undefined
  const text = errorText(error)
  if (/send message error/i.test(text)) return PHONE_ERROR.SEND
  if (code === 1 || /shake timeout/i.test(text)) return PHONE_ERROR.HANDSHAKE
  if (code === 2 || /ble disconnect/i.test(text)) return PHONE_ERROR.BLUETOOTH
  if (code === 3 || /side service is not running/i.test(text)) return PHONE_ERROR.SIDE_SERVICE
  if (code === 4 || /timeout in \d+/i.test(text)) return PHONE_ERROR.NO_ANSWER
  return PHONE_ERROR.OTHER
}

function toPhoneError(kind, error) {
  const result = new Error(MESSAGES[kind] || errorText(error) || 'Unbekannter Fehler')
  result.kind = kind
  return result
}

// So lange wartet zml auf den Handshake. Laeuft ein Versuch laenger, war der Handshake erfolgreich.
const HANDSHAKE_MS = 5500

// Loest mit der Antwort auf oder lehnt spaetestens nach totalMs mit { kind, message } ab.
export function requestPhone(page, payload, { totalMs, onRetry } = {}) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + totalMs
    let settled = false
    let retryTimer = null
    let lastKind = null
    let attemptStartedAt = 0

    const settle = (callback, value) => {
      if (settled) return
      settled = true
      clearTimeoutFn(deadlineTimer)
      if (retryTimer) clearTimeoutFn(retryTimer)
      callback(value)
    }

    const deadlineTimer = setTimeoutFn(() => {
      const inHandshake = Date.now() - attemptStartedAt < HANDSHAKE_MS
      settle(reject, toPhoneError((inHandshake && lastKind) || PHONE_ERROR.NO_ANSWER))
    }, totalMs)

    const onError = (error) => {
      if (settled) return
      const kind = classifyPhoneError(error)
      lastKind = kind
      const delay = RETRY_DELAY_MS[kind]
      if (delay === undefined || Date.now() + delay >= deadline) {
        settle(reject, toPhoneError(kind, error))
        return
      }
      if (onRetry) onRetry(toPhoneError(kind, error))
      retryTimer = setTimeoutFn(attempt, delay)
    }

    const attempt = () => {
      if (settled) return
      retryTimer = null
      attemptStartedAt = Date.now()
      try {
        page
          .request(payload, { timeout: Math.max(1000, deadline - Date.now()) })
          .then((res) => settle(resolve, res), onError)
      } catch (error) {
        onError(error)
      }
    }

    attempt()
  })
}
