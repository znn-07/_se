# 用 AI 與 minilib 學習 Lean 4 數學證明

> 一份「邊寫邊驗證」的 Lean 4 自學指南：以極簡數學庫 **minilib** 為教材，
> 用 **OpenCode / LLM** 當助教，在 **VS Code + InfoView** 的即時回饋中，
> 一步步把紙上的數學證明變成機器可檢查的形式化證明。

![Lean 4](https://img.shields.io/badge/Lean-4.36.0-blue)
![Lake](https://img.shields.io/badge/build-Lake-informational)
![License](https://img.shields.io/badge/license-MIT-green)

---

## 目錄

1. [專案簡介 (Overview)](#1-專案簡介-overview)
2. [環境搭建與安裝 (Environment Setup)](#2-環境搭建與安裝-environment-setup)
3. [學習路徑與核心模組 (Learning Path & Modules)](#3-學習路徑與核心模組-learning-path--modules)
4. [經典證明範例實作 (Code Examples & Proof Walkthrough)](#4-經典證明範例實作-code-examples--proof-walkthrough)
5. [AI 輔助證明工作流 (AI-Assisted Workflow)](#5-ai-輔助證明工作流-ai-assisted-workflow)
6. [常見問題與排坑 (Troubleshooting)](#6-常見問題與排坑-troubleshooting)
7. [附錄：文件導覽與授權](#7-附錄文件導覽與授權)

---

## 1. 專案簡介 (Overview)

本專案是一套以 **Lean 4** 學習形式化數學的實作環境與方法論，建立在
GitHub 專案 [`ccc-lean/lean-minilib`](https://github.com/ccc-lean/lean-minilib)（作者 ccckmit）之上。
它結合三個支柱：

| 支柱 | 角色 |
|---|---|
| **minilib** | 教材與題庫。一個不依賴 Mathlib 的「小型 mathlib」，涵蓋邏輯、集合、數論、代數、分析、拓撲、測度、機率、複變等骨幹定理。 |
| **Lean 4 + Lake** | 裁判。把你寫的證明交給 kernel 做型別檢查，對就是對，錯就是錯，不接受含糊。 |
| **OpenCode / LLM** | 助教。理解你的目標、提示下一個 tactic、解釋錯誤訊息，但**不替你理解**。 |

**學習理念：AI 負責提示與除錯，你負責理解與驗證。**
能編譯只代表 Lean 接受了這個證明；能不看答案重寫一次、並解釋每個 tactic 為何有效，才代表你學會了。

### 為什麼選 minilib

- **小而成體系**：約 13,000 行、約 1,200 個宣告，規模足以整份讀完。
- **公理透明**：全庫只有 4 條自訂公理（排中律 `em`、實數 `Real`、有序域結構、Dedekind 完備性），
  加上 Lean 標準的 `propext`、`Quot.sound`、`Classical.choice`。任何定理都能用 `#print axioms` 查驗。
- **沒有 `sorry`**：CI 對每個定理、定義、實例做公理稽核，混入 `sorryAx` 或白名單外公理即失敗。
- **分層清楚**：上層只依賴下層，可依主題循序學習。

> **重要澄清：minilib 不依賴 Mathlib。**
> 你在其他地方看到的 Lean 教學常假設有 Mathlib，因此會用到 `ring`、`linarith`、`use`、
> `by_contra`（tactic 版）等。這些在 minilib 中**不存在**；本庫使用 core 的
> `grind`（透過 `Minilib.Grind` 橋接）、`ring_ac` 以及庫內定理來取代。
> 本文件會在 [§4.4](#44-常用-tactic-速查minilib-對照) 給你完整對照表。

---

## 2. 環境搭建與安裝 (Environment Setup)

### 2.1 前置需求

| 工具 | 用途 | 備註 |
|---|---|---|
| [Git](https://git-scm.com/) | 取得專案 | |
| [elan](https://github.com/leanprover/elan) | Lean 工具鏈管理器 | 依 `lean-toolchain` 自動下載對應版本 |
| **Lean 4** | 定理證明器 | 本專案指定 `leanprover/lean4:v4.36.0` |
| **Lake** | Lean 官方建構工具 | 隨 Lean 一起安裝 |
| **VS Code** | 編輯器 | 需安裝 *Lean 4* 擴充套件 |

> 不需要另外安裝 Mathlib。minilib 只依賴 Lean core。

### 2.2 取得專案並建置

```bash
# 1. 取得專案
git clone https://github.com/ccc-lean/lean-minilib.git

# 2. 進入專案（Lake 指令必須在此目錄執行）
cd lean-minilib

# 3. 建置函式庫與全部範例
lake build
```

建置成功時，最後一行會類似：

```text
Build completed successfully (647 jobs).
```

> 第一次 `lake build` 會下載 Lean toolchain 並完整編譯，可能需要數分鐘；
> 之後有快取，會快很多。`warning:` 是 linter 提醒，**不是錯誤**；只有 `error:` 代表失敗。

### 2.3（選用）Mathlib 快取：`lake exe cache get`

如果你的專案**依賴 Mathlib**，下載預編譯快取可以大幅加速首次建置：

```bash
lake exe cache get
```

> **對 lean-minilib 而言，這一步不適用。**
> minilib 的 `lake-manifest.json` 沒有任何外部套件，專案也未提供 `cache` executable，
> 因此直接執行會得到 `error: unknown executable cache`。這不是環境壞掉，而是此庫刻意
> 保持零依賴。只有當你把本專案擴充成使用 Mathlib 的專案時，才需要（也才能）執行它。

### 2.4 VS Code 設定與啟動 InfoView

1. 在 VS Code 的擴充套件市集安裝 **Lean 4**（`leanprover.lean4`）。
2. 用 VS Code **開啟 `lean-minilib` 資料夾**（不是上層資料夾）。
3. 開啟任一 `.lean` 檔（例如 `Minilib/Logic.lean`），等待右下角 Lean server 啟動完成。
4. 將游標停在證明中的任一位置，**InfoView** 會顯示當下的：
   - **Tactic state / Proof state**：目前的目標（goal）與可用假設（context）；
   - **Goals accomplished** 或 **No goals**：表示此段證明已關閉。

若面板沒出現，可用命令面板（`Ctrl+Shift+P`）搜尋 `Lean 4: Show InfoView`。

### 2.5 驗證環境

```bash
lake exe minilib
```

應會印出 `minilib v1.165: ...` 與一長串模組名稱，代表工具鏈、建置與執行檔都正常。

---

## 3. 學習路徑與核心模組 (Learning Path & Modules)

### 3.1 目錄結構

```text
lean-minilib/
├── lean-toolchain          # 指定 Lean 版本：leanprover/lean4:v4.36.0
├── lakefile.toml           # Lake 建置設定（library / executable / defaultTargets）
├── lake-manifest.json      # 依賴清單（本庫為空，代表零外部依賴）
├── Minilib.lean            # 函式庫根模組：import 所有 Minilib/* 子模組
├── Main.lean               # `lake exe minilib` 的進入點
├── Minilib/                # ★ 定理原始碼，依數學領域分檔（約 200 個模組）
│   ├── Logic.lean          # 命題／一階邏輯、排中律、反證法、雙重否定
│   ├── Set.lean            # 謂詞式集合：併、交、補、映像、原像
│   ├── Algebra.lean        # 群、環、交換環、域；ring_ac 迷你 tactic
│   ├── NumberTheory.lean   # 算術基本定理、Bézout、CRT、Fermat/Euler/Wilson
│   ├── Real.lean           # 公理化實數、Archimedean、√2
│   ├── Limits.lean         # ε-δ 極限、連續、導數（和、積、商、鏈式法則）
│   ├── RealAnalysis.lean   # EVT、IVT、Rolle、MVT、L'Hôpital、Taylor
│   ├── Series.lean         # 比較／比值／交錯判別法、exp 級數
│   ├── Integral.lean       # Riemann 積分
│   ├── FTC.lean            # 微積分基本定理、分部積分
│   ├── Topology.lean       # 度量拓撲、Heine–Borel、緊集最大值定理
│   ├── Measure.lean        # 測度、Lebesgue 積分、收斂定理
│   ├── Prob.lean           # 機率空間公理、Bayes、獨立性
│   ├── Complex.lean        # 複數域、共軛、模長
│   ├── Goursat.lean        # 複變：Goursat 定理
│   └── FTA.lean            # 代數基本定理
├── Examples/               # ★ 可編譯範例，同時是迴歸測試（最好的入門讀物）
│   ├── Logic.lean
│   ├── Set.lean
│   ├── Algebra.lean
│   ├── RingHom.lean
│   ├── Calculus.lean
│   ├── Series.lean
│   ├── Integral.lean
│   ├── Topology.lean
│   ├── ProbStat.lean
│   ├── Complex.lean
│   └── ...
├── doc/                    # 定理總覽、公理清單、開發指南、路線圖
└── scripts/                # 公理稽核、定理清單產生、可讀性預算檢查
```

### 3.2 建議學習路徑

由淺入深；每個階段先讀 `Examples/*.lean`（看怎麼用），再回頭讀 `Minilib/*.lean`（看怎麼證）。

| 階段 | 主題 | 主要模組 | 對應範例 |
|---|---|---|---|
| 1 | 命題邏輯、集合、函數 | `Logic` `Set` `Function` | `Examples/Logic.lean` `Examples/Set.lean` |
| 2 | 數論與組合 | `NumberTheory` `Binomial` `Fibonacci` | `Examples/Axioms.lean` |
| 3 | 代數結構、線性代數 | `Algebra` `GroupHom` `RingHom` `Matrix` `Polynomial` | `Examples/Algebra.lean` `Examples/RingHom.lean` |
| 4 | 實分析與微積分 | `Real` `Limits` `Sequence` `RealAnalysis` `Series` `Integral` `FTC` | `Examples/Calculus.lean` `Examples/Series.lean` `Examples/Integral.lean` |
| 5 | 拓撲與泛函分析 | `Topology` `GenTopology` `NormedSpace` `Hilbert` | `Examples/Topology.lean` |
| 6 | 測度論與機率 | `SigmaAlgebra` `Measure` `Lebesgue*` `Prob` `CLT` | `Examples/ProbStat.lean` |
| 7 | 複變、幾何、多變數 | `Complex` `Goursat` `FTA` `Geometry` `FDeriv` | `Examples/Complex.lean` `Examples/Geometry.lean` |

### 3.3 從哪裡開始

- **完全新手**：`Examples/Logic.lean` → `Minilib/Logic.lean`。
- **想看戰術怎麼用**：`Examples/Algebra.lean`（含自訂型別的 `Ring` 實例）。
- **想看大定理怎麼拆**：`Minilib/RealAnalysis.lean`、`Minilib/Integral.lean`。
- **想查某定理在哪**：`doc/theorems.md`（全部已證明定理總覽）。

---

## 4. 經典證明範例實作 (Code Examples & Proof Walkthrough)

以下程式碼皆直接取自 minilib（或經 `lake env lean` 實際驗證），可直接貼進練習檔。

### 4.1 邏輯：排中律、反證法、雙重否定

`Minilib/Logic.lean` 以排中律 `em` 為唯一公理，其餘全由它導出：

```lean
namespace Minilib

/-- 排中律：每個命題非真即假。 -/
axiom em (p : Prop) : p ∨ ¬ p

/-- 反證法。 -/
theorem by_contra {p : Prop} (h : ¬ p → False) : p := by
  cases em p with
  | inl hp => exact hp
  | inr hnp => exact absurd hnp h

/-- 雙重否定消去。 -/
theorem dne {p : Prop} (h : ¬ ¬ p) : p := by
  refine by_contra fun hn => h ?_
  exact fun hp => hn hp

end Minilib
```

**逐步拆解 `by_contra`**

| 步驟 | 程式碼 | 說明 |
|---|---|---|
| 1 | `cases em p with` | 對 `p ∨ ¬p` 分兩種情況（`inl` / `inr`）。 |
| 2 | `\| inl hp => exact hp` | 若 `p` 成立，直接以假設 `hp` 關閉目標 `p`。 |
| 3 | `\| inr hnp => exact absurd hnp h` | 若 `¬p` 成立，`h : ¬p → False` 給出 `False`；`absurd hnp h` 由矛盾證明任何命題。 |

**逐步拆解 `dne`**

| 步驟 | 程式碼 | 說明 |
|---|---|---|
| 1 | `refine by_contra fun hn => h ?_` | 用反證法證 `p`：假設 `hn : ¬p`，只需證 `False`。 |
| 2 | `exact fun hp => hn hp` | 由 `h : ¬¬p` 得 `¬p → False`，即 `fun hp => hn hp`，正好提供 `False`。 |

直接使用這些定理：

```lean
import Minilib
open Minilib

example (P : Prop) : P ∨ ¬ P := em P
example (P : Prop) : ¬ ¬ P → P := fun h => dne h
example (P : Prop) : ¬ ¬ P → P := fun h => by_contra (fun hn => h hn)
```

> 注意：`by_contra` 在 minilib 是**定理**，用法是 `exact by_contra (fun hn => ...)`；
> 它**不是** tactic。Mathlib 教學裡的 `by_contra h` tactic 寫法在此不適用。

### 4.2 代數：群的左消去律

`Minilib/Algebra.lean` 中，`Group` 只給最少的公理，其餘性質全靠推導：

```lean
namespace Group

variable {G : Type} [Group G]

/-- 左消去律。 -/
theorem mul_left_cancel (a x y : G) (h : a * x = a * y) : x = y :=
  calc x = one * x := (one_mul x).symm
    _ = (inv a * a) * x := by rw [mul_left_inv]
    _ = inv a * (a * x) := mul_assoc _ _ _
    _ = inv a * (a * y) := by rw [h]
    _ = (inv a * a) * y := (mul_assoc _ _ _).symm
    _ = one * y := by rw [mul_left_inv]
    _ = y := one_mul y

end Group
```

**逐步拆解 `calc` 等式鏈**

| 步驟 | 程式碼 | 說明 |
|---|---|---|
| 1 | `x = one * x` | 由單位元公理 `one_mul` 反向使用（`.symm`）。 |
| 2 | `(inv a * a) * x` | 用左反元素公理 `mul_left_inv : inv a * a = one` 改寫。 |
| 3 | `inv a * (a * x)` | 結合律 `mul_assoc`。 |
| 4 | `inv a * (a * y)` | 套用假設 `h : a * x = a * y`。 |
| 5 | `(inv a * a) * y` | 結合律反向（`.symm`）。 |
| 6 | `one * y` | 再次用 `mul_left_inv`。 |
| 7 | `y` | 用 `one_mul` 收尾。 |

`calc` 的價值在於：**每一步只改一個地方**，理由與方向並列，讀起來就像紙筆證明。
接著 `mul_right_inv`、`inv_unique`、`inv_inv` 等定理都能由它一行推出：

```lean
theorem inv_inv (a : G) : inv (inv a) = a :=
  inv_unique (mul_left_inv (inv a)) (mul_left_inv a)
```

### 4.3 自己動手：最小 tactic 範例（已驗證）

建立 `lean-minilib/Playground.lean`（此檔不會被 `lake build` 自動納入，適合當練習本）：

```lean
import Minilib

open Minilib

-- rcases + exact：交換合取
example (p q : Prop) (h : p ∧ q) : q ∧ p := by
  rcases h with ⟨hp, hq⟩
  exact ⟨hq, hp⟩

-- cases：交換析取
example (p q : Prop) (h : p ∨ q) : q ∨ p := by
  cases h with
  | inl hp => exact Or.inr hp
  | inr hq => exact Or.inl hq

-- rw：改寫
example (n : Nat) : n + 0 = n := by
  rw [Nat.add_zero]

-- omega：線性算術
example (n : Nat) : n ≤ n + 1 := by omega

-- grind：交換環上的恆等式（minilib 用 grind 取代 Mathlib 的 ring）
variable {R : Type} [CommRing R]
example (a b c : R) : (a + b) * c - b * c = a * c := by
  grind
```

驗證：

```bash
lake env lean Playground.lean
```

沒有輸出、退出碼為 0，代表全部通過。

> 存在量詞請用 `exact ⟨見證, 證明⟩` 或 `refine ⟨?_, ?_⟩`；
> minilib / core 沒有 Mathlib 的 `use` tactic。

### 4.4 常用 tactic 速查（minilib 對照）

| Tactic | 用途 | minilib 是否可用 | 備註／替代 |
|---|---|---|---|
| `intro` | 引入假設／∀ | ✅ core | |
| `exact` | 以項關閉目標 | ✅ core | |
| `apply` / `refine` | 套用引理、留下子目標 | ✅ core | `refine ⟨?_, ?_⟩` 很常用 |
| `cases` | 拆解 `∨`、`∧`、`∃`、歸納型別 | ✅ core | minilib 風格慣用 `cases ... with` |
| `rcases` | 結構化拆解 | ✅ core | `rcases h with ⟨hp, hq⟩` |
| `rw` | 等式改寫 | ✅ core | 方向用 `←` |
| `simp` | 化簡 | ✅ core | minilib 偏好 `simp only [ ... ]` |
| `omega` | 線性算術（Nat/Int） | ✅ core | |
| `grind` | 環恆等式、線性不等式 | ✅（透過 `Minilib.Grind`） | 取代 Mathlib 的 `ring` / `linarith` |
| `ring_ac` / `ring_ac_cancel` | minilib 自製的代數正規化 | ✅ `Algebra` 內 | 較舊，新證明建議用 `grind` |
| `calc` | 等式／不等式鏈 | ✅ core | minilib 大量使用 |
| `ring` | 環恆等式 | ❌ Mathlib | 用 `grind` |
| `linarith` | 線性不等式 | ❌ Mathlib | 用 `grind` |
| `use` | 存在量詞見證 | ❌ Mathlib | 用 `exact ⟨_, _⟩` |
| `by_contra`（tactic） | 反證 | ❌ Mathlib | 用定理 `Minilib.by_contra` |

---

## 5. AI 輔助證明工作流 (AI-Assisted Workflow)

### 5.1 證明迴圈（Proof Loop）

```mermaid
flowchart LR
  A[選定目標定理] --> B[自己讀定義與敘述]
  B --> C{卡住了?}
  C -- 否 --> D[寫 tactic／calc]
  C -- 是 --> E[問 AI：給下一步提示]
  E --> D
  D --> F[VS Code InfoView / lake env lean]
  F -->|有錯誤或殘餘 goal| E
  F -->|Goals accomplished| G[請 AI 逐步解釋]
  G --> H[自己重寫一次 + #print axioms]
  H --> A
```

核心原則：**AI 只給「下一步」與「為什麼」，不直接給整份答案。**
每次只改一小段，改完立刻讓 Lean 檢查。

### 5.2 六步流程

1. **選目標**：從 `doc/theorems.md` 或 `Examples/` 挑一個定理。
2. **先自己想**：用 `#check`、`#print` 探索 API，在紙上寫草稿。
3. **卡住才問 AI**：貼上「目標＋目前程式碼＋完整錯誤訊息」，要求給提示而非答案。
4. **貼回驗證**：把建議貼進檔案，看 InfoView 的 goal 如何變化。
5. **要求解釋**：通過後請 AI 逐行解釋，並確認你能自己重寫。
6. **查公理**：用 `#print axioms <你的定理>` 確認沒有 `sorryAx` 或額外公理。

### 5.3 提示詞範本

**只給提示、不給答案**

```text
我在 Lean 4 + minilib（不是 Mathlib）裡想證明：
  <貼上目標>

目前的程式碼：
  <貼上程式碼>

Lean 回報：
  <貼上完整錯誤或目前的 goal>

請只給我「下一步該用哪個 tactic 或哪條定理」的提示與理由，不要直接貼完整答案。
請使用 minilib 中真實存在的名稱；不確定時請明說，不要臆測。
```

**解釋一段證明**

```text
以下是一段 Lean 4 + minilib 的證明。請逐行用繁體中文解釋：
每個 tactic 的作用、當下的 goal 如何變化、以及為什麼能關閉目標。
最後用一張表整理「步驟 → tactic → 效果」。

<貼上程式碼>
```

**除錯（最小修改）**

```text
執行 `lake env lean Playground.lean` 得到以下錯誤：
  <貼上錯誤>

請解釋錯誤成因，並給出「一次只改一處」的最小修改建議。
```

**搭配 InfoView 判讀**

```text
VS Code InfoView 目前顯示：
  Goals:
  <貼上 goal 與 context>

我已經有假設 <列出假設>。請問距離關閉這個 goal 還差哪一步？
請給提示，不要直接給解答。
```

### 5.4 讀懂 InfoView 的回饋

| InfoView 顯示 | 意義 | 下一步 |
|---|---|---|
| `Goals accomplished` / `No goals` | 此段證明已關閉 | 收尾、請 AI 解釋、自己重寫 |
| 一個或多個 goal，context 有假設 | 尚未完成 | 看目標形狀選 tactic（`cases`／`rw`／`apply`…） |
| 出現 `⊢ False` | 走到矛盾 | 找出矛盾的兩個假設，用 `exact absurd ...` 或 `contradiction` |
| 錯誤 `unknown tactic` / `unknown identifier` | 用了不存在的東西（常見：Mathlib 名稱） | 查 [§4.4](#44-常用-tactic-速查minilib-對照) 或請 AI 用 minilib 名稱 |
| `unsolved goals` | 還有子目標沒關 | 逐一 `·`／`case` 處理，或補 `exact` |

### 5.5 驗證與公理稽核

```bash
cd lean-minilib

lake build                                  # 建置整個函式庫＋範例
lake env lean Playground.lean               # 只檢查單一檔案
lake env lean scripts/AxiomAudit.lean       # 全庫公理稽核（CI 也跑這個）
```

在檔案中隨時可查單一定理：

```lean
#print axioms Minilib.Complex.fta
```

輸出（皆為白名單公理，無 `sorryAx`）：

```text
'Minilib.Complex.fta' depends on axioms:
  [propext, Classical.choice, Real, completeness, em,
   instLinearOrderedFieldReal, Quot.sound]
```

---

## 6. 常見問題與排坑 (Troubleshooting)

### 6.1 `Imports are out of date`

**症狀**：VS Code 顯示 `Imports are out of date`，或語法提示、跳轉失效。

**原因**：`.olean` 編譯產物與原始碼不同步（改過檔案、切換分支、剛 clone）。

**解法**（擇一，建議都做）：

1. 命令面板（`Ctrl+Shift+P`）→ **`Lean 4: Restart File`**（必要時再用 `Lean 4: Restart Server`）。
2. 在終端機執行 `lake build` 重新產生 `.olean`。

### 6.2 PowerShell：`lake : 無法辨識命令`

**症狀**：`lake : The term 'lake' is not recognized ...`。

**原因**：`lake.exe`（隨 elan 安裝在 `%USERPROFILE%\.elan\bin`）不在 `PATH`。

**解法（目前工作階段）**：

```powershell
$env:Path += ";$env:USERPROFILE\.elan\bin"
lake --version
```

**解法（永久，重新開啟終端機後生效）**：

```powershell
[Environment]::SetEnvironmentVariable(
  "Path",
  [Environment]::GetEnvironmentVariable("Path", "User") + ";$env:USERPROFILE\.elan\bin",
  "User"
)
```

### 6.3 `no configuration file ... lakefile.toml`

**症狀**：在錯誤的目錄執行 `lake build`。

**原因**：`lakefile.toml` 位於 `lean-minilib/` 內，不在上層資料夾。

**解法**：

```bash
cd lean-minilib
lake build
```

### 6.4 `unknown executable cache`

**症狀**：執行 `lake exe cache get` 出現 `error: unknown executable cache`。

**原因**：這是 Mathlib 專案才有的快取指令；lean-minilib 零外部依賴，沒有 `cache` executable。

**解法**：直接略過，改用 `lake build`。只有在你額外加入 Mathlib 依賴後才需要快取。

### 6.5 `warning:` 與 `error:` 的差別

- `warning:`（例如 unused variable、deprecated）**不影響建置**，只是提示。
- `error:` 才會讓 `lake build` 失敗，必須修正。

### 6.6 `unknown identifier` / `unknown tactic`

**原因**：多半是用了 Mathlib 才有的名稱或 tactic（`ring`、`linarith`、`use`、`by_contra` tactic…）。

**解法**：

- 先 `#check <名稱>` 確認是否真的存在。
- 對照 [§4.4 速查表](#44-常用-tactic-速查minilib-對照)。
- 問 AI 時務必強調「Lean 4 + minilib，不是 Mathlib」。

### 6.7 證明過了，但我想確認沒有作弊

```lean
#print axioms 你的定理名稱
```

或跑全庫稽核：

```bash
lake env lean scripts/AxiomAudit.lean
```

出現 `sorryAx` 或白名單外公理就是不合格。

### 6.8 實數相關程式碼要求 `noncomputable`

**原因**：minilib 的 `Real` 是**公理化**的（不是由有理數建構），因此不可計算。

**解法**：這是正常的；在定義前加 `noncomputable` 即可，不影響定理正確性。

### 6.9 第一次建置很久

**原因**：正在下載 Lean toolchain 並編譯整個函式庫與範例。

**解法**：耐心等一次；之後有 `.lake` 快取會快很多。可用 `lake build` 增量建置。

---

## 7. 附錄：文件導覽與授權

### 7.1 延伸文件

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

### 7.2 建置與 CI 會跑的指令

```bash
lake build                                   # 函式庫＋範例
lake env lean scripts/AxiomAudit.lean        # 公理稽核
python3 scripts/gen_theorems.py --check      # 定理清單是否同步
./scripts/budget.sh                          # 可讀性預算（單檔 ≤ 1,000 行）
```

### 7.3 授權

`lean-minilib` 以 [MIT License](lean-minilib/LICENSE) 釋出（Copyright © 2026 ccc-lean）。
