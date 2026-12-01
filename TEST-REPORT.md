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

## 官方資料口徑

- TWSE TWT93U 含融券及借券賣出兩組欄位，借券賣出側的「當日餘額」才是本工具要觀察的借券賣出餘額。
- MI_MARGN 的融券餘額與 TWT93U 的借券賣出餘額是不同資料，不得互相替代。
- TWSE 官方說明：借券成交不等於借券放空；借券賣出餘額才反映已借券賣出且尚未回補的數量。市場彙總也不能直接歸因外資。
- TAIFEX 外資及陸資（FINI）是多家機構的彙總資料，不代表每家機構的個別策略。

## 驗收結論

v0.2.1 已完成程式修訂、語法層級檢查及模擬資料 smoke test；尚未通過套件安裝、完整型別檢查、production build、交易所即時 API 整合與雲端部署驗收。此版本是「待進行雲端建置驗收的開發版本」，不是已上線產品。
