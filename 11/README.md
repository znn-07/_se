# 金門智慧潮汐觀測與決策輔助系統

以 **Cloudflare Workers + D1 + 中央氣象署（CWA）Open Data** 打造的金門潮汐監控儀表板。資料全部來自 CWA 真實 API，不含假資料或 Demo 模擬切換器。

## 線上服務

| 項目 | 連結 |
| --- | --- |
| 儀表板 | https://kinmen-tide-decision-system.fieldnotebook.workers.dev |
| API 根目錄 | https://kinmen-tide-decision-system.fieldnotebook.workers.dev/api/ |
| 立即同步 | `POST` https://kinmen-tide-decision-system.fieldnotebook.workers.dev/api/tide/sync |

- 平台：Cloudflare Workers（`workers.dev`）
- 排程：每小時整點（`0 * * * *`）自動同步 CWA 資料
- 資料庫：Cloudflare D1（`kinmen-tide-db`）

## 系統架構圖

```mermaid
flowchart TB
    subgraph Client["使用者瀏覽器"]
        UI["儀表板 index.html<br/>Chart.js 潮位圖 / 決策燈號 / CSV 匯出"]
    end

    subgraph CF["Cloudflare Workers"]
        W["Worker — src/index.ts<br/>HTTP API + 潮汐決策邏輯"]
        CRON["Cron Trigger<br/>每小時整點"]
        ASSETS["Static Assets<br/>public/（HTML、圖片）"]
    end

    subgraph DATA["Cloudflare D1（kinmen-tide-db）"]
        F[("tide_forecast<br/>潮汐預報")]
        O[("tide_observation<br/>海象觀測")]
    end

    subgraph CWA["中央氣象署 Open Data"]
        F1["F-A0021-001<br/>1 個月潮汐預報"]
        O75["O-B0075-001<br/>潮位／海象觀測"]
        O76["O-B0076-001<br/>測站基本資料"]
    end

    UI -->|"GET /api/tide/*"| W
    UI -.->|"靜態資源"| ASSETS
    W -->|"讀取摘要／歷史"| DATA
    CRON -->|"scheduled()"| W
    W -->|"同步寫入（UPSERT）"| DATA
    W -->|"Authorization=CWA_API_KEY"| F1
    W --> O75
    W --> O76

    classDef cf fill:#f38020,color:#fff,stroke:#c15c0a;
    classDef d1 fill:#0051c3,color:#fff,stroke:#003a8c;
    classDef cwa fill:#0b7285,color:#fff,stroke:#08525f;
    class W,CRON,ASSETS cf;
    class F,O d1;
    class F1,O75,O76 cwa;
```

### 資料流（同步與查詢）

```mermaid
sequenceDiagram
    participant B as 瀏覽器
    participant W as Worker
    participant C as CWA Open Data
    participant D as D1

    Note over W,C: Cron 每小時 或 使用者按下「立即同步」
    W->>C: GET F-A0021-001（潮汐預報）
    W->>C: GET O-B0075-001（海象觀測）
    W->>C: GET O-B0076-001（測站資料）
    C-->>W: JSON
    W->>W: 解析 / 餘弦內插 / 計算暴潮偏差
    W->>D: UPSERT tide_forecast / tide_observation

    B->>W: GET /api/tide/summary
    W->>D: 查詢最新觀測 + 鄰近滿乾潮
    D-->>W: 資料列
    W->>W: 計算燈號、倒數、建議
    W-->>B: JSON（前端渲染儀表板）
```

## 資料來源（真實）

- **潮汐預報 `F-A0021-001`**（1 個月潮汐預報）
  - 解析 `records.TideForecasts[].Location` 中 `LocationName` 含「金門」的站點
  - 取 `Daily[].Time[]` 的 `DateTime` / `Tide` / `TideHeights.AboveLocalMSL`（cm）
- **即時海象觀測 `O-B0075-001`**（潮位－海象站觀測資料）
  - 解析 `records.SeaSurfaceObs.Location[]`；此來源僅提供 `Station.StationID`（水位站 ID），不含站名
  - 取 `StationObsTimes.StationObsTime[]` 的 `DateTime` 與 `WeatherElements`
  - 欄位：`TideHeight`(m)、`TideLevel`、`SeaTemperature`、`Temperature`、`StationPressure`、`PrimaryAnemometer.{WindSpeed,WindScale,WindDirection}`
  - `TideHeight` 原始單位 **公尺(m)**，後端換算為 **公分(cm)**
  - `None`／空值／`<= -90` 視為無效值（不納入偏差計算）；潮高可為負值，故潮汐預報 `TideHeights` 不套用 `-90` 規則，僅濾除 `|值| >= 1000` 的缺值
- **測站基本資料 `O-B0076-001`**（潮位站／海象站 metadata，透過 fileapi）
  - 以 `StationID` 對應，補齊站名、縣市(`CountyName`)、鄉鎮(`TownName`)
  - 觀測站以「縣市＋鄉鎮」命名，與 `F-A0021-001` 站名對齊
  - 金門站點：`1966` 水頭、`1956` 料羅灣、`46787A` 金門資料浮標、`4W21` 料羅灣氣象站

## 功能

- 每小時整點 Cron 自動同步 CWA 資料（Workers `scheduled`）
- 手動「立即同步最新資料」按鈕（`POST /api/tide/sync`）
- D1 儲存潮汐預報與觀測（唯一鍵避免重複寫入）
- 餘弦內插（Cosine Interpolation）推算觀測時刻預報潮高，計算暴潮偏差 `residual_cm = observed_cm - forecast_cm`
- 建功嶼／潮間帶通行決策燈號（綠／黃／紅）與下一次滿／乾潮倒數
- Chart.js 預報潮高 vs 實測潮位對比圖（含滿乾潮節點）
- `residual_cm > 20` 顯示暴潮異常警戒
- 匯出真實資料 CSV 報表

## 技術棧

| 層級 | 技術 |
| --- | --- |
| 執行環境 | Cloudflare Workers（TypeScript） |
| 資料庫 | Cloudflare D1（SQLite） |
| 靜態資產 | Workers Static Assets（`public/`） |
| 排程 | Workers Cron Triggers |
| 前端 | 原生 HTML/CSS/JS + Chart.js |
| 資料來源 | CWA Open Data API |

## 專案結構

```text
11/
  public/
    index.html          # 前端儀表板（靜態資產）
    images/             # 儀表板圖片資源
  src/
    index.ts            # Worker API + CWA 爬蟲／解析／內插／決策
  schema.sql            # D1 資料表結構
  wrangler.jsonc        # Workers／D1／Assets／Cron 設定
  package.json
  tsconfig.json
  README.md
```

## 本機開發（Local）

需求：Node.js 18+（建議 20+）、Cloudflare 帳號、可存取 `F-A0021-001`／`O-B0075-001`／`O-B0076-001` 的 CWA API Key。

```powershell
npm install
```

### 1) 設定本機機密（CWA API Key）

建立 `.dev.vars`（不要提交到 git）：

```powershell
@"
CWA_API_KEY=你的_CWA_API_KEY
"@ | Set-Content -Encoding UTF8 .dev.vars
```

### 2) 建立本機 D1 並套用 schema

```powershell
npx wrangler d1 execute kinmen-tide-db --local --file=./schema.sql
```

### 3) 啟動本機開發伺服器

```powershell
npm run dev
```

開啟終端顯示的網址（通常是 `http://127.0.0.1:8787`）。

### 4) 本機驗證（可選）

```powershell
# 手動觸發同步（會呼叫 CWA 真實 API）
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8787/api/tide/sync"

# 查站點
Invoke-RestMethod "http://127.0.0.1:8787/api/tide/stations"

# 查摘要
Invoke-RestMethod "http://127.0.0.1:8787/api/tide/summary"

# 查歷史
Invoke-RestMethod "http://127.0.0.1:8787/api/tide/history?limit=72"
```

## 部署上線（Cloudflare）

> 正式環境的 `CWA_API_KEY` **只透過 Secret 管理**，請勿寫入 `wrangler.jsonc` 的 `vars`，否則會覆蓋 Secret。

### 1) 登入 Cloudflare

```powershell
npx wrangler login
```

### 2) 建立 D1 資料庫（僅第一次）

```powershell
npx wrangler d1 create kinmen-tide-db
```

將輸出的 `database_id` 回填到 `wrangler.jsonc` 的 `d1_databases[0].database_id`。

### 3) 設定正式環境 CWA API Key（Secret）

```powershell
npx wrangler secret put CWA_API_KEY
```

依提示貼上 CWA API Key（或由 `.dev.vars` 取值後以管線輸入）。

### 4) 套用遠端 D1 schema

```powershell
npm run db:migrate:remote
```

> `schema.sql` 內含 `DROP TABLE`，重跑會清空既有資料；已有正式資料時請改用增量 migration。

### 5) 部署 Worker 與靜態資產

```powershell
npm run deploy
```

部署完成後，Wrangler 會輸出正式網址：  
https://kinmen-tide-decision-system.fieldnotebook.workers.dev

## API 端點

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| `POST` | `/api/tide/sync` | 立即同步 CWA 真實資料並寫入 D1 |
| `GET` | `/api/tide/stations` | 取得金門站點清單 |
| `GET` | `/api/tide/summary?station=...` | 最新觀測、暴潮偏差、決策燈號與倒數 |
| `GET` | `/api/tide/history?station=...&limit=120` | 歷史觀測與滿乾潮預報序列（圖表／CSV 用） |

## 決策邏輯（摘要）

- 以 CWA 真實滿／乾潮預報時間判斷漲退潮階段與距離下一潮汐時間
- 漲潮且距滿潮 ≤ 90 分鐘：紅燈
- 漲潮且距滿潮 ≤ 180 分鐘（或風速偏高）：黃燈
- 退潮段且風速正常：綠燈（轉折前 30 分鐘提示黃燈）
- 風速 ≥ 12 m/s：紅燈優先警示（即時觀測）
- `residual_cm > 20`：畫面顯示暴潮異常警戒

## 注意事項

- CWA API 欄位偶有缺漏或 `-99`／異常值，後端已做容錯與過濾；各資料源 JSON 根鍵大小寫不一（`records`／`Records`／`cwaopendata`）皆已容錯。
- `O-B0075-001` 不含站名，站名／縣市／鄉鎮依賴 `O-B0076-001`；若該來源暫時失敗，會退回內建金門站點對照。
- 不同站點／時段的觀測欄位可用性可能不同（例如潮位有值但海溫缺值），前端會顯示 `--`。
- 若 `summary` 顯示資料不足，請先按「立即同步最新資料」並確認 API Key 權限。
