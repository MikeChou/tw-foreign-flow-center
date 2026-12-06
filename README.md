# 台股外資籌碼監測中心

Taiwan Stock Foreign Institutional Flow Monitoring Center.

## 專案版本

v0.2.1

## 功能概覽

- 追蹤 TWSE T86 外資現貨買賣超
- 追蹤 TAIFEX 臺股期貨外資及陸資未平倉淨額
- 追蹤 TWSE TWT93U 借券賣出餘額
- 追蹤 TWSE MI_MARGN 融券餘額
- 追蹤加權股價指數
- 顯示近 30 個交易日歷史趨勢
- 使用 Supabase 儲存每日快照（依交易日去重）
- 以 Vercel Cron 在 Production 排程更新；Preview 不執行每日存檔

## 技術架構

- Next.js 14 / React 18 / TypeScript
- Supabase
- Vercel
- GitHub Actions（測試、型別檢查、Lint、Production Build）

## 開發紀錄與對話交接規範

本專案採用可追溯的三層紀錄制度，並與「台股波段選股與投資策略研究中心」保持一致：

1. `docs/SESSION_LOGS/`：每次工作階段一份紀錄，記載目標、實際操作、變更、測試、證據、限制及下一步。
2. `docs/WORK_LOG.md`：總工作日誌，索引各 Session、commit、Pull Request 與 Actions 證據。
3. `docs/DECISION_LOG.md`：重大產品、架構、資料、安全及交付決策。

**新對話啟動交接規則：**每次開啟新的工作對話，開場必須提供本次對話流水號、前一工作階段最後一份 Session Log 的直接連結、前次完成與未完成事項，以及本次承接任務。開始開發前，先讀取前次 Session，並重新核對 Git 分支與最新 commit、PR、GitHub Actions 結果及實際檔案狀態；不得只依賴舊摘要或假設狀態未變。若找不到前次 Session，須明確說明並查找 WORK_LOG／Session 索引，不得虛構連結。每次工作階段結束時，新增 Session Log、更新 WORK_LOG，並在交接摘要提供本次 Session 直接連結。

重大操作（合併 PR、Production 部署、付費升級、重大架構變更及不可逆操作）仍須取得使用者明確核准。Secrets 不得寫入紀錄、commit 或 artifacts。

## 本機開發

```bash
npm install
cp .env.example .env.local
npm run test
npm run typecheck
npm run lint
npm run build
npm run dev
```

請依 `.env.example` 設定環境變數。不得將 Supabase Secret key 或其他秘密值提交到 GitHub。

## 部署與每日歷史存檔

1. 建立獨立 Supabase 專案並執行 `supabase/schema.sql`。
2. 在 Vercel 設定 `.env.example` 所列環境變數，至少包括 `NEXT_PUBLIC_SUPABASE_URL`、伺服器專用 `SUPABASE_SECRET_KEY` 與 `CRON_SECRET`。
3. Vercel Cron 只在 **Production** 部署執行；Preview 只供畫面驗收，不會自動累積每日快照。
4. `vercel.json` 的 `30 16 * * 1-5` 是 UTC 時間，換算台北時間為週二至週六 00:30，對應週一至週五交易日收盤後的存檔時段。
5. Cron 會先確認上市、上櫃與臺股期貨關鍵資料均已取得且來源日期一致，才寫入 `daily_snapshots`。來源不完整時會跳過，不把缺資料存成 0 檔。
6. 同一交易日以 `trade_date` 作為唯一鍵；重跑會更新同日資料，但若新資料比既有快照不完整，會保留較完整版本。無法檢查既有快照時，會安全跳過寫入。
7. Production 部署後，至 Vercel Project → Settings → Cron Jobs 檢查排程，再到 Supabase `daily_snapshots` 確認每天新增不同交易日資料。手動呼叫 `/api/cron` 時須帶 `Authorization: Bearer CRON_SECRET`。

排程只有在 Production 執行；若缺少上述 Production 環境變數，或 Cron 寫入失敗，歷史資料不會增加。不得將 Supabase Secret key 或 Cron secret 提交到 GitHub。

## 資料解讀注意事項

- 本工具是透明、規則式的籌碼觀察指標，不是經驗證的預測機率或買賣訊號。
- TAIFEX 外資及陸資數據為機構類別彙總，不能代表單一機構策略。
- 借券賣出餘額是市場整體統計，不能直接歸因於外資。
- 現貨與期貨部位可能因避險或跨市場策略而方向不同。
- 外資現貨分析涵蓋上市與上櫃普通股；其他市場部位仍依各官方資料來源的涵蓋範圍解讀。

## 測試狀態

此版本包含 `scripts/smoke-test.cjs` 與 GitHub Actions CI Workflow。正式依賴安裝、建置、即時交易所 API 與雲端部署，仍需透過 GitHub Actions / Vercel 環境完成驗證。