export const SCHEMA_VERSION = '1.0.0'

export const RPC_METHODS = {
  PING: 'PING',
  GET_SYNC_STATUS: 'GET_SYNC_STATUS',
  SYNC_HEALTH_SNAPSHOT: 'SYNC_HEALTH_SNAPSHOT',
}

export const SETTINGS_KEYS = {
  BACKEND_URL: 'mps_backend_url',
  SYNC_TOKEN: 'mps_sync_token',
  LAST_UPLOAD_AT: 'mps_last_upload_at',
  LAST_UPLOAD_STATUS: 'mps_last_upload_status',
  LAST_UPLOAD_ERROR: 'mps_last_upload_error',
  LAST_UPLOAD_ID: 'mps_last_upload_id',
}

// Hintergrund-Sync (Testversion, Schritt 1)
export const AUTO_SYNC_SERVICE_PATH = 'app-service/auto_sync'

export const SYNC_TRIGGERS = {
  MANUAL: 'manual',
  SERVICE_START: 'service_start',
  ALARM_TEST: 'alarm_test',
  ALARM_MORNING: 'alarm_morning',
  ALARM_EVENING: 'alarm_evening',
}

export const BACKEND_STATUS = {
  IDLE: 'idle',
  UPLOADED: 'uploaded',
  MISSING_CONFIG: 'missing_config',
  INVALID_URL: 'invalid_url',
  NETWORK_ERROR: 'network_error',
  HTTP_ERROR: 'http_error',
}

