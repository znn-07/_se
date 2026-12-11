export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  CWA_API_KEY: string;
}

type TideType = "滿潮" | "乾潮";

interface TideForecastRow {
  station_name: string;
  forecast_time: string;
  tide_type: TideType;
  height_cm: number;
}

interface ObsWeather {
  observed_cm: number | null;
  wind_speed: number | null;
  wind_direction: string | null;
  air_pressure: number | null;
  sea_temp: number | null;
}

interface SyncResult {
  ok: boolean;
  syncedAt: string;
  forecastStations: number;
  forecastRows: number;
  observationStations: number;
  observationRows: number;
  warnings: string[];
}

const CWA_TIDE_FORECAST_URL = "https://opendata.cwa.gov.tw/api/v1/rest/datastore/F-A0021-001";
const CWA_SEA_OBS_URL = "https://opendata.cwa.gov.tw/api/v1/rest/datastore/O-B0075-001";
// Station metadata (names / county / town) for O-B0075-001, which only exposes StationID.
const CWA_SEA_STATION_URL = "https://opendata.cwa.gov.tw/fileapi/v1/opendataapi/O-B0076-001";

// Fallback Kinmen observation station IDs -> forecast-compatible station name.
// Used only when O-B0076-001 metadata is unavailable.
const KINMEN_OBS_FALLBACK: Record<string, string> = {
  "1966": "金門縣金城鎮", // 水頭潮位站
  "1956": "金門縣金湖鎮", // 料羅灣潮位站
  "46787A": "金門縣金湖鎮", // 金門資料浮標
  "4W21": "金門縣金湖鎮", // 料羅灣氣象站
};

export default {
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(syncCwaData(env).then((r) => console.log("scheduled sync", JSON.stringify(r))));
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders() });
      }

      if (pathname === "/api/tide/sync" && request.method === "POST") {
        const result = await syncCwaData(env);
        return json(result);
      }

      if (pathname === "/api/tide/stations" && request.method === "GET") {
        const stations = await getStations(env);
        return json({ stations });
      }

      if (pathname === "/api/tide/summary" && request.method === "GET") {
        const station = url.searchParams.get("station")?.trim();
        const summary = await getSummary(env, station || undefined);
        return json(summary);
      }

      if (pathname === "/api/tide/history" && request.method === "GET") {
        const station = url.searchParams.get("station")?.trim();
        const limit = clampInt(url.searchParams.get("limit"), 72, 1, 240);
        const history = await getHistory(env, station || undefined, limit);
        return json(history);
      }

      if (pathname.startsWith("/api/")) {
        return json({ error: "Not Found" }, 404);
      }

      return env.ASSETS.fetch(request);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("request error", message, err);
      return json({ error: message }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

function corsHeaders(): HeadersInit {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...corsHeaders(),
    },
  });
}

function clampInt(value: string | null, fallback: number, min: number, max: number): number {
  if (!value) return fallback;
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function isKinmen(name: string | undefined | null): boolean {
  return typeof name === "string" && name.includes("金門");
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || trimmed.toLowerCase() === "none" || trimmed === "-" || trimmed === "n/a" || trimmed === "null") return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isCwaMissing(n: number | null): boolean {
  if (n === null) return true;
  // CWA commonly uses -99 / -999 / -99.9 as missing sentinels
  if (n <= -90) return true;
  return false;
}

function toCmFromMeters(value: unknown): number | null {
  const n = toNumber(value);
  if (isCwaMissing(n)) return null;
  return n! * 100;
}

// Tide heights (cm) are legitimately negative when below the local mean sea level,
// so the generic -90 missing-value sentinel must not be applied here. Only reject
// clearly impossible magnitudes (missing sentinels like -9999 / 9999).
function toTideCm(value: unknown): number | null {
  const n = toNumber(value);
  if (n === null) return null;
  if (Math.abs(n) >= 1000) return null;
  return n;
}

function toOptionalNumber(value: unknown): number | null {
  const n = toNumber(value);
  if (isCwaMissing(n)) return null;
  return n;
}

function parseCwaDateTime(raw: string): string | null {
  if (!raw || typeof raw !== "string") return null;
  const s = raw.trim();
  // CWA commonly returns "2026-12-10T12:00:00+08:00" or "2026-12-10 12:00:00"
  const normalized = s.includes("T") ? s : s.replace(" ", "T") + "+08:00";
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function formatLocalTaipei(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  // Format as YYYY-MM-DD HH:mm:ss+08:00 style without relying on locale quirks
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}+08:00`;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: { accept: "application/json" },
    cf: { cacheTtl: 0, cacheEverything: false },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`CWA API ${res.status} ${res.statusText}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

function hasCwaApiKey(env: Env): boolean {
  const k = (env.CWA_API_KEY || "").trim();
  return !!k && !k.includes("REPLACE_WITH");
}
export async function syncCwaData(env: Env): Promise<SyncResult> {
  const warnings: string[] = [];
  if (!hasCwaApiKey(env)) {
    throw new Error("尚未設定 CWA_API_KEY");
  }

  const [forecastPayload, obsPayload] = await Promise.all([
    fetchJson<any>(`${CWA_TIDE_FORECAST_URL}?Authorization=${encodeURIComponent(env.CWA_API_KEY)}&format=JSON`),
    fetchJson<any>(`${CWA_SEA_OBS_URL}?Authorization=${encodeURIComponent(env.CWA_API_KEY)}&format=JSON`),
  ]);

  // O-B0075-001 only returns StationID; fetch O-B0076-001 to resolve names/county/town.
  let stationMeta = new Map<string, ObsStationMeta>();
  try {
    const stationPayload = await fetchJson<any>(
      `${CWA_SEA_STATION_URL}?Authorization=${encodeURIComponent(env.CWA_API_KEY)}&format=JSON`
    );
    stationMeta = parseStationMeta(stationPayload);
  } catch (e) {
    warnings.push("海象測站基本資料(O-B0076-001)取得失敗，改用內建金門測站清單辨識觀測站。");
  }

  const forecasts = parseForecasts(forecastPayload, warnings);
  const observations = parseObservations(obsPayload, warnings, stationMeta);

  // Store forecasts first (used for interpolation)
  const forecastRows = await upsertForecasts(env.DB, forecasts);
  const observationRows = await upsertObservations(env.DB, observations, warnings);

  const forecastStations = new Set(forecasts.map((f) => f.station_name)).size;
  const observationStations = new Set(observations.map((o) => o.station_name)).size;

  return {
    ok: true,
    syncedAt: new Date().toISOString(),
    forecastStations,
    forecastRows,
    observationStations,
    observationRows,
    warnings,
  };
}

function parseForecasts(payload: any, warnings: string[]): TideForecastRow[] {
  const rows: TideForecastRow[] = [];
  const locations: any[] = payload?.records?.TideForecasts ?? payload?.Records?.TideForecasts ?? payload?.records?.location ?? payload?.Records?.location ?? [];
  for (const loc of locations) {
    const stationName: string | undefined = loc?.Location?.LocationName ?? loc?.locationName ?? loc?.LocationName;
    if (!isKinmen(stationName)) continue;

    const dailies: any[] = loc?.Location?.TimePeriods?.Daily ?? loc?.TimePeriods?.Daily ?? [];
    for (const daily of dailies) {
      const times: any[] = daily?.Time ?? [];
      for (const t of times) {
        const dt = parseCwaDateTime(String(t?.DateTime ?? ""));
        const tideRaw = String(t?.Tide ?? "").trim();
        const height = toTideCm(t?.TideHeights?.AboveLocalMSL ?? t?.TideHeights?.AboveTWVD);
        if (!dt || (tideRaw !== "滿潮" && tideRaw !== "乾潮") || height === null) {
          continue;
        }
        rows.push({
          station_name: stationName!.trim(),
          forecast_time: dt,
          tide_type: tideRaw as TideType,
          height_cm: height,
        });
      }
    }
  }
  if (rows.length === 0) warnings.push("潮汐預報(F-A0021-001)未解析到金門站點資料，請確認 API key 權限與資料格式。");
  return dedupeForecasts(rows);
}

function dedupeForecasts(rows: TideForecastRow[]): TideForecastRow[] {
  const map = new Map<string, TideForecastRow>();
  for (const r of rows) map.set(`${r.station_name}|${r.forecast_time}`, r);
  return Array.from(map.values()).sort((a, b) => a.forecast_time.localeCompare(b.forecast_time));
}

interface ParsedObservation {
  station_name: string;
  obs_time: string; // ISO
  weather: ObsWeather;
}

interface ObsStationMeta {
  id: string;
  name: string;
  county: string;
  town: string;
}

function parseStationMeta(payload: any): Map<string, ObsStationMeta> {
  const map = new Map<string, ObsStationMeta>();
  const data = payload?.cwaopendata ?? payload?.CwaOpenData ?? payload?.CWAOpenData;
  const resourceRaw = data?.Resources?.Resource;
  const resource = Array.isArray(resourceRaw) ? resourceRaw[0] : resourceRaw;
  const seaObs =
    resource?.Data?.SeaSurfaceObs ??
    payload?.Records?.SeaSurfaceObs ??
    payload?.records?.SeaSurfaceObs;
  const locations: any[] = seaObs?.Location ?? [];
  for (const loc of locations) {
    const station = loc?.Station ?? {};
    const id = String(station?.StationID ?? "").trim();
    if (!id) continue;
    map.set(id, {
      id,
      name: String(station?.StationName ?? "").trim(),
      county: String(station?.County?.CountyName ?? "").trim(),
      town: String(station?.Town?.TownName ?? "").trim(),
    });
  }
  return map;
}

function parseObservations(
  payload: any,
  warnings: string[],
  stationMeta: Map<string, ObsStationMeta>,
): ParsedObservation[] {
  const out: ParsedObservation[] = [];
  // CWA is inconsistent: F-A0021-001 uses lowercase "records", O-B0075-001 uses "Records".
  const seaObs =
    payload?.Records?.SeaSurfaceObs ??
    payload?.records?.SeaSurfaceObs ??
    payload?.Records?.location ??
    payload?.records?.location;
  const locations: any[] = seaObs?.Location ?? seaObs?.location ?? [];
  for (const loc of locations) {
    const stationId = String(loc?.Station?.StationID ?? "").trim();
    if (!stationId) continue;

    const meta = stationMeta.get(stationId);
    const county = meta?.county ?? "";
    const town = meta?.town ?? "";
    const rawName = meta?.name ?? String(loc?.Station?.StationName ?? "").trim();
    const isKinmenObs = county.includes("金門") || rawName.includes("金門") || stationId in KINMEN_OBS_FALLBACK;
    if (!isKinmenObs) continue;

    // Use county+town (e.g. "金門縣金城鎮") so observation stations line up with
    // F-A0021-001 forecast locations and can be merged per area.
    const stationName =
      county.includes("金門") && town
        ? `${county}${town}`
        : KINMEN_OBS_FALLBACK[stationId] ?? (rawName || stationId);

    const times: any[] = loc?.StationObsTimes?.StationObsTime ?? [];
    for (const t of times) {
      const dt = parseCwaDateTime(String(t?.DateTime ?? ""));
      if (!dt) continue;
      const we = t?.WeatherElements ?? {};
      const anem = we?.PrimaryAnemometer ?? {};
      const observed_cm = toCmFromMeters(we?.TideHeight); // m -> cm, invalid => null
      const wind_speed = toOptionalNumber(anem?.WindSpeed);
      const wind_direction = normalizeWindDirection(anem?.WindDirection);
      const air_pressure = toOptionalNumber(we?.StationPressure ?? we?.AirPressure);
      const sea_temp = toOptionalNumber(we?.SeaTemperature);
      out.push({
        station_name: stationName,
        obs_time: dt,
        weather: { observed_cm, wind_speed, wind_direction, air_pressure, sea_temp },
      });
    }
  }
  if (out.length === 0) warnings.push("即時海象(O-B0075-001)未解析到金門站點資料，請確認 API key 權限與資料格式。");
  // dedupe by station+time, keep latest non-null fields
  const map = new Map<string, ParsedObservation>();
  for (const o of out) {
    const k = `${o.station_name}|${o.obs_time}`;
    const prev = map.get(k);
    if (!prev) { map.set(k, o); continue; }
    map.set(k, {
      station_name: o.station_name,
      obs_time: o.obs_time,
      weather: {
        observed_cm: o.weather.observed_cm ?? prev.weather.observed_cm,
        wind_speed: o.weather.wind_speed ?? prev.weather.wind_speed,
        wind_direction: o.weather.wind_direction ?? prev.weather.wind_direction,
        air_pressure: o.weather.air_pressure ?? prev.weather.air_pressure,
        sea_temp: o.weather.sea_temp ?? prev.weather.sea_temp,
      },
    });
  }
  return Array.from(map.values()).sort((a, b) => a.obs_time.localeCompare(b.obs_time));
}

function normalizeWindDirection(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s || s.toLowerCase() === "none" || s === "-") return null;
  return s;
}

async function upsertForecasts(db: D1Database, rows: TideForecastRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const stmt = db.prepare(
    `INSERT INTO tide_forecast (station_name, forecast_time, tide_type, height_cm, source)
     VALUES (?, ?, ?, ?, 'CWA_F-A0021-001')
     ON CONFLICT(station_name, forecast_time) DO UPDATE SET
       tide_type=excluded.tide_type,
       height_cm=excluded.height_cm,
       source=excluded.source`
  );
  const batch: D1PreparedStatement[] = [];
  for (const r of rows) batch.push(stmt.bind(r.station_name, r.forecast_time, r.tide_type, r.height_cm));
  await runBatch(db, batch);
  return rows.length;
}
async function runBatch(db: D1Database, statements: D1PreparedStatement[], chunkSize = 50): Promise<void> {
  for (let i = 0; i < statements.length; i += chunkSize) {
    const chunk = statements.slice(i, i + chunkSize);
    await db.batch(chunk);
  }
}

async function upsertObservations(db: D1Database, rows: ParsedObservation[], warnings: string[]): Promise<number> {
  if (rows.length === 0) return 0;

  // Cache forecasts per station for interpolation
  const byStation = new Map<string, ParsedObservation[]>();
  for (const r of rows) {
    const arr = byStation.get(r.station_name) ?? [];
    arr.push(r);
    byStation.set(r.station_name, arr);
  }

  const stmt = db.prepare(
    `INSERT INTO tide_observation
      (station_name, obs_time, observed_cm, forecast_cm, residual_cm, wind_speed, wind_direction, air_pressure, sea_temp, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'CWA_O-B0075-001')
     ON CONFLICT(station_name, obs_time) DO UPDATE SET
       observed_cm=excluded.observed_cm,
       forecast_cm=excluded.forecast_cm,
       residual_cm=excluded.residual_cm,
       wind_speed=excluded.wind_speed,
       wind_direction=excluded.wind_direction,
       air_pressure=excluded.air_pressure,
       sea_temp=excluded.sea_temp,
       source=excluded.source`
  );

  const batch: D1PreparedStatement[] = [];
  for (const [station, obsList] of byStation) {
    const forecasts = await getForecastWindowForStation(db, station);
    if (forecasts.length < 2) {
      warnings.push(`站點 ${station} 預報點不足，無法進行餘弦內插偏差計算（將保留觀測值但 residual 為 null）。`);
    }
    for (const obs of obsList) {
      const forecastCm = interpolateForecastCosine(forecasts, obs.obs_time);
      const observedCm = obs.weather.observed_cm;
      const residualCm = observedCm !== null && forecastCm !== null ? round2(observedCm - forecastCm) : null;
      batch.push(stmt.bind(
        station,
        obs.obs_time,
        observedCm,
        forecastCm !== null ? round2(forecastCm) : null,
        residualCm,
        obs.weather.wind_speed,
        obs.weather.wind_direction,
        obs.weather.air_pressure,
        obs.weather.sea_temp,
      ));
    }
  }
  await runBatch(db, batch);
  return rows.length;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

async function getForecastWindowForStation(db: D1Database, stationName: string): Promise<TideForecastRow[]> {
  // pull a generous window; forecasts are small (a few per day)
  const { results } = await db.prepare(
    `SELECT station_name, forecast_time, tide_type, height_cm
     FROM tide_forecast
     WHERE station_name = ?
     ORDER BY forecast_time ASC`
  ).bind(stationName).all<TideForecastRow>();
  return results ?? [];
}

function interpolateForecastCosine(forecasts: TideForecastRow[], obsTimeIso: string): number | null {
  if (forecasts.length < 2) return null;
  const t = new Date(obsTimeIso).getTime();
  if (!Number.isFinite(t)) return null;

  // find bracketing forecasts
  let prev: TideForecastRow | null = null;
  let next: TideForecastRow | null = null;
  for (let i = 0; i < forecasts.length; i++) {
    const ft = new Date(forecasts[i].forecast_time).getTime();
    if (ft <= t) prev = forecasts[i];
    if (ft >= t) { next = forecasts[i]; break; }
  }

  // if outside range, use nearest two
  if (!prev && next) {
    const idx = forecasts.indexOf(next);
    if (idx >= 0 && idx + 1 < forecasts.length) {
      prev = forecasts[idx];
      next = forecasts[idx + 1];
    } else {
      return next.height_cm;
    }
  }
  if (prev && !next) {
    const idx = forecasts.indexOf(prev);
    if (idx > 0) {
      next = prev;
      prev = forecasts[idx - 1];
    } else {
      return prev.height_cm;
    }
  }
  if (!prev || !next) return null;

  const t0 = new Date(prev.forecast_time).getTime();
  const t1 = new Date(next.forecast_time).getTime();
  if (t1 === t0) return prev.height_cm;

  // clamp ratio to [0,1] but allow slight out-of-range to still behave smoothly
  const raw = (t - t0) / (t1 - t0);
  const ratio = Math.min(1, Math.max(0, raw));
  // Cosine interpolation between prev (high/low) and next (low/high)
  const mu = (1 - Math.cos(Math.PI * ratio)) / 2;
  return prev.height_cm * (1 - mu) + next.height_cm * mu;
}
async function getStations(env: Env): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT station_name FROM (
       SELECT station_name, MAX(forecast_time) AS t FROM tide_forecast GROUP BY station_name
       UNION
       SELECT station_name, MAX(obs_time) AS t FROM tide_observation GROUP BY station_name
     )
     GROUP BY station_name
     ORDER BY station_name ASC`
  ).all<{ station_name: string }>();
  return (results ?? []).map((r) => r.station_name);
}

async function resolveStation(env: Env, requested?: string): Promise<string | null> {
  if (requested) {
    const found = await env.DB.prepare(
      `SELECT station_name FROM (
         SELECT station_name FROM tide_forecast WHERE station_name = ?
         UNION
         SELECT station_name FROM tide_observation WHERE station_name = ?
       ) LIMIT 1`
    ).bind(requested, requested).first<{ station_name: string }>();
    if (found?.station_name) return found.station_name;
    // allow partial match (e.g. "金門")
    const like = `%${requested}%`;
    const partial = await env.DB.prepare(
      `SELECT station_name FROM (
         SELECT station_name FROM tide_forecast WHERE station_name LIKE ?
         UNION
         SELECT station_name FROM tide_observation WHERE station_name LIKE ?
       ) ORDER BY station_name LIMIT 1`
    ).bind(like, like).first<{ station_name: string }>();
    return partial?.station_name ?? null;
  }

  // prefer a station that has both observations and forecasts
  const both = await env.DB.prepare(
    `SELECT o.station_name
     FROM (SELECT DISTINCT station_name FROM tide_observation) o
     INNER JOIN (SELECT DISTINCT station_name FROM tide_forecast) f ON f.station_name = o.station_name
     ORDER BY o.station_name LIMIT 1`
  ).first<{ station_name: string }>();
  if (both?.station_name) return both.station_name;

  const anyStation = await env.DB.prepare(
    `SELECT station_name FROM tide_forecast ORDER BY station_name LIMIT 1`
  ).first<{ station_name: string }>();
  if (anyStation?.station_name) return anyStation.station_name;
  const anyObs = await env.DB.prepare(
    `SELECT station_name FROM tide_observation ORDER BY station_name LIMIT 1`
  ).first<{ station_name: string }>();
  return anyObs?.station_name ?? null;
}

async function ensureDataSafe(env: Env): Promise<void> {
  const count = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM tide_forecast) + (SELECT COUNT(*) FROM tide_observation) AS c`
  ).first<{ c: number }>();
  if (!count || (count.c ?? 0) === 0) {
    if (!hasCwaApiKey(env)) return; // let summary return clear error
    try {
      await syncCwaData(env);
    } catch (e) {
      console.error("ensureDataSafe sync failed", e);
    }
  }
}

async function getLatestKinmenObservationMerged(db: D1Database, forecastStationName: string): Promise<any | null> {
  // O-B0075-001 stations are stored as county+town (e.g. "金門縣金城鎮"); merge latest
  // valid values across all Kinmen observation stations, preferring the selected station.
  const tideRow = await db.prepare(
    `SELECT station_name, obs_time, observed_cm, forecast_cm, residual_cm
     FROM tide_observation
     WHERE (station_name = ? OR station_name LIKE '%金門%') AND observed_cm IS NOT NULL
     ORDER BY CASE WHEN station_name = ? THEN 0 ELSE 1 END, obs_time DESC
     LIMIT 1`
  ).bind(forecastStationName, forecastStationName).first<any>();

  const meteoRow = await db.prepare(
    `SELECT station_name, obs_time, wind_speed, wind_direction, air_pressure, sea_temp
     FROM tide_observation
     WHERE station_name LIKE '%金門%' AND (wind_speed IS NOT NULL OR wind_direction IS NOT NULL OR air_pressure IS NOT NULL OR sea_temp IS NOT NULL)
     ORDER BY obs_time DESC LIMIT 1`
  ).first<any>();

  const latestAny = await db.prepare(
    `SELECT station_name, obs_time
     FROM tide_observation
     WHERE station_name LIKE '%金門%'
     ORDER BY obs_time DESC LIMIT 1`
  ).first<any>();

  if (!tideRow && !meteoRow && !latestAny) return null;

  const obsTime = tideRow?.obs_time || meteoRow?.obs_time || latestAny?.obs_time || null;
  let observed_cm = tideRow?.observed_cm != null ? Number(tideRow.observed_cm) : null;
  let forecast_cm = tideRow?.forecast_cm != null ? Number(tideRow.forecast_cm) : null;
  let residual_cm = tideRow?.residual_cm != null ? Number(tideRow.residual_cm) : null;

  // Recompute forecast/residual against the selected forecast station (names differ across datasets)
  if (observed_cm != null && obsTime) {
    const forecasts = await getForecastWindowForStation(db, forecastStationName);
    const interp = interpolateForecastCosine(forecasts, obsTime);
    if (interp !== null) {
      forecast_cm = round2(interp);
      residual_cm = round2(observed_cm - forecast_cm);
    }
  }

  return {
    obs_time: obsTime,
    observed_cm,
    forecast_cm,
    residual_cm,
    wind_speed: meteoRow?.wind_speed != null ? Number(meteoRow.wind_speed) : null,
    wind_direction: meteoRow?.wind_direction ?? null,
    air_pressure: meteoRow?.air_pressure != null ? Number(meteoRow.air_pressure) : null,
    sea_temp: meteoRow?.sea_temp != null ? Number(meteoRow.sea_temp) : null,
    tide_station: tideRow?.station_name ?? null,
    meteo_station: meteoRow?.station_name ?? null,
  };
}


interface SummaryResponse {
  station: string | null;
  stations: string[];
  syncedHint: string;
  error?: string;
  needsSync?: boolean;
  latestObservation: null | {
    obs_time: string;
    obs_time_local: string;
    observed_cm: number | null;
    forecast_cm: number | null;
    residual_cm: number | null;
    wind_speed: number | null;
    wind_direction: string | null;
    air_pressure: number | null;
    sea_temp: number | null;
  };
  nextTide: null | {
    forecast_time: string;
    forecast_time_local: string;
    tide_type: TideType;
    height_cm: number;
    minutes_until: number;
  };
  decision: {
    level: "GREEN" | "YELLOW" | "RED";
    label: string;
    reason: string;
    countdown_minutes: number | null;
    countdown_target: string | null;
  };
  alerts: string[];
  guides: {
    jiangong: JiangongGuide;
    blueTears: BlueTearsGuide;
    play: PlayGuide;
  };
}

interface JiangongWindow {
  low_tide_time: string;
  low_tide_local: string;
  low_tide_height_cm: number;
  window_start: string;
  window_end: string;
  window_start_local: string;
  window_end_local: string;
  status: "active" | "upcoming" | "passed";
  minutes_until_start: number | null;
  minutes_until_end: number | null;
}

interface JiangongGuide {
  title: string;
  status: "OPEN" | "WAIT" | "CAUTION";
  headline: string;
  detail: string;
  current_window: JiangongWindow | null;
  next_window: JiangongWindow | null;
  windows: JiangongWindow[];
}

interface BlueTearsWindow {
  start: string;
  end: string;
  start_local: string;
  end_local: string;
  label: string;
  tide_type: TideType;
  height_cm: number;
}

interface BlueTearsGuide {
  title: string;
  stars: number;
  score: number;
  best_windows: BlueTearsWindow[];
  factors: {
    month: number;
    month_note: string;
    wind_direction: string | null;
    wind_direction_deg: number | null;
    wind_direction_note: string;
    wind_speed: number | null;
    wind_speed_note: string;
    tide_note: string;
  };
  advice: string;
}

interface PlayTimelineItem {
  forecast_time: string;
  forecast_time_local: string;
  tide_type: TideType;
  height_cm: number;
  is_past: boolean;
}

interface PlayGuide {
  title: string;
  phase: "rising" | "falling" | "high" | "low" | "unknown";
  phase_label: string;
  phase_detail: string;
  timeline_today: PlayTimelineItem[];
  suggestion: string;
  safety_note: string | null;
}
async function getSummary(env: Env, requestedStation?: string): Promise<SummaryResponse> {
  const apiKeyMissing = !hasCwaApiKey(env);
  await ensureDataSafe(env);
  const stations = await getStations(env);
  const station = await resolveStation(env, requestedStation);

  if (!station) {
    return {
      station: null,
      stations,
      syncedHint: "目前無可用站點資料，請設定 CWA_API_KEY 後執行同步。",
      error: apiKeyMissing ? "尚未設定 CWA_API_KEY" : undefined,
      needsSync: !apiKeyMissing,
      latestObservation: null,
      nextTide: null,
      decision: { level: "YELLOW", label: "資料不足", reason: "尚無可用潮汐預報資料。", countdown_minutes: null, countdown_target: null },
      alerts: apiKeyMissing ? ["尚未設定 CWA_API_KEY"] : ["尚未取得任何 CWA 潮汐資料"],
      guides: {
        jiangong: {
          title: "建功嶼建議上島時間",
          status: "WAIT",
          headline: "目前無可用通行資料",
          detail: apiKeyMissing ? "尚未設定 CWA_API_KEY，請設定後同步 CWA 資料。" : "請先同步 CWA 資料以取得潮汐預報。",
          current_window: null, next_window: null, windows: [],
        },
        blueTears: {
          title: "藍眼淚觀賞時間與追淚指數",
          stars: 1, score: 0,
          best_windows: [],
          factors: { month: new Date().getMonth() + 1, month_note: "季節資料不足", wind_direction: null, wind_direction_deg: null, wind_direction_note: "風向資料不足", wind_speed: null, wind_speed_note: "風速資料不足", tide_note: "潮汐資料不足" },
          advice: apiKeyMissing ? "尚未設定 CWA_API_KEY，請設定後再評估。" : "目前無足夠資料可評估藍眼淚條件。"
        },
        play: {
          title: "海邊漲退潮與遊玩建議",
          phase: "unknown", phase_label: "資料不足", phase_detail: "尚無潮汐預報可判斷漲退潮。",
          timeline_today: [], suggestion: "請先同步 CWA 資料後再查看建議。", safety_note: null,
        }
      }
    };
  }

  const nowIso = new Date().toISOString();
  const next = await env.DB.prepare(
    `SELECT forecast_time, tide_type, height_cm
     FROM tide_forecast
     WHERE station_name = ? AND forecast_time >= ?
     ORDER BY forecast_time ASC
     LIMIT 1`
  ).bind(station, nowIso).first<any>();

  const prev = await env.DB.prepare(
    `SELECT forecast_time, tide_type, height_cm
     FROM tide_forecast
     WHERE station_name = ? AND forecast_time < ?
     ORDER BY forecast_time DESC
     LIMIT 1`
  ).bind(station, nowIso).first<any>();

  // fetch forecast window for guides (yesterday-ish to tomorrow+)
  const fromIso = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const toIso = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
  const forecastWindowRes = await env.DB.prepare(
    `SELECT forecast_time, tide_type, height_cm
     FROM tide_forecast
     WHERE station_name = ? AND forecast_time >= ? AND forecast_time <= ?
     ORDER BY forecast_time ASC`
  ).bind(station, fromIso, toIso).all<any>();
  const forecastWindow = (forecastWindowRes.results ?? []) as Array<{ forecast_time: string; tide_type: TideType; height_cm: number }>;

  // KEY FIX: O-B0075-001 station names (e.g. "水頭潮位站", "料羅灣潮位站") differ from
  // F-A0021-001 ("金門縣金城鎮"). Merge latest valid Kinmen-area observations across stations.
  const latest = await getLatestKinmenObservationMerged(env.DB, station);

  const alerts: string[] = [];
  if (apiKeyMissing) alerts.push("尚未設定 CWA_API_KEY，請於 .dev.vars 或 wrangler secret 設定。");
  const residual = latest?.residual_cm != null ? Number(latest.residual_cm) : null;
  if (residual !== null && Math.abs(residual) > 20) {
    alerts.push("暴潮異常警戒：實測潮位偏離預報 " + residual.toFixed(1) + " cm（門檻 ±20 cm）");
  }
  if (latest?.wind_speed != null && Number(latest.wind_speed) >= 12) {
    alerts.push("風速過強：" + Number(latest.wind_speed).toFixed(1) + " m/s");
  }
  const decision = computeDecision(nowIso, next, prev, latest);

  const nextTide = next ? {
    forecast_time: next.forecast_time,
    forecast_time_local: formatLocalTaipei(next.forecast_time),
    tide_type: next.tide_type as TideType,
    height_cm: Number(next.height_cm),
    minutes_until: Math.max(0, Math.round((new Date(next.forecast_time).getTime() - Date.now()) / 60000)),
  } : null;

  const guides = {
    jiangong: buildJiangongGuide(forecastWindow, latest, nowIso),
    blueTears: buildBlueTearsGuide(forecastWindow, latest, nowIso),
    play: buildPlayGuide(forecastWindow, latest, next, prev, nowIso),
  };

  if (guides.play.safety_note && !alerts.includes(guides.play.safety_note)) alerts.push(guides.play.safety_note);

  // If we have forecasts but no observations at all, hint to sync
  const hasObs = !!(latest && (latest.obs_time || latest.observed_cm != null || latest.wind_speed != null));
  const needsSync = !hasObs && !apiKeyMissing;

  return {
    station,
    stations,
    syncedHint: "資料來源：CWA Open Data（F-A0021-001 潮汐預報 / O-B0075-001 海象觀測）。",
    error: apiKeyMissing ? "尚未設定 CWA_API_KEY" : undefined,
    needsSync,
    latestObservation: latest ? {
      obs_time: latest.obs_time,
      obs_time_local: latest.obs_time ? formatLocalTaipei(latest.obs_time) : '',
      observed_cm: numOrNull(latest.observed_cm),
      forecast_cm: numOrNull(latest.forecast_cm),
      residual_cm: numOrNull(latest.residual_cm),
      wind_speed: numOrNull(latest.wind_speed),
      wind_direction: latest.wind_direction ?? null,
      air_pressure: numOrNull(latest.air_pressure),
      sea_temp: numOrNull(latest.sea_temp),
    } : null,
    nextTide,
    decision,
    alerts,
    guides,
  };
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function taipeiDateStr(iso: string): string {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}`;
}

function taipeiHour(iso: string): number {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hour: "2-digit", hour12: false }).formatToParts(d);
  return Number(parts.find((p) => p.type === "hour")?.value ?? "0");
}

function taipeiMonth(iso: string): number {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", month: "2-digit" }).formatToParts(d);
  return Number(parts.find((p) => p.type === "month")?.value ?? "1");
}

function addHoursIso(iso: string, hours: number): string {
  return new Date(new Date(iso).getTime() + hours * 3600 * 1000).toISOString();
}

function minutesBetween(aIso: string, bIso: string): number {
  return Math.round((new Date(aIso).getTime() - new Date(bIso).getTime()) / 60000);
}

function fmtClockTaipei(iso: string): string {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${g("hour")}:${g("minute")}`;
}

function buildJiangongGuide(
  forecasts: Array<{ forecast_time: string; tide_type: TideType; height_cm: number }>,
  latestObs: any | null,
  nowIso: string,
): JiangongGuide {
  const lows = forecasts.filter((f) => f.tide_type === "乾潮");
  const windows: JiangongWindow[] = lows.map((low) => {
    const start = addHoursIso(low.forecast_time, -1.5);
    const end = addHoursIso(low.forecast_time, 1.5);
    const startMs = new Date(start).getTime();
    const endMs = new Date(end).getTime();
    const nowMs = new Date(nowIso).getTime();
    let status: JiangongWindow["status"] = "upcoming";
    if (nowMs > endMs) status = "passed";
    else if (nowMs >= startMs && nowMs <= endMs) status = "active";
    return {
      low_tide_time: low.forecast_time,
      low_tide_local: formatLocalTaipei(low.forecast_time),
      low_tide_height_cm: Number(low.height_cm),
      window_start: start,
      window_end: end,
      window_start_local: formatLocalTaipei(start),
      window_end_local: formatLocalTaipei(end),
      status,
      minutes_until_start: status === "upcoming" ? Math.max(0, minutesBetween(start, nowIso)) : null,
      minutes_until_end: status === "active" ? Math.max(0, minutesBetween(end, nowIso)) : null,
    };
  });

  // Keep relevant windows (not passed, plus maybe last passed not necessary). Limit to next 6.
  const active = windows.find((w) => w.status === "active") ?? null;
  const upcoming = windows.filter((w) => w.status === "upcoming");
  const next = upcoming[0] ?? null;
  const relevant = windows.filter((w) => w.status !== "passed").slice(0, 6);
  const wind = latestObs?.wind_speed != null ? Number(latestObs.wind_speed) : null;
  const windOk = wind === null || wind < 8;

  let status: JiangongGuide["status"] = "WAIT";
  let headline = "目前不在建議上島窗口";
  let detail = "請依下方下一場可通行時段規劃，並預留往返時間。";

  if (active) {
    if (windOk) {
      status = "OPEN";
      const mins = active.minutes_until_end ?? 0;
      headline = `🟢 現在適合上島（距離步道淹沒風險升高還剩 ${mins} 分鐘）`;
      detail = `目前位於乾潮通行窗口內（${fmtClockTaipei(active.window_start)}–${fmtClockTaipei(active.window_end)}，乾潮 ${fmtClockTaipei(active.low_tide_time)}）。即時風速 ${wind != null ? wind.toFixed(1) + " m/s" : "無資料"}，${wind != null ? "低於 8 m/s 安全門檻" : "請現場留意風浪"}。`;
    } else {
      status = "CAUTION";
      headline = `🟡 潮汐窗口可行，但風速偏高（${wind!.toFixed(1)} m/s）`;
      detail = `乾潮窗口為 ${fmtClockTaipei(active.window_start)}–${fmtClockTaipei(active.window_end)}，但即時風速達 ${wind!.toFixed(1)} m/s（>= 8 m/s），海上步道風浪風險升高，建議暫緩或改岸上景點。`;
    }
  } else if (next) {
    status = "WAIT";
    headline = `下一場可上島時段 ${fmtClockTaipei(next.window_start)} - ${fmtClockTaipei(next.window_end)}`;
    const waitMin = next.minutes_until_start ?? 0;
    const waitHr = Math.floor(waitMin / 60);
    const waitRm = waitMin % 60;
    detail = `最近乾潮 ${fmtClockTaipei(next.low_tide_time)}（潮高 ${next.low_tide_height_cm.toFixed(0)} cm）。距離窗口開始約 ${waitHr} 小時 ${waitRm} 分鐘。建議於窗口內往返，並保留至少 30 分鐘緩衝。`;
    if (wind !== null && wind >= 8) {
      detail += ` 目前即時風速 ${wind.toFixed(1)} m/s 偏高，屆時仍需再確認。`;
    }
  } else {
    headline = "近期無可用乾潮窗口資料";
    detail = "D1 中尚無今日/明日乾潮預報，請點擊「立即同步最新資料」。";
  }

  return {
    title: "建功嶼建議上島時間",
    status,
    headline,
    detail,
    current_window: active,
    next_window: next,
    windows: relevant,
  };
}
function parseWindDirectionDeg(value: string | null): number | null {
  if (!value) return null;
  const s = value.trim().toUpperCase();
  const num = Number(s);
  if (Number.isFinite(num)) {
    if (num >= 0 && num <= 360) return num;
  }
  const map: Record<string, number> = {
    N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
    S: 180, SSW: 202.5, SW: 225, WSW: 247.5, W: 270, WNW: 292.5, NW: 315, NNW: 337.5,
    "北": 0, "北北東": 22.5, "東北": 45, "東北東": 67.5, "東": 90, "東南東": 112.5, "東南": 135, "南南東": 157.5,
    "南": 180, "南南西": 202.5, "西南": 225, "西南西": 247.5, "西": 270, "西北西": 292.5, "西北": 315, "北北西": 337.5,
    "偏北風": 0, "偏東風": 90, "偏南風": 180, "偏西風": 270,
  };
  if (s in map) return map[s];
  // try to extract number
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (m) {
    const n = Number(m[1]);
    if (n >= 0 && n <= 360) return n;
  }
  return null;
}

function isNightBlueTearsHour(taipeiHourValue: number): boolean {
  // 19:00~23:59 or 00:00~04:00
  return taipeiHourValue >= 19 || taipeiHourValue <= 4;
}

function buildBlueTearsGuide(
  forecasts: Array<{ forecast_time: string; tide_type: TideType; height_cm: number }>,
  latestObs: any | null,
  nowIso: string,
): BlueTearsGuide {
  const month = taipeiMonth(nowIso);
  const windSpeed = latestObs?.wind_speed != null ? Number(latestObs.wind_speed) : null;
  const windDirStr = latestObs?.wind_direction ?? null;
  const windDeg = parseWindDirectionDeg(windDirStr);

  // Find night high-tide / rising windows (19:00-04:00 Taipei)
  // Use forecast nodes that fall in night window and are high tide or are followed by high tide (rising segment)
  const nightForecasts = forecasts.filter((f) => isNightBlueTearsHour(taipeiHour(f.forecast_time)));
  const bestWindows: BlueTearsWindow[] = [];
  for (const f of nightForecasts) {
    // We prefer high tide and also include points in rising phase; CWA nodes are only high/low.
    // Mark high tide directly; for low tide at night, rising starts after it -> represent as rising-start window
    if (f.tide_type === "滿潮") {
      const start = addHoursIso(f.forecast_time, -1.5);
      const end = addHoursIso(f.forecast_time, 1.5);
      bestWindows.push({
        start, end,
        start_local: formatLocalTaipei(start),
        end_local: formatLocalTaipei(end),
        label: `滿潮前後（${fmtClockTaipei(f.forecast_time)} 滿潮 ${Number(f.height_cm).toFixed(0)} cm）`,
        tide_type: f.tide_type,
        height_cm: Number(f.height_cm),
      });
    } else {
      // 乾潮後進入漲潮段，對追淚也有機會（取乾潮後到下一滿潮前半段）
      const start = addHoursIso(f.forecast_time, 0.5);
      const end = addHoursIso(f.forecast_time, 3);
      bestWindows.push({
        start, end,
        start_local: formatLocalTaipei(start),
        end_local: formatLocalTaipei(end),
        label: `乾潮後漲潮段（${fmtClockTaipei(f.forecast_time)} 乾潮後開始漲潮）`,
        tide_type: f.tide_type,
        height_cm: Number(f.height_cm),
      });
    }
  }
  // dedupe/sort and keep next few relevant (future or recent today)
  const nowMs = new Date(nowIso).getTime();
  const filteredWindows = bestWindows
    .filter((w) => new Date(w.end).getTime() >= nowMs - 6 * 3600 * 1000)
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 4);

  // Scoring (1-5 stars)
  let score = 0;
  // Month factor (Mar-Sep good)
  let monthNote = "";
  if (month >= 4 && month <= 6) { score += 2; monthNote = `${month} 月為金門藍眼淚高發季（4–6月）加分`; }
  else if (month >= 3 && month <= 9) { score += 1; monthNote = `${month} 月屬可能出現季節（3–9月）`; }
  else { score += 0; monthNote = `${month} 月非主要季節（冬季機率較低）`; }

  // Wind direction: south/southeast (90-220 deg) favorable for south coast
  let windDirectionNote = "風向資料不足";
  if (windDeg !== null) {
    if (windDeg >= 90 && windDeg <= 220) { score += 1.5; windDirectionNote = `風向 ${windDirStr}（約 ${Math.round(windDeg)}°）偏南/東南風，有利藻類聚集金門南岸`; }
    else if ((windDeg >= 60 && windDeg < 90) || (windDeg > 220 && windDeg <= 260)) { score += 0.5; windDirectionNote = `風向 ${windDirStr}（約 ${Math.round(windDeg)}°）半向岸，普通`; }
    else { score += 0; windDirectionNote = `風向 ${windDirStr}（約 ${Math.round(windDeg)}°）偏離岸/北風，藻類較不易推向南岸`; }
  }

  // Wind speed: 2-7 m/s ideal
  let windSpeedNote = "風速資料不足";
  if (windSpeed !== null) {
    if (windSpeed >= 2 && windSpeed <= 7) { score += 1.5; windSpeedNote = `風速 ${windSpeed.toFixed(1)} m/s 適中，有浪花利於激發發光`; }
    else if ((windSpeed >= 1 && windSpeed < 2) || (windSpeed > 7 && windSpeed <= 10)) { score += 0.5; windSpeedNote = `風速 ${windSpeed.toFixed(1)} m/s 普通（過小浪花少、過大浪況差）`; }
    else if (windSpeed > 10) { score += 0; windSpeedNote = `風速 ${windSpeed.toFixed(1)} m/s 偏強，海況差且不易觀賞`; }
    else { score += 0.2; windSpeedNote = `風速 ${windSpeed.toFixed(1)} m/s 偏弱，浪花較少`; }
  }

  // Tide window bonus
  let tideNote = "無夜間潮汐窗口資料";
  if (filteredWindows.length > 0) {
    const hasNightHigh = filteredWindows.some((w) => w.tide_type === "滿潮");
    if (hasNightHigh) { score += 1; tideNote = "今晚有夜間滿潮/漲潮時段，海浪拍岸利於觀察"; }
    else { score += 0.5; tideNote = "今晚有夜間漲潮銜接時段，可留意岸邊浪花"; }
  } else {
    tideNote = "近期待同步資料中未找到夜間（19:00–04:00）潮汐節點";
  }

  // clamp to 1..5
  const stars = Math.max(1, Math.min(5, Math.round(score)));

  let advice = "";
  const hasGoodWindDir = windDeg !== null && windDeg >= 90 && windDeg <= 220;
  const hasGoodWindSpeed = windSpeed !== null && windSpeed >= 2 && windSpeed <= 7;
  const inSeason = month >= 3 && month <= 9;
  if (!inSeason) {
    advice = "目前非藍眼淚主要季節（3–9 月較常見），且冬季風向多偏北，出現機率較低；建議純賞星空與海浪聲。";
  } else if (hasGoodWindDir && hasGoodWindSpeed && filteredWindows.length > 0) {
    advice = "夜間漲/滿潮搭配南向風與適中風速，條件不錯；建議前往慈湖海灘、尚義海灘或復國墩一帶碰運氣，避開強光源並注意海浪。";
  } else if (inSeason && filteredWindows.length > 0) {
    advice = "季節合適且有夜間潮汐窗口，但風向/風速條件一般；可於最佳窗口前往南岸海邊觀察浪花，仍以現場安全為先。";
  } else {
    advice = "請先同步最新潮汐資料以取得今晚窗口；若為離岸風或平浪，建議改為夜間海景散步與觀星。";
  }

  return {
    title: "藍眼淚觀賞時間與追淚指數",
    stars,
    score: round2(score),
    best_windows: filteredWindows,
    factors: {
      month,
      month_note: monthNote,
      wind_direction: windDirStr,
      wind_direction_deg: windDeg !== null ? Math.round(windDeg) : null,
      wind_direction_note: windDirectionNote,
      wind_speed: windSpeed,
      wind_speed_note: windSpeedNote,
      tide_note: tideNote,
    },
    advice,
  };
}
function buildPlayGuide(
  forecasts: Array<{ forecast_time: string; tide_type: TideType; height_cm: number }>,
  latestObs: any | null,
  next: any | null,
  prev: any | null,
  nowIso: string,
): PlayGuide {
  const today = taipeiDateStr(nowIso);
  const todayItems = forecasts
    .filter((f) => taipeiDateStr(f.forecast_time) === today)
    .map((f) => ({
      forecast_time: f.forecast_time,
      forecast_time_local: formatLocalTaipei(f.forecast_time),
      tide_type: f.tide_type,
      height_cm: Number(f.height_cm),
      is_past: f.forecast_time < nowIso,
    }));

  const nowMs = new Date(nowIso).getTime();
  const nextMs = next?.forecast_time ? new Date(next.forecast_time).getTime() : null;
  const prevMs = prev?.forecast_time ? new Date(prev.forecast_time).getTime() : null;
  let phase: PlayGuide["phase"] = "unknown";
  let phaseLabel = "資料不足";
  let phaseDetail = "無法判斷目前漲退潮狀態。";

  if (next?.tide_type && prev?.tide_type && nextMs && prevMs) {
    const total = nextMs - prevMs;
    const progress = total > 0 ? (nowMs - prevMs) / total : 0;
    if (next.tide_type === "滿潮") {
      // rising
      if (progress >= 0.9) { phase = "high"; phaseLabel = "接近滿潮高峰"; phaseDetail = `即將到達滿潮（${fmtClockTaipei(next.forecast_time)}，${Number(next.height_cm).toFixed(0)} cm），海水位偏高。`; }
      else { phase = "rising"; phaseLabel = "漲潮中"; phaseDetail = `海水正在上漲，下一次滿潮 ${fmtClockTaipei(next.forecast_time)}（${Number(next.height_cm).toFixed(0)} cm）。`; }
    } else {
      // falling
      if (progress >= 0.9) { phase = "low"; phaseLabel = "接近乾潮低點"; phaseDetail = `即將到達乾潮（${fmtClockTaipei(next.forecast_time)}，${Number(next.height_cm).toFixed(0)} cm），潮間帶裸露範圍較大。`; }
      else { phase = "falling"; phaseLabel = "退潮中"; phaseDetail = `海水正在退去，下一次乾潮 ${fmtClockTaipei(next.forecast_time)}（${Number(next.height_cm).toFixed(0)} cm）。`; }
    }
  } else if (next?.tide_type) {
    phase = next.tide_type === "滿潮" ? "rising" : "falling";
    phaseLabel = next.tide_type === "滿潮" ? "漲潮中" : "退潮中";
    phaseDetail = `依下一個潮汐節點（${next.tide_type} ${fmtClockTaipei(next.forecast_time)}）推估。`;
  }

  const observed = latestObs?.observed_cm != null ? Number(latestObs.observed_cm) : null;
  const residual = latestObs?.residual_cm != null ? Number(latestObs.residual_cm) : null;
  const wind = latestObs?.wind_speed != null ? Number(latestObs.wind_speed) : null;

  let suggestion = "";
  if (phase === "low" || phase === "falling") {
    suggestion = "低潮/退潮適合潮間帶活動：推薦烈嶼（小金門）后湖海濱、南山頭等潮間帶觀察招潮蟹、彈塗魚與挖花蛤（需遵守當地規範）。";
  } else if (phase === "high" || phase === "rising") {
    suggestion = "高潮/漲潮適合看海景：推薦慈湖觀景台、莒光樓周邊海岸、復國墩觀海步道欣賞夕陽海浪；不建議深入潮間帶。";
  } else {
    suggestion = "可先參考下方今日滿乾潮時間軸安排行程：退潮時段做潮間帶觀察，滿潮時段改看海景與拍照。";
  }
  if (wind !== null && wind >= 10) {
    suggestion += " 目前風速偏強，岸邊請遠離浪擊區。";
  }

  let safetyNote: string | null = null;
  if (residual !== null && Math.abs(residual) > 20) {
    const dir = residual > 0 ? "高於" : "低於";
    safetyNote = `海邊安全提醒：實測潮位${dir}預報 ${Math.abs(residual).toFixed(1)} cm（暴潮偏差 > 20 cm），實際水位可能與預期不同，請勿久留礁岩與潮間帶。`;
  } else if (observed !== null && next?.tide_type === "滿潮" && nextMs && nextMs - nowMs < 90 * 60 * 1000) {
    safetyNote = "海邊安全提醒：即將接近滿潮，潮間帶與礁石區可能快速淹沒，請提前離場。";
  }

  if (observed !== null) {
    phaseDetail += ` 目前實測潮位 ${observed.toFixed(1)} cm` + (residual !== null ? `（偏差 ${residual >= 0 ? "+" : ""}${residual.toFixed(1)} cm）。` : "。");
  }

  return {
    title: "海邊漲退潮與遊玩建議",
    phase,
    phase_label: phaseLabel,
    phase_detail: phaseDetail,
    timeline_today: todayItems,
    suggestion,
    safety_note: safetyNote,
  };
}

function computeDecision(
  nowIso: string,
  next: any | null,
  prev: any | null,
  latestObs: any | null,
): SummaryResponse["decision"] {
  const now = new Date(nowIso).getTime();
  const wind = latestObs?.wind_speed != null ? Number(latestObs.wind_speed) : null;
  const nextTime = next?.forecast_time ? new Date(next.forecast_time).getTime() : null;
  const minutesUntil = nextTime !== null ? Math.max(0, Math.round((nextTime - now) / 60000)) : null;
  const nextType = (next?.tide_type as TideType | undefined) ?? null;

  if (wind !== null && wind >= 12) {
    return {
      level: "RED",
      label: "紅燈禁止通行",
      reason: `即時風速 ${wind.toFixed(1)} m/s 達強風門檻（>=12 m/s），潮間帶/建功嶼通行風險高。`,
      countdown_minutes: minutesUntil,
      countdown_target: next?.forecast_time ?? null,
    };
  }

  if (!next || minutesUntil === null || !nextType) {
    if (wind !== null && wind >= 8) {
      return { level: "YELLOW", label: "黃燈注意", reason: `缺少下一潮汐預報時間，且風速 ${wind.toFixed(1)} m/s 偏高。`, countdown_minutes: null, countdown_target: null };
    }
    return { level: "YELLOW", label: "資料不足", reason: "缺少可用的乾滿潮預報時間，無法完整評估通行窗口。", countdown_minutes: null, countdown_target: null };
  }

  if (nextType === "滿潮") {
    if (minutesUntil <= 90) {
      return { level: "RED", label: "紅燈禁止通行", reason: `距下一次滿潮僅 ${minutesUntil} 分鐘（<=90 分鐘），漲潮淹沒風險高；不建議進入建功嶼/潮間帶。`, countdown_minutes: minutesUntil, countdown_target: next.forecast_time };
    }
    if (minutesUntil <= 180 || (wind !== null && wind >= 8)) {
      const windNote = wind !== null && wind >= 8 ? `，且風速 ${wind.toFixed(1)} m/s 偏高` : "";
      return { level: "YELLOW", label: "黃燈注意漲潮", reason: `目前為漲潮段（下一次滿潮 ${formatLocalTaipei(next.forecast_time)}，剩餘 ${minutesUntil} 分鐘）${windNote}；請評估退路與保留撤離時間。`, countdown_minutes: minutesUntil, countdown_target: next.forecast_time };
    }
    return { level: "GREEN", label: "綠燈可評估通行", reason: `下一次滿潮在 ${minutesUntil} 分鐘後（${formatLocalTaipei(next.forecast_time)}），目前距滿潮尚有緩衝；仍請持續關注潮位與風況。`, countdown_minutes: minutesUntil, countdown_target: next.forecast_time };
  }

  if (wind !== null && wind >= 8) {
    return { level: "YELLOW", label: "黃燈注意", reason: `目前退潮段（下一次乾潮 ${formatLocalTaipei(next.forecast_time)}），但風速 ${wind.toFixed(1)} m/s 偏高，請注意風浪與體感。`, countdown_minutes: minutesUntil, countdown_target: next.forecast_time };
  }
  if (minutesUntil <= 30) {
    return { level: "YELLOW", label: "黃燈注意（潮位轉折）", reason: `接近乾潮轉折點（剩餘 ${minutesUntil} 分鐘），通行條件通常較佳，但轉折後將開始漲潮，請掌握時間。`, countdown_minutes: minutesUntil, countdown_target: next.forecast_time };
  }
  return { level: "GREEN", label: "綠燈安全", reason: `目前為退潮段，距下一次乾潮 ${minutesUntil} 分鐘（${formatLocalTaipei(next.forecast_time)}）；通行條件相對佳，仍請留意現場公告。`, countdown_minutes: minutesUntil, countdown_target: next.forecast_time };
}

async function getHistory(env: Env, requestedStation?: string, limit = 72) {
  await ensureDataSafe(env);
  const stations = await getStations(env);
  const station = await resolveStation(env, requestedStation);
  if (!station) {
    return { station: null, stations, observations: [], forecasts: [] };
  }

  const obsRes = await env.DB.prepare(
    `SELECT obs_time, observed_cm, forecast_cm, residual_cm, wind_speed, wind_direction, air_pressure, sea_temp
     FROM tide_observation
     WHERE station_name = ?
     ORDER BY obs_time DESC
     LIMIT ?`
  ).bind(station, limit).all<any>();

  const nowIso = new Date().toISOString();
  const pastForecasts = await env.DB.prepare(
    `SELECT forecast_time, tide_type, height_cm
     FROM tide_forecast
     WHERE station_name = ? AND forecast_time <= ?
     ORDER BY forecast_time DESC
     LIMIT ?`
  ).bind(station, nowIso, Math.max(24, Math.floor(limit / 2))).all<any>();
  const futureForecasts = await env.DB.prepare(
    `SELECT forecast_time, tide_type, height_cm
     FROM tide_forecast
     WHERE station_name = ? AND forecast_time > ?
     ORDER BY forecast_time ASC
     LIMIT 16`
  ).bind(station, nowIso).all<any>();

  const observations = (obsRes.results ?? []).map((r: any) => ({
    obs_time: r.obs_time,
    obs_time_local: formatLocalTaipei(r.obs_time),
    observed_cm: numOrNull(r.observed_cm),
    forecast_cm: numOrNull(r.forecast_cm),
    residual_cm: numOrNull(r.residual_cm),
    wind_speed: numOrNull(r.wind_speed),
    wind_direction: r.wind_direction ?? null,
    air_pressure: numOrNull(r.air_pressure),
    sea_temp: numOrNull(r.sea_temp),
  })).reverse();

  const mergeForecasts = [...(pastForecasts.results ?? []).reverse(), ...(futureForecasts.results ?? [])];
  const forecasts = mergeForecasts.map((r: any) => ({
    forecast_time: r.forecast_time,
    forecast_time_local: formatLocalTaipei(r.forecast_time),
    tide_type: r.tide_type as TideType,
    height_cm: Number(r.height_cm),
    is_future: r.forecast_time > nowIso,
  }));

  return { station, stations, observations, forecasts, generated_at: nowIso };
}
