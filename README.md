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
- 使用 Supabase 儲存每日快照
- 以 Vercel Cron 排程更新

## 技術架構

- Next.js 14 / React 18 / TypeScript
- Supabase
- Vercel
- GitHub Actions（測試、型別檢查、Lint、Production Build）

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

請依 `.env.example` 設定環境變數。不得將 Supabase service-role key 或其他秘密值提交到 GitHub。

## 部署前置作業

1. 建立獨立 Supabase 專案並執行 `supabase/schema.sql`。
2. 在 Vercel 匯入此 GitHub Repository。
3. 設定 `.env.example` 所列環境變數。
4. 部署後驗證 Dashboard、History 與 Cron API。

## 資料解讀注意事項

- 本工具是透明、規則式的籌碼觀察指標，不是經驗證的預測機率或買賣訊號。
- TAIFEX 外資及陸資數據為機構類別彙總，不能代表單一機構策略。
- 借券賣出餘額是市場整體統計，不能直接歸因於外資。
- 現貨與期貨部位可能因避險或跨市場策略而方向不同。
- 目前主要涵蓋上市市場，尚未整合完整上櫃市場指標。

## 測試狀態

此版本包含 `scripts/smoke-test.cjs` 與 GitHub Actions CI Workflow。正式依賴安裝、建置、即時交易所 API 與雲端部署，仍需透過 GitHub Actions / Vercel 環境完成驗證。