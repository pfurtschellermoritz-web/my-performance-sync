import { createClient } from 'npm:@supabase/supabase-js@2'
import { normalizeSnapshotToDailyMetrics } from './normalize.ts'

const MAX_PAYLOAD_BYTES = 262_144 // 256 KB
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ALLOWED_METRIC_KEYS = [
  'heartRate',
  'steps',
  'calories',
  'sleep',
  'stress',
  'spo2',
  'workoutStatus',
]

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-sync-token, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
    },
  })
}

function constantTimeEquals(a: string, b: string): boolean {
  const encoder = new TextEncoder()
  const bytesA = encoder.encode(a)
  const bytesB = encoder.encode(b)

  let diff = bytesA.length ^ bytesB.length
  const maxLen = Math.max(bytesA.length, bytesB.length)

  for (let i = 0; i < maxLen; i++) {
    const byteA = i < bytesA.length ? bytesA[i] : 0
    const byteB = i < bytesB.length ? bytesB[i] : 0
    diff |= byteA ^ byteB
  }

  return diff === 0
}

function extractSyncToken(req: Request): string {
  const authHeader = req.headers.get('authorization') || ''
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearerToken = authHeader.slice(7).trim()
    if (bearerToken.length > 0) {
      return bearerToken
    }
  }

  const customHeader = req.headers.get('x-sync-token') || ''
  return customHeader.trim()
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function resolveRecordedAt(capturedAt: unknown): string {
  if (isPlainObject(capturedAt) && typeof capturedAt.timestampMs === 'number') {
    const ts = capturedAt.timestampMs
    // Accept plausible timestamps between 2020-01-01 and 2100-01-01
    if (Number.isFinite(ts) && ts >= 1_577_836_800_000 && ts <= 4_102_444_800_000) {
      return new Date(ts).toISOString()
    }
  }
  return new Date().toISOString()
}

function resolveSource(payload: Record<string, unknown>): string {
  if (typeof payload.source === 'string' && payload.source.trim().length > 0) {
    return payload.source.trim().slice(0, 100)
  }

  if (isPlainObject(payload.device) && typeof payload.device.deviceName === 'string') {
    const name = payload.device.deviceName.trim()
    if (name.length > 0) {
      return `zepp-os:${name}`.slice(0, 100)
    }
  }

  return 'zepp-os:amazfit-balance-2'
}

function validateSnapshotPayload(
  body: unknown,
): { valid: true; schemaVersion: string; recordedAt: string; source: string; payload: Record<string, unknown> } | { valid: false; message: string } {
  if (!isPlainObject(body)) {
    return { valid: false, message: 'JSON-Body muss ein Objekt sein.' }
  }

  if (typeof body.schemaVersion !== 'string' || body.schemaVersion.trim().length === 0) {
    return { valid: false, message: 'Feld "schemaVersion" fehlt oder ist ungueltig.' }
  }

  if (!isPlainObject(body.metrics)) {
    return { valid: false, message: 'Feld "metrics" fehlt oder ist kein Objekt.' }
  }

  const hasKnownMetric = ALLOWED_METRIC_KEYS.some((key) => key in (body.metrics as Record<string, unknown>))
  if (!hasKnownMetric) {
    return { valid: false, message: 'Feld "metrics" enthaelt keine erkannten Gesundheitsdaten.' }
  }

  return {
    valid: true,
    schemaVersion: body.schemaVersion.trim().slice(0, 32),
    recordedAt: resolveRecordedAt(body.capturedAt),
    source: resolveSource(body),
    payload: body,
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  }

  if (req.method !== 'POST') {
    return jsonResponse(
      { ok: false, error: 'method_not_allowed', message: 'Nur POST-Anfragen sind erlaubt.' },
      405,
    )
  }

  const expectedToken = (Deno.env.get('SYNC_API_TOKEN') || '').trim()
  if (expectedToken.length === 0) {
    console.error('[sync-health-snapshot] SYNC_API_TOKEN ist nicht als Secret konfiguriert.')
    return jsonResponse(
      { ok: false, error: 'server_misconfigured', message: 'Sync-Token ist serverseitig nicht konfiguriert.' },
      500,
    )
  }

  const providedToken = extractSyncToken(req)
  if (providedToken.length === 0 || !constantTimeEquals(providedToken, expectedToken)) {
    return jsonResponse(
      { ok: false, error: 'unauthorized', message: 'Fehlender oder ungueltiger Sync-Token.' },
      401,
    )
  }

  const rawBody = await req.text()
  const byteLength = new TextEncoder().encode(rawBody).byteLength
  if (byteLength === 0) {
    return jsonResponse(
      { ok: false, error: 'empty_body', message: 'Leerer Request-Body.' },
      400,
    )
  }
  if (byteLength > MAX_PAYLOAD_BYTES) {
    return jsonResponse(
      { ok: false, error: 'payload_too_large', message: 'Datenpaket ueberschreitet das Limit von 256 KB.' },
      413,
    )
  }

  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(rawBody)
  } catch {
    return jsonResponse(
      { ok: false, error: 'invalid_json', message: 'Request-Body ist kein gueltiges JSON.' },
      400,
    )
  }

  const validation = validateSnapshotPayload(parsedBody)
  if (!validation.valid) {
    return jsonResponse(
      { ok: false, error: 'validation_error', message: validation.message },
      400,
    )
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim()
  // Bevorzugt optionalen benutzerdefinierten Secret-Override (z. B. neuer sb_secret_-Key),
  // faellt standardmaessig auf den von Supabase automatisch injizierten SUPABASE_SERVICE_ROLE_KEY zurueck.
  const serviceRoleKey = (
    Deno.env.get('SERVICE_ROLE_KEY') ||
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
    ''
  ).trim()

  if (!supabaseUrl || !serviceRoleKey) {
    console.error(
      '[sync-health-snapshot] SUPABASE_URL oder SUPABASE_SERVICE_ROLE_KEY/SERVICE_ROLE_KEY fehlt.',
    )
    return jsonResponse(
      { ok: false, error: 'server_misconfigured', message: 'Supabase-Umgebungsvariablen fehlen.' },
      500,
    )
  }

  // Isolierter Admin-Client ohne Weiterleitung von Request-Headern (kein Anon-Key, kein User-JWT)
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    db: {
      schema: 'public',
    },
  })

  const { data, error } = await supabase
    .from('health_snapshots')
    .insert({
      recorded_at: validation.recordedAt,
      source: validation.source,
      schema_version: validation.schemaVersion,
      payload: validation.payload,
    })
    .select('id, recorded_at, created_at')
    .single()

  if (error) {
    console.error('[sync-health-snapshot] Datenbankfehler beim Speichern:', {
      code: error.code || null,
      message: error.message,
    })
    return jsonResponse(
      { ok: false, error: 'database_error', message: 'Speichern in health_snapshots fehlgeschlagen.' },
      500,
    )
  }

  // Phase 3: Automatische Normalisierung & Upsert in public.daily_health_metrics
  // Hinweis: Rohdaten in public.health_snapshots sind bereits sicher archiviert.
  const defaultUserId = (Deno.env.get('SYNC_DEFAULT_USER_ID') || '').trim()
  const defaultTimezone = (Deno.env.get('SYNC_TIMEZONE') || 'Europe/Vienna').trim() || 'Europe/Vienna'

  let dailyMetricsUpdated = false
  let dailyMetricsStatus = 'user_id_not_configured'
  let dailyMetricsId: string | null = null
  let metricDate: string | null = null

  if (defaultUserId.length > 0) {
    if (!UUID_REGEX.test(defaultUserId)) {
      console.error('[sync-health-snapshot] SYNC_DEFAULT_USER_ID hat kein gueltiges UUID-Format.')
      dailyMetricsStatus = 'invalid_user_id'
    } else {
      let rpcParams: ReturnType<typeof normalizeSnapshotToDailyMetrics> | null = null
      try {
        rpcParams = normalizeSnapshotToDailyMetrics({
          userId: defaultUserId,
          snapshotId: data.id,
          recordedAtIso: data.recorded_at,
          timezone: defaultTimezone,
          payload: validation.payload,
          dataSource: 'zepp_os',
        })
        metricDate = rpcParams.p_metric_date
      } catch (normError) {
        const message =
          normError instanceof Error ? normError.message : String(normError)
        console.error('[sync-health-snapshot] Fehler bei der Normalisierung:', {
          snapshotId: data.id,
          message,
        })
        dailyMetricsStatus = 'normalization_failed'
      }

      if (rpcParams) {
        try {
          const { data: dailyData, error: dailyError } = await supabase.rpc(
            'upsert_daily_health_metrics',
            rpcParams,
          )

          if (dailyError) {
            console.error('[sync-health-snapshot] Fehler bei upsert_daily_health_metrics:', {
              snapshotId: data.id,
              metricDate,
              code: dailyError.code || null,
              message: dailyError.message,
            })
            dailyMetricsStatus = 'upsert_failed'
          } else {
            dailyMetricsUpdated = true
            dailyMetricsStatus = 'updated'
            const dailyRow = Array.isArray(dailyData) ? dailyData[0] : dailyData
            dailyMetricsId =
              dailyRow && typeof dailyRow === 'object' && 'id' in dailyRow
                ? String((dailyRow as { id: unknown }).id)
                : null
          }
        } catch (rpcException) {
          const message =
            rpcException instanceof Error ? rpcException.message : String(rpcException)
          console.error('[sync-health-snapshot] Ausnahme bei upsert_daily_health_metrics:', {
            snapshotId: data.id,
            metricDate,
            message,
          })
          dailyMetricsStatus = 'upsert_failed'
        }
      }
    }
  } else {
    console.warn(
      '[sync-health-snapshot] SYNC_DEFAULT_USER_ID ist nicht gesetzt; daily_health_metrics uebersprungen.',
    )
  }

  return jsonResponse(
    {
      ok: true,
      id: data.id,
      recorded_at: data.recorded_at,
      created_at: data.created_at,
      metric_date: metricDate,
      daily_metrics_id: dailyMetricsId,
      daily_metrics_updated: dailyMetricsUpdated,
      daily_metrics_status: dailyMetricsStatus,
    },
    201,
  )
})
