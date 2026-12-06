# 資料品質與可信度監控中心｜工程基準 v1

更新日期：2026-12-05  
Repository：MikeChou/tw-foreign-flow-center  
基準分支：main（建立本功能分支時的最新版本）

## 1. 產品目標

在既有「台股外資籌碼監測中心」內建置唯一的資料品質子系統，涵蓋歷史資料、每日新增資料、分析計算、異常處理與品質總覽。此文件是實作與驗收基準，不另建平行產品。

## 2. 現有資產盤點（已確認）

### 資料表
- `daily_snapshots`：每日核心籌碼快照，主鍵 `trade_date`。
- `market_daily_snapshots`：上市／上櫃獨立市場快照，主鍵 `(market, trade_date)`。
- `market_index_history`：官方加權與櫃買指數收盤歷史，主鍵 `trade_date`。

### API / 程式
- `/api/cron`：每日抓取並分別保存市場快照，核心快照目前以上市現貨與台指期同日且可存檔為核心條件。
- `/api/history`：讀取 compact history view、官方指數歷史及 index-only sessions；缺少核心籌碼的日期不會偽造籌碼值。
- `/api/dashboard`：讀取新鮮且符合 schema 的核心快照，否則回退官方即時來源。
- `/api/admin/data-quality`：CRON_SECRET 保護的唯讀品質稽核 API，檢查六項核心指標、來源日期、上市／上櫃快照覆蓋及官方指數日期。
- `/api/admin/index-audit?year=YYYY&month=MM`：CRON_SECRET 保護的唯讀月度官方指數核對器，比對 TWSE、TPEx 日期、收盤值與來源日期；不寫入資料。
- `/api/admin/index-audit-range?year=2023&month=12&endYear=YYYY&endMonth=MM&limit=6`：CRON_SECRET 保護的分批歷史核對器，每次最多六個月，回傳 `nextCursor` 供續跑；唯讀、不覆寫資料。
- `/api/admin/data-quality` GET：唯讀品質稽核；POST：將本次稽核異常 upsert 至 `data_quality_issues`，不覆寫來源快照，並保留既有處理狀態。
- `/admin/data-quality`：伺服器端唯讀品質總覽頁，直接讀取資料庫，不把服務密鑰送至瀏覽器。Vercel 專案目前啟用 SSO protection `all_except_custom_domains`，管理頁應使用受保護的 Vercel deployment URL。
- `/api/admin/backfill-indices`：舊補檔入口已退役（HTTP 410），避免誤用舊批次寫入流程。
- `lib/market-index.ts`：TWSE `MI_5MINS_HIST` 與 TPEx `indexInfo/inx` 月資料解析器，輸出 `{date, close}`；每日 Cron 已分別更新兩個市場最新官方指數，保留另一市場既有值。
- `lib/analysis.ts`：六指標 × 雙指數 × 三個 horizon 共 36 組分析；每組輸出 Pearson 與 Spearman。獨立 fixture 已檢查樣本數、係數範圍、日期錯配及 index-only sessions。

## 3. 資料庫現況基線（2026-12-05 查詢）

- `daily_snapshots`：SQL 精確查詢 726 筆，日期 2023-12-05 至 2026-12-04。
- `market_index_history`：729 筆，日期 2023-12-01 至 2026-12-04；加權及櫃買收盤欄位皆非 NULL。
- `daily_snapshots` 的 `marginShortBalance.value` 有 1 筆 NULL；既有紀錄註明來源日不可用，不能視為 0。
- Supabase table metadata 的估計 rows 與 SQL count 有差異，正式報告以精確 SQL count 為準。
- 上述僅是結構與缺值檢查，不代表逐筆官方數值已完成核對。

## 4. 五個功能模組

1. **歷史資料品質稽核**：以官方來源為基準，按月份／交易日核對指數與六項指標；產生差異、缺漏、日期錯位及來源不可用清單。修復前先留存原值及證據。
2. **每日資料品質閘門**：每次 Cron 執行後檢查來源日期、必需欄位、數值型態、合理性、跨表一致性及重複／缺漏；未通過時標示失敗或部分成功，不得把缺值轉成零。
3. **分析計算驗證**：以獨立測試資料驗證同日、次日、五交易日報酬；明確定義訊號日期、報酬起訖日、部位類指標採用每日變化量、交易日序列與缺值配對規則。
4. **異常追蹤與修復**：保留每次檢查結果、異常代碼、來源、嚴重度、首次／最近發現時間、處理狀態及修復證據；修復採可追溯、可重跑方式。
5. **品質監控總覽**：顯示最近檢查時間、歷史覆蓋率、各資料源完整性、未解異常、每日閘門狀態及計算驗證狀態。

## 5. 品質狀態定義

- `passed`：所有適用檢查通過。
- `warning`：資料可用但有已知限制或非阻斷異常。
- `failed`：關鍵日期錯位、必要資料缺漏、解析失敗或跨表矛盾。
- `unavailable`：官方來源明確無資料或不可取得；不得改寫為數值 0。
- `not_checked`：尚未執行該檢查；不得宣稱通過。

## 6. 交付順序

- DQ-1：現有功能盤點、品質規則、資料庫狀態與歷史稽核基準。
- DQ-2：單月與分批歷史核對 API 均已建立；2023-12 起全期間逐月跑批仍待透過受保護的執行環境實際觸發並保存報告。
- DQ-3：Cron 核心快照品質閘門已加入；異常追蹤表 migration 與 POST upsert 寫入流程已建立，正式 DB migration 尚未套用，因此寫入尚未驗證。
- DQ-4：六指標相關性／報酬 horizon 獨立 fixture 已建立；需以最新 CI 確認完整 build。
- DQ-5：唯讀品質 API 與伺服器端總覽頁已建立；Vercel 專案 SSO protection 已啟用，尚待以受保護的登入工作階段實際驗收頁面。
- DQ-6：整合測試、Preview 驗收、Production 發布（需另行核准）。

## 7. 安全與發布原則

- 不在未取得官方來源證據前批次覆寫正式歷史值。
- 不將 Supabase secret、Cron secret 或其他憑證寫入程式碼、文件或日誌。
- 所有 schema 變更採新增 migration；不刪除既有歷史資料。
- 先在功能分支完成測試與 Preview；Production 發布前由決策者核准。
- 每個階段分別標示：程式完成、測試通過、Preview 部署、Production 部署、功能驗收。

## 8. 首批已知待查項目

- 逐月執行 2023-12 至最新月份的官方指數核對；分批 API 已建立，但全期間報告尚未實際執行。
- 對正式資料庫套用異常追蹤 migration 前，需確認使用者核准；目前未套用，POST 寫入 API 尚無法完成資料庫驗證。
- 以受保護的 Vercel SSO 工作階段驗收 `/admin/data-quality` 與 API；本輪外部請求工具無法穿透 Preview SSO，因此尚未宣稱端到端驗收。
- 釐清 2023-12-26 融券資料 unavailable 的官方來源狀況；缺值持續保留，不視為 0。
- 五交易日報酬以訊號日後第 5 個指數觀測值計算；獨立測試已涵蓋該定義。
