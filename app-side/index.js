import { BaseSideService, settingsLib } from '@zeppos/zml/base-side'
import { BACKEND_STATUS, RPC_METHODS, SCHEMA_VERSION, SETTINGS_KEYS } from '../shared/protocol'

const FETCH_TIMEOUT_MS = 15000

function countAvailableMetrics(metrics) {
  if (!metrics || typeof metrics !== 'object') {
    return { available: 0, total: 0, names: [] }
  }

  const keys = Object.keys(metrics)
  const availableNames = []

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    if (metrics[key] && metrics[key].available === true) {
      availableNames.push(key)
    }
  }

  return {
    available: availableNames.length,
    total: keys.length,
    names: availableNames,
  }
}

function formatIsoNow() {
  try {
    return new Date().toISOString()
  } catch (e) {
    return String(Date.now())
  }
}

function readStoredString(key) {
  try {
    const val = settingsLib.getItem(key)
    if (typeof val !== 'string') {
      return ''
    }
    const trimmed = val.trim()
    if (trimmed.length >= 2 && trimmed[0] === '"' && trimmed[trimmed.length - 1] === '"') {
      try {
        const parsed = JSON.parse(trimmed)
        if (typeof parsed === 'string') {
          return parsed.trim()
        }
      } catch (e) {
        // Keep trimmed raw string
      }
    }
    return trimmed
  } catch (e) {
    return ''
  }
}

function writeStoredString(key, value) {
  try {
    settingsLib.setItem(key, value === null || value === undefined ? '' : String(value))
  } catch (e) {
    console.log('[MyPerformanceSync][AppSide] settingsLib.setItem error:', key)
  }
}

function isValidHttpsUrl(url) {
  return /^https:\/\/[^\s/$.?#].[^\s]*$/i.test(url)
}

function parseResponseBody(body) {
  if (body === null || body === undefined) {
    return null
  }
  if (typeof body === 'string') {
    try {
      return JSON.parse(body)
    } catch (e) {
      return { raw: body }
    }
  }
  return body
}

function mapHttpErrorMessage(status, parsedBody) {
  const serverMsg =
    parsedBody && typeof parsedBody === 'object' && typeof parsedBody.message === 'string'
      ? parsedBody.message
      : ''

  if (status === 401 || status === 403) {
    return `HTTP ${status}: Sync-Token ungueltig oder abgelehnt`
  }
  if (status === 404) {
    return 'HTTP 404: Server-URL / Edge Function nicht gefunden'
  }
  if (status === 400) {
    return serverMsg ? `HTTP 400: ${serverMsg}` : 'HTTP 400: Datenpaket wurde abgelehnt'
  }
  if (status === 413) {
    return 'HTTP 413: Datenpaket zu gross'
  }
  if (status >= 500) {
    return serverMsg ? `HTTP ${status}: ${serverMsg}` : `HTTP ${status}: Serverfehler im Backend`
  }
  return serverMsg ? `HTTP ${status}: ${serverMsg}` : `HTTP-Fehler ${status}`
}

AppSideService(
  BaseSideService({
    state: {
      lastSnapshot: null,
      lastReceivedAt: null,
      receivedCount: 0,
    },

    onInit() {
      console.log('[MyPerformanceSync][AppSide] onInit')
    },

    onRun() {
      console.log('[MyPerformanceSync][AppSide] onRun')
    },

    onSettingsChange(change) {
      // Never log token values
      console.log('[MyPerformanceSync][AppSide] Einstellung geaendert:', change && change.key)
    },

    getBackendConfigState() {
      const url = readStoredString(SETTINGS_KEYS.BACKEND_URL)
      const token = readStoredString(SETTINGS_KEYS.SYNC_TOKEN)

      if (!url && !token) {
        return {
          valid: false,
          status: BACKEND_STATUS.MISSING_CONFIG,
          message: 'Server-URL und Sync-Token in Zepp-App-Einstellungen hinterlegen',
          url: '',
          token: '',
        }
      }

      if (!url) {
        return {
          valid: false,
          status: BACKEND_STATUS.MISSING_CONFIG,
          message: 'Server-URL fehlt in Zepp-App-Einstellungen',
          url: '',
          token,
        }
      }

      if (!isValidHttpsUrl(url)) {
        return {
          valid: false,
          status: BACKEND_STATUS.INVALID_URL,
          message: 'Server-URL muss mit https:// beginnen',
          url,
          token,
        }
      }

      if (!token) {
        return {
          valid: false,
          status: BACKEND_STATUS.MISSING_CONFIG,
          message: 'Sync-Token fehlt in Zepp-App-Einstellungen',
          url,
          token: '',
        }
      }

      return {
        valid: true,
        status: BACKEND_STATUS.IDLE,
        message: 'Backend konfiguriert',
        url,
        token,
      }
    },

    getPersistedSyncMeta() {
      const configState = this.getBackendConfigState()
      return {
        backendConfigured: configState.valid,
        backendConfigStatus: configState.status,
        backendConfigMessage: configState.message,
        lastUploadAt: readStoredString(SETTINGS_KEYS.LAST_UPLOAD_AT) || null,
        lastUploadStatus: readStoredString(SETTINGS_KEYS.LAST_UPLOAD_STATUS) || BACKEND_STATUS.IDLE,
        lastUploadError: readStoredString(SETTINGS_KEYS.LAST_UPLOAD_ERROR) || null,
        lastUploadId: readStoredString(SETTINGS_KEYS.LAST_UPLOAD_ID) || null,
      }
    },

    persistUploadOutcome({ status, errorMessage, uploadedAt, snapshotId }) {
      writeStoredString(SETTINGS_KEYS.LAST_UPLOAD_STATUS, status || BACKEND_STATUS.IDLE)
      writeStoredString(SETTINGS_KEYS.LAST_UPLOAD_ERROR, errorMessage || '')

      if (uploadedAt) {
        writeStoredString(SETTINGS_KEYS.LAST_UPLOAD_AT, uploadedAt)
      }
      if (snapshotId) {
        writeStoredString(SETTINGS_KEYS.LAST_UPLOAD_ID, snapshotId)
      }
    },

    async uploadSnapshotToBackend(snapshot) {
      const config = this.getBackendConfigState()
      if (!config.valid) {
        this.persistUploadOutcome({
          status: config.status,
          errorMessage: config.message,
        })
        return {
          ok: false,
          status: config.status,
          httpStatus: null,
          message: config.message,
        }
      }

      try {
        const response = await this.fetch({
          url: config.url,
          method: 'POST',
          timeout: FETCH_TIMEOUT_MS,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.token}`,
            'x-sync-token': config.token,
          },
          body: JSON.stringify(snapshot),
        })

        const httpStatus = response && typeof response.status === 'number' ? response.status : 0
        const parsedBody = parseResponseBody(response && response.body)

        if (httpStatus >= 200 && httpStatus < 300) {
          const uploadedAt =
            (parsedBody && typeof parsedBody.created_at === 'string' && parsedBody.created_at) ||
            formatIsoNow()
          const snapshotId =
            parsedBody && typeof parsedBody.id === 'string' ? parsedBody.id : null

          this.persistUploadOutcome({
            status: BACKEND_STATUS.UPLOADED,
            errorMessage: '',
            uploadedAt,
            snapshotId,
          })

          console.log(
            '[MyPerformanceSync][AppSide] Backend-Upload erfolgreich:',
            JSON.stringify({ httpStatus, snapshotId, uploadedAt }),
          )

          return {
            ok: true,
            status: BACKEND_STATUS.UPLOADED,
            httpStatus,
            uploadedAt,
            snapshotId,
            message: 'Erfolgreich im Backend gespeichert',
          }
        }

        const httpMessage = mapHttpErrorMessage(httpStatus, parsedBody)
        this.persistUploadOutcome({
          status: BACKEND_STATUS.HTTP_ERROR,
          errorMessage: httpMessage,
        })

        console.log('[MyPerformanceSync][AppSide] Backend HTTP-Fehler:', httpStatus, httpMessage)

        return {
          ok: false,
          status: BACKEND_STATUS.HTTP_ERROR,
          httpStatus,
          message: httpMessage,
        }
      } catch (error) {
        const rawMsg =
          error && error.message ? String(error.message) : 'Netzwerkfehler oder Zeitueberschreitung'
        const networkMessage = `Netzwerkfehler: ${rawMsg}`

        this.persistUploadOutcome({
          status: BACKEND_STATUS.NETWORK_ERROR,
          errorMessage: networkMessage,
        })

        console.log('[MyPerformanceSync][AppSide] Backend Netzwerkfehler:', rawMsg)

        return {
          ok: false,
          status: BACKEND_STATUS.NETWORK_ERROR,
          httpStatus: null,
          message: networkMessage,
        }
      }
    },

    onRequest(req, res) {
      const method = req && req.method
      const params = req && req.params

      console.log('[MyPerformanceSync][AppSide] onRequest:', method)

      if (method === RPC_METHODS.PING) {
        const meta = this.getPersistedSyncMeta()
        res(null, {
          ok: true,
          schemaVersion: SCHEMA_VERSION,
          receivedAt: formatIsoNow(),
          backendConfigured: meta.backendConfigured,
          backendStatus: meta.backendConfigured ? 'ready' : meta.backendConfigStatus,
          backendConfigMessage: meta.backendConfigMessage,
          lastUploadAt: meta.lastUploadAt,
          lastUploadStatus: meta.lastUploadStatus,
          lastUploadError: meta.lastUploadError,
        })
        return
      }

      if (method === RPC_METHODS.GET_SYNC_STATUS) {
        const meta = this.getPersistedSyncMeta()
        res(null, {
          ok: true,
          ...meta,
        })
        return
      }

      if (method === RPC_METHODS.SYNC_HEALTH_SNAPSHOT) {
        if (!params || typeof params !== 'object' || !params.metrics) {
          res('Ungueltiges Datenpaket empfangen', null)
          return
        }

        // Phase 1: Watch-to-iPhone Empfang bleibt immer intakt
        const receivedAt = formatIsoNow()
        const summary = countAvailableMetrics(params.metrics)
        let payloadBytes = 0
        try {
          payloadBytes = JSON.stringify(params).length
        } catch (e) {
          payloadBytes = 0
        }

        this.state.lastSnapshot = params
        this.state.lastReceivedAt = receivedAt
        this.state.receivedCount += 1

        console.log(
          '[MyPerformanceSync][AppSide] Snapshot von Uhr empfangen:',
          JSON.stringify({
            schemaVersion: params.schemaVersion,
            capturedAt: params.capturedAt,
            device: params.device && params.device.deviceName,
            metricsAvailable: summary.available,
            metricsTotal: summary.total,
            payloadBytes,
            receivedAt,
          }),
        )

        // Phase 2: HTTPS-Upload ins Backend (falls konfiguriert)
        this.uploadSnapshotToBackend(params)
          .then((backendResult) => {
            const meta = this.getPersistedSyncMeta()
            res(null, {
              ok: true,
              watchTransferOk: true,
              receivedAt,
              receivedCount: this.state.receivedCount,
              metricsAvailable: summary.available,
              metricsTotal: summary.total,
              payloadBytes,
              backend: backendResult,
              backendStatus: backendResult.status,
              lastUploadAt: meta.lastUploadAt,
            })
          })
          .catch((unexpectedError) => {
            const meta = this.getPersistedSyncMeta()
            const msg =
              unexpectedError && unexpectedError.message
                ? String(unexpectedError.message)
                : 'Unerwarteter Fehler beim Upload'
            res(null, {
              ok: true,
              watchTransferOk: true,
              receivedAt,
              receivedCount: this.state.receivedCount,
              metricsAvailable: summary.available,
              metricsTotal: summary.total,
              payloadBytes,
              backend: {
                ok: false,
                status: BACKEND_STATUS.NETWORK_ERROR,
                httpStatus: null,
                message: msg,
              },
              backendStatus: BACKEND_STATUS.NETWORK_ERROR,
              lastUploadAt: meta.lastUploadAt,
            })
          })
        return
      }

      res(`Unbekannte Methode: ${String(method)}`, null)
    },

    onDestroy() {
      console.log('[MyPerformanceSync][AppSide] onDestroy')
    },
  }),
)


