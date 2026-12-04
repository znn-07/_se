# 用 AI 與 minilib 學習 Lean 4 數學證明

> 把 [`lean-minilib`](lean-minilib/) 當成一座「小而完整、可離線驗證」的數學圖書館，
> 讓 AI 當你的助教，透過 **寫證明 → 編譯 → 看錯誤 → 修正 → 解釋** 的循環學會 Lean。

---

## 這個資料夾有什麼

```text
13/
├── README.md          ← 你現在讀的這份（學習指南）
└── lean-minilib/      ← Lean 4 專案（真正的程式碼）
    ├── lean-toolchain     指定 Lean 版本
    ├── lakefile.toml      建置設定
    ├── Minilib/           定理原始碼（依領域分檔）
    ├── Examples/          可編譯的範例，也是迴歸測試
    ├── doc/               定理總覽、公理清單、開發指南
    └── scripts/           公理稽核、定理清單產生等工具
```

> 注意：`lake` 指令必須在 `lean-minilib/` **裡面**執行。
> 在 `13/` 直接跑 `lake build` 會得到 `no configuration file ...`，因為 `lakefile.toml` 在子資料夾。

---

## 30 秒上手

```powershell
cd lean-minilib
lake build          # 建置函式庫＋範例（第一次會下載 toolchain，較久）
lake exe minilib    # 執行範例程式，印出模組清單
```

成功時最後會看到：

```text
Build completed successfully (647 jobs).
```

（`warning:` 是 linter 提醒，不是錯誤；真正的錯誤會是 `error:`。）

---

## 環境需求

- **Lean 4**：版本由 [`lean-minilib/lean-toolchain`](lean-minilib/lean-toolchain) 指定
  （目前是 `leanprover/lean4:v4.36.0`）。用 [elan](https://github.com/leanprover/elan) 安裝後，
  第一次執行 `lake` 會自動下載對應版本。
- **VS Code**：建議安裝 *Lean 4* 擴充套件。打開 `Minilib/*.lean`，把游標停在證明任一處，
  Infoview 會即時顯示當下的目標（goal）與可用假設，是學 Lean 最重要的工具。
- 不需要 Mathlib；minilib 只依賴 Lean core。

---

## 為什麼用 minilib 學 Lean

- **不依賴 Mathlib**：整庫約 13,000 行、約 1,200 個宣告，規模小到可以整份讀完。
- **公理透明**：全庫只有 4 條自訂公理（排中律 `em`、實數 `Real`、有序域結構、Dedekind 完備性），
  加上 Lean 標準的 `propext`、`Quot.sound`、`Classical.choice`。任何定理都能用
  `#print axioms` 查驗，不會偷偷藏 `sorry`。
- **分層清楚**：上層只依賴下層（例如測度論建在集合與實分析之上），可以按需學習。
- **範例即測試**：`Examples/` 裡每個例子都能編譯，通過 `lake build` 就代表命題成立、API 可用。
- **招牌定理齊全**：算術基本定理、Lagrange 定理、行列式乘法性、微積分基本定理、Basel 問題、
  Cauchy 積分公式、中央極限定理……小庫也涵蓋各領域骨幹。

---

## 建議學習路線

由淺入深，每個階段先讀對應的 `Examples/*.lean`，再回頭看 `Minilib/*.lean` 的證明。

| 階段 | 主題 | 主要模組 | 對應範例 |
|---|---|---|---|
| 1 | 命題邏輯、集合、函數 | `Logic` `Set` `Function` | `Examples/Logic.lean` `Examples/Set.lean` |
| 2 | 數論與組合 | `NumberTheory` `Binomial` `Fibonacci` | `Examples/Axioms.lean` |
| 3 | 代數結構、線性代數 | `Algebra` `GroupHom` `RingHom` `Matrix` `Polynomial` | `Examples/Algebra.lean` `Examples/RingHom.lean` |
| 4 | 實分析、微積分 | `Real` `Limits` `Sequence` `RealAnalysis` `Series` `Exp` `Log` `Trig` `Integral` `FTC` | `Examples/Calculus.lean` `Examples/Series.lean` `Examples/Integral.lean` `Examples/Sqrt.lean` |
| 5 | 拓撲、泛函分析 | `Topology` `GenTopology` `NormedSpace` `Hilbert` | `Examples/Topology.lean` |
| 6 | 測度論、機率 | `SigmaAlgebra` `Measure` `Lebesgue*` `Prob` `CLT` | `Examples/ProbStat.lean` |
| 7 | 複變、幾何、多變數 | `Complex` `Goursat` `FTA` `Geometry` `FDeriv` | `Examples/Complex.lean` `Examples/Geometry.lean` `Examples/FDeriv.lean` |

不確定某個定理在哪個模組？查 [`lean-minilib/doc/theorems.md`](lean-minilib/doc/theorems.md)
（全部已證明定理的總覽），或直接搜尋 `Minilib/` 目錄。

---

## 核心：用 AI 當助教的學習循環

不要叫 AI 一次生出完整證明，而是讓它陪你走完這六步：

1. **選目標**：從 `doc/theorems.md` 或 `Examples/` 挑一個定理，先自己讀懂敘述與定義。
2. **先自己想**：用 `#check`、`#print`、`#print axioms` 探索 API，在紙上寫個證明草稿。
3. **卡住才問 AI**：把「目標敘述＋目前程式碼＋完整錯誤訊息」貼給 AI，要求它**先給提示、不要直接給答案**。
4. **貼回驗證**：把 AI 的建議貼進檔案，用 VS Code Infoview 或 `lake env lean` 立刻編譯。
5. **要求解釋**：通過後請 AI 逐行解釋每個 tactic 為什麼有效，並確認你**自己能重寫一次**。
6. **查公理**：用 `#print axioms 你的定理` 確認沒有多出奇怪的公理或 `sorry`。

關鍵心態：**AI 負責提示與除錯，你負責理解與驗證**。能編譯 ≠ 你懂了，能不看答案重寫才算學會。

---

## 可直接抄的 AI 提示詞

**解釋一段證明**

```text
以下是一段 Lean 4 + minilib 的證明。請逐行用繁體中文解釋每個 tactic 的作用、
當下的 goal 如何變化，以及為什麼這樣寫能關閉目標：

<貼上程式碼>
```

**只給提示、不給答案**

```text
我在 Lean 4 + minilib 裡想證明：
  <敘述>

目前程式碼：
  <程式碼>

錯誤訊息：
  <錯誤>

請只給我「下一步該用什麼 tactic／引理」的提示與理由，不要直接貼完整答案。
答案請使用 minilib 中真實存在的名稱，不要發明不存在的 lemma。
```

**找可用的引理**

```text
在 minilib 的 Minilib.<模組> 中，我想證明 <目標>。
請問有哪些已存在的引理可能有用？請列出名稱、型別與用途。
如果不確定是否存在，請直接說不確定，不要臆測。
```

**除錯**

```text
執行 `lake env lean Playground.lean` 得到以下錯誤：
  <錯誤>

請解釋錯誤的成因，並給出最小幅度的修改建議（一次只改一處）。
```

**出練習題**

```text
請根據 Minilib.<模組> 出 5 題由易到難的 Lean 證明練習，
每題附上目標敘述與一個提示，但不要附答案。
```

---

## 動手練習：建立你的第一個證明檔

在 `lean-minilib/` 底下建立 `Playground.lean`（這個檔不會被 `lake build` 自動納入，適合當練習本）：

```lean
import Minilib

open Minilib

-- 1) 命題邏輯：排中律
example (P : Prop) : P ∨ ¬ P := em P

-- 2) 蘊含消去
example (P Q : Prop) (h : P → Q) (hp : P) : Q := h hp

-- 3) 自然數：定義化計算
example (n : Nat) : n + 0 = n := rfl

-- 4) 檢查某定理依賴哪些公理
#print axioms Minilib.Complex.fta
```

驗證：

```powershell
cd lean-minilib
lake env lean Playground.lean
```

`#print axioms` 應該印出類似：

```text
'Minilib.Complex.fta' depends on axioms:
  [propext, Classical.choice, Real, completeness, em,
   instLinearOrderedFieldReal, Quot.sound]
```

這些都是白名單內的公理——沒有 `sorryAx`，代表證明是完整的。

> 想讓練習變成專案的一部分？把它放進 `Examples/` 並在 `Examples.lean` 匯入，
> 這樣 `lake build` 就會一起建置（`Examples/` 同時是迴歸測試）。

---

## 驗證你的證明

```powershell
cd lean-minilib

lake build                                  # 建置整個函式庫＋範例
lake env lean Playground.lean               # 只檢查單一檔案
lake env lean scripts/AxiomAudit.lean       # 全庫公理稽核（CI 也跑這個）
```

- `lake build` 通過代表型別檢查成功。
- `AxiomAudit.lean` 會檢查 **每一個** 定理、定義與實例；只要出現 `sorryAx`
  或白名單以外的公理就會失敗。這是你「沒有自欺」的最佳保證。
- 在程式裡隨時可用 `#print axioms <定理名>` 單點查核。

---

## AI 使用守則

**該做**

- 要求 AI 先讀定義、先給提示，再逐步補完。
- 每次只改一小步，改完立刻編譯。
- 要求 AI 解釋「為什麼」，而不只是「怎麼寫」。
- 明確告訴 AI：**這是 Lean 4 + minilib，不是 Mathlib**。
- 用 `#check` 確認 AI 提到的引理真的存在。

**不要做**

- 不要相信 AI 憑記憶寫出的 lemma 名稱（很可能來自 Mathlib 或是幻覺）。
- 不要讓它 `import Mathlib`——minilib 不依賴 Mathlib。
- 不要接受 `sorry`、`admit` 或新增 `axiom`；這些會被公理稽核抓到。
- 不要一次貼一整頁生成式證明；錯誤會混在一起，難以學習。
- 不要「能編譯就跳過」；請自己重寫一次並解釋每一步。

---

## 常見問題排錯

| 症狀 | 原因與解法 |
|---|---|
| `no configuration file ... lakefile.toml` | 在 `13/` 執行了。先 `cd lean-minilib`。 |
| 第一次 `lake build` 很久 | 正在下載 Lean toolchain 並編譯，正常。之後會快很多。 |
| 一堆 `warning: ... unused` / deprecated | 只是 linter 提醒，不是錯誤；`error:` 才是失敗。 |
| `unknown identifier` | 可能用了 Mathlib 的名稱。用 `#check`／搜尋 `Minilib/` 找正確名稱。 |
| `failed to synthesize` / 型別推不出來 | 常見於字面值 `0`、`1` 沒有錨定型別，試著加型別註記 `(0 : R)`。 |
| 實數相關定義要求 `noncomputable` | minilib 的 `Real` 是公理化的，不可計算屬正常。 |
| `grind` 不能用 | minilib 透過 `Minilib.Grind` 橋接 core 的 `grind`；`import Minilib` 即可使用。 |
| 想做 codegen／執行計算 | 只有可計算型別（`Nat`、`Int` 等）能算；`Real` 不行。 |

---

## 文件導覽

| 文件 | 內容 |
|---|---|
| [`lean-minilib/README.md`](lean-minilib/README.md) | 模組總表、招牌定理、設計理念 |
| [`lean-minilib/doc/theorems.md`](lean-minilib/doc/theorems.md) | 全部已證明定理總覽（自動產生） |
| [`lean-minilib/doc/dev-guide.md`](lean-minilib/doc/dev-guide.md) | 證明方法、設計取捨、貢獻流程、命名慣例、Mathlib 對照 |
| [`lean-minilib/doc/axioms.md`](lean-minilib/doc/axioms.md) | 各層公理清單 |
| [`lean-minilib/doc/coverage.md`](lean-minilib/doc/coverage.md) | 各數學領域覆蓋盤點 |
| [`lean-minilib/doc/roadmap.md`](lean-minilib/doc/roadmap.md) | 路線圖與階段規劃 |
| [`lean-minilib/doc/changelog.md`](lean-minilib/doc/changelog.md) | 版本歷史 |
| [`lean-minilib/Examples/`](lean-minilib/Examples/) | 可直接編譯的範例，最好的入門讀物 |

---

## 授權

`lean-minilib` 以 [MIT License](lean-minilib/LICENSE) 釋出（Copyright © 2026 ccc-lean）。
