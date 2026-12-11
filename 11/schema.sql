-- Cloudflare D1 schema for Kinmen Smart Tide Observation & Decision Support System

DROP TABLE IF EXISTS tide_observation;
DROP TABLE IF EXISTS tide_forecast;

CREATE TABLE IF NOT EXISTS tide_forecast (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  station_name TEXT NOT NULL,
  forecast_time TEXT NOT NULL, -- ISO 8601 datetime string from CWA
  tide_type TEXT NOT NULL,     -- 滿潮 / 乾潮
  height_cm REAL NOT NULL,     -- AboveLocalMSL, cm
  source TEXT NOT NULL DEFAULT 'CWA_F-A0021-001',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (station_name, forecast_time)
);

CREATE INDEX IF NOT EXISTS idx_tide_forecast_station_time
  ON tide_forecast (station_name, forecast_time);

CREATE TABLE IF NOT EXISTS tide_observation (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  station_name TEXT NOT NULL,
  obs_time TEXT NOT NULL,      -- ISO 8601 datetime string from CWA
  observed_cm REAL,            -- converted from TideHeight(m) * 100; null when invalid
  forecast_cm REAL,            -- cosine-interpolated forecast at obs_time
  residual_cm REAL,            -- observed_cm - forecast_cm
  wind_speed REAL,             -- m/s (CWA PrimaryAnemometer.WindSpeed)
  wind_direction TEXT,         -- e.g. NE / 45 degrees text as provided
  air_pressure REAL,           -- hPa
  sea_temp REAL,               -- Celsius
  source TEXT NOT NULL DEFAULT 'CWA_O-B0075-001',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (station_name, obs_time)
);

CREATE INDEX IF NOT EXISTS idx_tide_observation_station_time
  ON tide_observation (station_name, obs_time DESC);
