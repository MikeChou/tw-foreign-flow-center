# 測試紀錄｜台股外資籌碼監測中心 v0.2.1

日期：2026-12-01

## 本次修正

1. 修正 TWSE MI_MARGN 與 TWT93U 的 RWD API 路徑，改用 `/rwd/zh/marginTrading/`。
2. TWT93U 同時包含融券與借券賣出欄位；改為取借券賣出區段的第 13 欄（零起算 index 12，欄位標示「當日餘額」），逐股加總，單位為股，避免誤讀第一組融券「今日餘額」。
3. MI_MARGN 改為以 `selectType=ALL` 取得逐股資料，依「融券今日餘額」欄位加總，並標示單位為張。
4. API 回應可能包含多個 tables，解析器改為依最少欄位數挑選逐股明細表，避免誤取摘要表。
5. 日期解析新增 `YYYY/MM/DD` 及其他四位西元年分隔格式支援；查詢日期改以 Asia/Taipei 時區產生。
6. 增加期交所 FINI 彙總資料的解讀警語：彙總淨部位不代表每家機構的個別策略或其全部市場部位。
7. 現貨與期貨日期不一致時，`tradeDate` 設為 null 且不寫入資料庫；指數日期若不一致則顯示警告。
8. Supabase SQL 明確授予訪客 SELECT 權限並撤銷 anon/authenticated 的寫入權限；Cron 使用 service role 寫入。
9. Cron 改為 UTC 16:30（台北時間次日 00:30），避開 TWT93U 官方檔案交易日 23:30 的產製時間。

## 測試紀錄

| 項目 | 結果 | 說明 |
|---|---|---|
| ZIP 解壓與專案結構 | 通過 | 專案檔案可正常解壓與讀取 |
| Node.js / npm | 通過 | Node.js v22.16.0；npm 10.9.2 |
| TypeScript / TSX 語法轉譯 | 通過 | 6 個 `.ts` / `.tsx` 檔案，0 項語法診斷 |
| JSON 設定檔 | 通過 | package.json、tsconfig.json、vercel.json、.eslintrc.json 格式有效 |
| 模擬資料 smoke test | 通過 | 模擬 T86、TAIFEX、TWT93U、MI_MARGN、FMTQIK 回應；驗證欄位加總、單位、分數及日期不一致保護 |
| `npm install` | 未完成 | 執行逾時；本工作環境無法解析 `registry.npmjs.org` |
| 完整 TypeScript 型別檢查 | 未完成 | 因缺少 node_modules，Next.js、React、Supabase 與 Node 型別無法解析 |
| `next build` | 未執行 | 套件未安裝，無法進行正式 production build |
| TWSE / TAIFEX 即時 API | 未完成 | 本工作環境無法直接連線至交易所 API，尚未取得端到端實際回應 |
| Supabase / Vercel 端到端 | 待部署 | 需要雲端環境變數及資料庫專案設定 |

## 2026-12-06 Preview 驗證補充

### 程式與部署

| 項目 | 結果 | 證據 |
|---|---|---|
| GitHub Actions | 通過 | Run #266；Smoke test、TypeScript、Lint、Production Build 全部成功 |
| Vercel Preview | READY | Commit `9ad8fc1`；部署 `dpl_8egTgvE3iyY1Y5NemRq5Dx3HYiey` |
| Preview 首頁 | HTTP 200 | 已實際取得首頁 HTML |
| 唯讀稽核 API 未授權請求 | HTTP 401 | `/api/admin/data-quality` 正確拒絕無 Bearer token 請求 |
| Cron API 未授權請求 | HTTP 401 | `/api/cron` 正確拒絕無 Bearer token 請求 |

### 官方指數歷史完整性

直接查詢 Production Supabase 的 `market_index_history`：

- 2023-12-05 至 2026-12-04，共 727 個交易日資料列。
- 加權指數缺值 0；櫃買指數缺值 0。
- 加權指數來源日期不一致 0；櫃買指數來源日期不一致 0。
- 交易日期重複 0。
- 每月資料均有上市及上櫃指數值；歷史 API 另保留 2023-12-04 前一交易日錨點，以及 2026-03-27 的 index-only 交易日，不虛構籌碼資料。

### 六項指標 × 兩市場指數 × 三種報酬期間

以 Preview `/api/history` 實際回傳資料，依 `analyzeSixIndicatorIndexRelationships` 的計算方式重算，確認 36 組結果均可產生 Pearson 與 Spearman 係數：

- 六項指標：上市外資現貨、上櫃外資現貨、上市＋上櫃外資現貨、台指期外資淨未平倉每日變化、全市場借券賣出餘額每日變化、上市市場融券餘額每日變化。
- 兩項基準：加權指數、櫃買指數。
- 三種期間：同日報酬、下一交易日報酬、未來 5 交易日報酬。
- 樣本數依指標與期間約為 717–726 組；期貨、借券及融券採餘額／淨未平倉每日變化，避免直接以部位絕對水準進行比較。
- 同日報酬以當日收盤相對前一交易日收盤計算；次日及五日報酬以實際官方指數交易日序列計算。index-only 日期仍計入交易日序列。
- 至少 20 組有效配對才顯示係數。相關性是探索性統計，不代表因果或預測能力。
- 實際資料例：上市外資現貨對加權指數同日報酬 Pearson 約 0.439、Spearman 約 0.500；對下一交易日報酬 Pearson 約 0.002、未來 5 交易日約 -0.076。這是樣本內線性／排序相關，不構成投資預測。

### 尚未完成的驗收項目

1. 排程品質稽核已加入 feature branch 的 Cron handler，但 Production 的 `main` 分支目前尚未包含該整合；Vercel Cron 不會因 Preview READY 就在 Preview 自動排程執行。
2. 尚未取得一次具有效 CRON_SECRET 的 Cron 實際執行回應與對應資料庫寫入證據，因此不可宣稱每日自動稽核已在 Production 生效。
3. 異常生命週期已加入安全自動結案：只有完整、未截斷且觀察／回傳／展開寫入筆數完全一致時，才結案消失的 open 異常；人工狀態不自動覆寫，已結案異常重現時重新開啟。程式與單元測試已通過 CI，尚待具有效 CRON_SECRET 的 Preview／Production 端到端執行驗證。
4. PR #6 仍為 Draft / Open；未合併、未部署 Production。

本補充紀錄代表 Preview 程式建置與歷史資料分析通過，不代表 Production 已更新或整體產品已完成驗收。

## 官方資料口徑

- TWSE TWT93U 含融券及借券賣出兩組欄位，借券賣出側的「當日餘額」才是本工具要觀察的借券賣出餘額。
- MI_MARGN 的融券餘額與 TWT93U 的借券賣出餘額是不同資料，不得互相替代。
- TWSE 官方說明：借券成交不等於借券放空；借券賣出餘額才反映已借券賣出且尚未回補的數量。市場彙總也不能直接歸因外資。
- TAIFEX 外資及陸資（FINI）是多家機構的彙總資料，不代表每家機構的個別策略。

## 驗收結論

截至 2026-12-06：開發分支已通過 GitHub Actions Run #279（Smoke test、TypeScript、Lint、Production Build），Vercel Preview READY；安全自動結案決策函式已加入測試並通過 CI。Preview 首頁 HTTP 200，稽核 API 與 Cron API 未授權請求均 HTTP 401。官方指數歷史及 36 組相關性分析已完成資料驗證。正式排程仍待 Production 發布與實際 Cron 執行驗證；PR #6 尚未合併，因此此版本仍屬「Preview 已驗證、Production 待核准發布」，不是已完成正式上線驗收。


### 2026-12-06 異常生命週期安全結案補充

- 新增 `lib/data-quality-lifecycle.ts`，將完整稽核判斷、過期 open 異常辨識、已結案異常重現時重新開啟，拆成可獨立測試的純函式。
- 新增 `scripts/data-quality-lifecycle-test.cjs`，納入 `npm test`。
- 結案條件：稽核未截斷、觀察總數／回傳筆數／展開後待寫入筆數均為有效非負整數且完全相等。
- 結案範圍僅限 `source=data-quality-audit` 且 `status=open` 的異常；`acknowledged`、`investigating`、`wont_fix` 不會被自動覆寫。
- 寫入前先完整分頁讀取所有 open 異常；任一頁讀取失敗即 fail closed，不進行 upsert 或結案。
- 已結案異常再次出現時重新開啟，清除結案時間與結案說明。
- GitHub Actions Run #279 全部通過；Vercel Preview deployment `dpl_DK46Wtaaxjrycoji1mRxFFEDSVev` READY。
- Preview 首頁 HTTP 200；未帶 Bearer token 呼叫品質稽核 API 與 Cron API 均回 HTTP 401。此為授權邊界測試，不等於已執行排程或已寫入異常資料。


## Preview 授權端到端驗收（2026-12-06）

### 使用者實際操作證據
- 使用者於 2026-12-06 12:08（台灣時間）在受保護的 Preview 管理頁面執行「執行品質稽核並記錄異常」，並提供完整三頁 PDF 截圖。
- 頁面回報：新增 3、更新 1、結案 1、失敗 0。
- 該次執行頁面所在部署：`dpl_FnkV6ZxVnYkniLunTPpcLVoKtW1J`，commit `85082b7f4a2858853d93d1884ebdb904eb2a1e82`，Vercel READY。

### Supabase 實際資料庫交叉驗證
- `INDEX_ONLY_SESSIONS` 舊彙總列（`trade_date IS NULL`）狀態改為 `resolved`，並寫入自動結案說明及 `resolved_at`。
- 新增三筆獨立日期列：2023-12-01、2023-12-04、2026-03-27，三筆狀態均為 `open`。
- `INDICATOR_UNAVAILABLE`／`margin`／2023-12-26 維持 `open`，`last_seen_at` 更新。
- 資料庫筆數及狀態與頁面回報相符：created=3、updated=1、resolved=1、failed=0。
- 因此，畫面舊文案「自動結案尚未啟用」與實際行為不符；確認是 UI 文案錯誤，不是生命週期功能未執行。

### 本次驗收後修正
- `0e025f51e52584ba0b6c3ee5e33dcdefec2d558a`：寫入時明確設定新列 `first_seen_at`，既有列則保留原始 `first_seen_at`，避免資料庫 insert latency 造成 first_seen_at 晚於 last_seen_at。
- `cda234253ac3f633785e306e95e8d2bd216533bb`：將結案狀態說明改為「僅完整稽核才會自動結案」。
- GitHub Actions Run #283：Smoke test、Type check、Lint、Production build 全部成功。
- Vercel Preview：上述兩個修正 commit 的部署均為 READY。

### 驗收界線
- 已驗證：受保護管理頁面操作、Server Action 伺服器端授權、稽核 POST、異常 upsert、逐日展開、狀態結案、資料庫交叉核對。
- 尚未驗證：Vercel Production Cron 的實際排程觸發。Preview 不會自動執行 Production Cron；未以未授權方式繞過 SSO/CRON_SECRET。
- Production 尚未合併、尚未部署，仍待使用者另行核准。


## Production Cron 排程與發布前安全檢查（2026-12-06）

### 目前 Production 實況（以 main 與 Vercel 記錄為準）
- 最新 Production deployment：`dpl_Gc3gzc3SL5kd1bS5iRa6oWLQnUce`，狀態 READY，部署 commit `5078f810af3bfd553f1cda8525e9279955f93fbf`。
- `main` 的 `vercel.json` 已設定 `/api/cron`，排程 `30 16 * * 1-5`（UTC）；換算台灣時間為週二至週六 00:30，對應台灣週一至週五收盤後。
- Production `main` 的 `app/api/cron/route.ts` **尚未呼叫資料品質稽核**。因此現有排程即使觸發，也不會執行本次新增的品質稽核。這是正式發布的必要阻擋項目。
- Vercel 專案環境變數清單中，`CRON_SECRET`、`NEXT_PUBLIC_SUPABASE_URL`、`SUPABASE_SECRET_KEY` 均有 Production target 設定紀錄；本次僅檢查變數存在及 target，不解密、不輸出任何秘密值。部署後仍須以實際 Cron 成功回應驗證有效性。
- 最新 Production runtime log 查詢只涵蓋最近 30 分鐘，沒有找到紀錄；該時間窗並非排程觸發時刻，且 Hobby log 保留時間有限，故不能據此判定排程有或沒有成功執行。更早時間窗查詢遭 Vercel 保留期限限制。

### Feature branch 發布前修正
- `e474d0649ce5295d987d87a80974bbd46ed53adb`：即使 `buildSnapshot()` 或上游行情取得流程拋出例外，仍獨立嘗試執行資料品質稽核，避免核心快照失敗時連品質稽核也被跳過。
- 新增 `scripts/cron-readiness-test.cjs`，檢查 Cron path/schedule、UTC 到台灣時間換算、Bearer CRON_SECRET 驗證、Supabase server env 使用，以及 snapshot 例外時仍執行品質稽核。
- `package.json` 已將 Cron readiness test 納入 `npm test`。
- 上述程式變更只在 feature branch；未合併、未部署 Production。

### 發布安全界線
- Production 環境變數只讀檢查，未讀取或修改秘密值。
- 未呼叫 Production `/api/cron`，未觸發 Production 歷史資料寫入。
- 未修改 Production Supabase schema/data。
- PR #6 仍為 Draft / Open；Production deployment 仍使用 main commit `5078f810...`。
- GitHub branch protection API 因目前整合權限不足回 403，無法獨立核實是否有強制分支保護規則；不得把此項標記為已確認。
- Production Cron 的實際觸發、Bearer secret 自動注入、排程回應及品質異常寫入仍必須在正式發布後以首個排程執行紀錄驗證；不可在發布前宣稱已完成。

### 發布前結論
**尚不具備 Production 發布核准條件。** 必須先由使用者核准合併與 Production 部署；部署後再觀察首個排程窗口，核對 Cron 執行回應與 Supabase 寫入紀錄。此流程是必要的兩階段驗證，不以手動呼叫 Production Cron 取代排程驗證。


### 最終自動檢查結果
- Cron readiness test 已納入 `npm test`。
- GitHub Actions Run #291（commit `196c0ac93b0bfaa2e22e0dfafb47fa46c4b064b1`）：Smoke test、Type check、Lint、Production build 全部成功，Job conclusion=success。
- Vercel Preview deployment `dpl_Aab2jy2RLWCYnEo8Bo9qfywjELdK`（同一 commit）READY。
