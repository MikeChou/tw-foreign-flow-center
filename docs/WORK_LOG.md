# 台股外資籌碼監測中心｜開發工作日誌

更新日期：2026-12-06  
主要分支：`main`  
用途：索引可追溯的開發工作、修正、測試與交付證據。

## 1. 紀錄原則

每個有意義的工作階段建立一份 `docs/SESSION_LOGS/YYYY-MM-DD-session-NNN.md`。本日誌索引各 Session，並連結 Git commit、Pull Request、GitHub Actions runs／artifacts 及必要的部署證據。重大決策記於 `docs/DECISION_LOG.md`。

如實記錄成功、失敗、除錯、回退、人工介入、限制及未完成事項。未留存的操作不得事後虛構；不得將 secrets 寫入任何紀錄。

## 2. Session 索引

| Session | 日期 | 工作內容 | 狀態 |
|---|---|---|---|
| [Session v1.3 handoff](SESSION_LOGS/2026-12-07-session-v1.3-handoff.md) | 2026-12-07 | 導入 Project ID、工作線登錄及一行接續口令 | 文件分支待 PR／CI／驗收 |
|---|---|---|---|
| [Session 001](SESSION_LOGS/2026-12-06-session-001.md) | 2026-12-06 | 導入三層紀錄與新對話交接制度 | 文件提交工作分支；PR／CI 待驗收 |

## 3. 主要專案文件

- `README.md`：產品功能、技術架構、部署及開發紀錄規範。
- `docs/DECISION_LOG.md`：重大決策紀錄。
- `docs/SESSION_LOGS/`：逐次工作階段紀錄。
- `TEST-REPORT.md`：測試報告。
- `docs/DATA-QUALITY-CONTROL-CENTER.md`：資料品質控制中心規格。

## 4. 新對話交接

每次新工作對話開場，提供本次流水號、前次最後一份 Session Log 直接連結、前次完成／未完成摘要及本次承接任務。開始工作前重新核對 Session、Git 分支與最新 commit、PR、Actions 及實際檔案狀態。找不到前次紀錄時明確揭露，不得虛構。每次結束時新增 Session 並更新本日誌，提供本次 Session 連結。
