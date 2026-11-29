import { BACKEND_STATUS, SETTINGS_KEYS } from '../shared/protocol'

function readString(storage, key) {
  const raw = storage.getItem(key)
  if (typeof raw !== 'string') {
    return ''
  }
  const trimmed = raw.trim()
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
}

function maskToken(token) {
  if (!token) {
    return 'Nicht gesetzt'
  }
  if (token.length <= 4) {
    return 'Konfiguriert (****)'
  }
  return `Konfiguriert (****${token.slice(-4)})`
}

function formatStatusLabel(status) {
  switch (status) {
    case BACKEND_STATUS.UPLOADED:
      return 'Erfolgreich hochgeladen'
    case BACKEND_STATUS.MISSING_CONFIG:
      return 'Zugangsdaten fehlen'
    case BACKEND_STATUS.INVALID_URL:
      return 'Ungueltige Server-URL (nur https://)'
    case BACKEND_STATUS.NETWORK_ERROR:
      return 'Netzwerkfehler beim Upload'
    case BACKEND_STATUS.HTTP_ERROR:
      return 'HTTP-Fehler vom Backend'
    default:
      return 'Noch kein Backend-Upload'
  }
}

function formatTimestamp(isoString) {
  if (!isoString) {
    return 'Noch kein erfolgreicher Upload'
  }
  try {
    const date = new Date(isoString)
    if (Number.isNaN(date.getTime())) {
      return isoString
    }
    const pad = (n) => (n < 10 ? `0${n}` : `${n}`)
    return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(
      date.getHours(),
    )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  } catch (e) {
    return isoString
  }
}

function isValidHttpsUrl(url) {
  return /^https:\/\/[^\s/$.?#].[^\s]*$/i.test(url)
}

AppSettingsPage({
  build(props) {
    const storage = props.settingsStorage
    const backendUrl = readString(storage, SETTINGS_KEYS.BACKEND_URL)
    const syncToken = readString(storage, SETTINGS_KEYS.SYNC_TOKEN)
    const lastUploadAt = readString(storage, SETTINGS_KEYS.LAST_UPLOAD_AT)
    const lastUploadStatus = readString(storage, SETTINGS_KEYS.LAST_UPLOAD_STATUS)
    const lastUploadError = readString(storage, SETTINGS_KEYS.LAST_UPLOAD_ERROR)

    const urlConfigured = backendUrl.length > 0
    const urlValid = urlConfigured && isValidHttpsUrl(backendUrl)
    const tokenConfigured = syncToken.length > 0

    let configSummary = 'Nicht vollstaendig konfiguriert'
    if (urlValid && tokenConfigured) {
      configSummary = 'Bereit fuer HTTPS-Upload'
    } else if (urlConfigured && !urlValid) {
      configSummary = 'URL ungueltig: bitte mit https:// beginnen'
    }

    return View(
      {
        style: {
          padding: '16px',
          backgroundColor: '#f5f6f8',
          minHeight: '100%',
        },
      },
      [
        Section(
          {
            style: {
              backgroundColor: '#ffffff',
              borderRadius: '12px',
              padding: '14px',
              marginBottom: '14px',
            },
          },
          [
            Text(
              {
                bold: true,
                style: {
                  fontSize: '18px',
                  color: '#111827',
                  marginBottom: '6px',
                },
              },
              'My Performance Sync',
            ),
            Text(
              {
                style: {
                  fontSize: '13px',
                  color: '#4b5563',
                  marginBottom: '10px',
                },
              },
              'Konfiguration der sicheren HTTPS-Verbindung zur Supabase Edge Function (Projekt: my-performance).',
            ),
            Text(
              {
                style: {
                  fontSize: '13px',
                  color: urlValid && tokenConfigured ? '#15803d' : '#b45309',
                  marginBottom: '6px',
                },
              },
              `Konfiguration: ${configSummary}`,
            ),
            Text(
              {
                style: {
                  fontSize: '13px',
                  color: '#374151',
                  marginBottom: '4px',
                },
              },
              `Sync-Token: ${maskToken(syncToken)}`,
            ),
            Text(
              {
                style: {
                  fontSize: '13px',
                  color: '#374151',
                  marginBottom: '4px',
                },
              },
              `Letzter Upload: ${formatTimestamp(lastUploadAt)}`,
            ),
            Text(
              {
                style: {
                  fontSize: '13px',
                  color: '#374151',
                  marginBottom: lastUploadError ? '4px' : '0px',
                },
              },
              `Letzter Status: ${formatStatusLabel(lastUploadStatus)}`,
            ),
            ...(lastUploadError
              ? [
                  Text(
                    {
                      style: {
                        fontSize: '12px',
                        color: '#b91c1c',
                      },
                    },
                    `Letzter Fehler: ${lastUploadError}`,
                  ),
                ]
              : []),
          ],
        ),

        Section(
          {
            style: {
              backgroundColor: '#ffffff',
              borderRadius: '12px',
              padding: '14px',
              marginBottom: '14px',
            },
          },
          [
            Text(
              {
                bold: true,
                style: {
                  fontSize: '15px',
                  color: '#111827',
                  marginBottom: '6px',
                },
              },
              'Backend-Zugangsdaten',
            ),
            Text(
              {
                style: {
                  fontSize: '12px',
                  color: '#6b7280',
                  marginBottom: '12px',
                },
              },
              'Tippe auf ein Feld, um den Wert ueber den Eingabedialog der Zepp-App einzugeben.',
            ),

            Text(
              {
                bold: true,
                style: {
                  fontSize: '13px',
                  color: '#374151',
                  marginBottom: '6px',
                },
              },
              'Server-URL (HTTPS Edge Function)',
            ),
            View(
              {
                style: {
                  border: urlConfigured && !urlValid ? '1px solid #dc2626' : '1px solid #cbd5e1',
                  borderRadius: '8px',
                  backgroundColor: '#f8fafc',
                  padding: '10px 12px',
                  marginBottom: '14px',
                },
              },
              [
                TextInput({
                  label: urlConfigured
                    ? 'Server-URL aendern (tippen)'
                    : 'Tippen: https://<projekt-ref>.supabase.co/functions/v1/sync-health-snapshot',
                  placeholder: 'https://<projekt-ref>.supabase.co/functions/v1/sync-health-snapshot',
                  value: backendUrl,
                  settingsKey: SETTINGS_KEYS.BACKEND_URL,
                  rows: 1,
                  onChange: (value) => {
                    const cleaned = typeof value === 'string' ? value.trim() : ''
                    storage.setItem(SETTINGS_KEYS.BACKEND_URL, cleaned)
                  },
                  labelStyle: {
                    display: 'block',
                    width: '100%',
                    fontSize: '14px',
                    color: urlConfigured ? '#1d4ed8' : '#6b7280',
                    lineHeight: '20px',
                  },
                  subStyle: {
                    display: 'block',
                    width: '100%',
                    color: '#111827',
                    fontSize: '13px',
                    marginTop: '6px',
                    wordBreak: 'break-all',
                  },
                }),
              ],
            ),

            Text(
              {
                bold: true,
                style: {
                  fontSize: '13px',
                  color: '#374151',
                  marginBottom: '6px',
                },
              },
              'Persoenlicher Sync-Token',
            ),
            View(
              {
                style: {
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  backgroundColor: '#f8fafc',
                  padding: '10px 12px',
                  marginBottom: '14px',
                },
              },
              [
                TextInput({
                  label: tokenConfigured
                    ? `Sync-Token aendern (${maskToken(syncToken)})`
                    : 'Tippen, um persoenlichen Sync-Token einzugeben',
                  placeholder: 'Persoenlichen Sync-Token eingeben',
                  value: syncToken,
                  settingsKey: SETTINGS_KEYS.SYNC_TOKEN,
                  rows: 1,
                  onChange: (value) => {
                    const cleaned = typeof value === 'string' ? value.trim() : ''
                    storage.setItem(SETTINGS_KEYS.SYNC_TOKEN, cleaned)
                  },
                  labelStyle: {
                    display: 'block',
                    width: '100%',
                    fontSize: '14px',
                    color: tokenConfigured ? '#1d4ed8' : '#6b7280',
                    lineHeight: '20px',
                  },
                  subStyle: {
                    display: 'none',
                  },
                }),
              ],
            ),

            Button({
              label: 'Gespeicherte Zugangsdaten loeschen',
              style: {
                marginTop: '4px',
                backgroundColor: '#fee2e2',
                color: '#991b1b',
                borderRadius: '8px',
                fontSize: '13px',
              },
              onClick: () => {
                storage.removeItem(SETTINGS_KEYS.BACKEND_URL)
                storage.removeItem(SETTINGS_KEYS.SYNC_TOKEN)
              },
            }),
          ],
        ),

        Section(
          {
            style: {
              backgroundColor: '#ffffff',
              borderRadius: '12px',
              padding: '14px',
            },
          },
          [
            Text(
              {
                bold: true,
                style: {
                  fontSize: '14px',
                  color: '#111827',
                  marginBottom: '6px',
                },
              },
              'Hinweise',
            ),
            Text(
              {
                style: {
                  fontSize: '12px',
                  color: '#4b5563',
                },
              },
              '• Nur verschluesselte https://-Adressen werden akzeptiert.\n• Ohne eingetragene Zugangsdaten bleibt der Watch-zu-iPhone-Transfer weiter nutzbar.\n• HRV wird von Zepp OS API 4.0 nicht offiziell bereitgestellt; Trainingsdetails folgen spaeter ueber Strava.',
            ),
          ],
        ),
      ],
    )
  },
})
