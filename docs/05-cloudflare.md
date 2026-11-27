# Cloudflare Workers＋D1 免費方案遷移指南

目前網站執行於常駐 Node.js，使用本機 SQLite。交付包附來源轉換工具，能產生 D1 資料表與匯入 SQL。Cloudflare 切換前需要完成 Worker 執行層，改用 D1 非同步查詢及 Cron Triggers。Railway ZIP 可繼續作為可用來源版本。

## 建立隔離 D1 與匯入資料

1. 匯出已由 4.0 啟動過的 SQLite 快照。先從測試資料庫驗證，再將正式資料的 SQL 視為機密檔案。SQL 內含 PIN 雜湊、家庭帳務和收據；舊登入工作階段刻意不匯入。
2. 以 Python 3 產生匯入檔，先用 Wrangler 匯入本機 D1。得到授權後才登入並建立隔離的遠端 D1 資料庫。
   
   ```sh
   python3 scripts/export-d1.py /secure/ledger-snapshot.sqlite /secure/d1-data.sql
   npx wrangler d1 execute ledger-staging --local --file=/secure/d1-data.sql
   ```
   
   Wrangler 設定中的 D1 綁定用 `DB`，本機測試可用任意有效 UUID 作為 `database_id`。遠端經授權後，先執行 `npx wrangler d1 create ledger-staging`，將回傳的 `database_id` 填入 Wrangler 設定，再執行 `npx wrangler d1 execute ledger-staging --remote --file=/secure/d1-data.sql`。匯入檔需要空庫。若 staging 匯入中斷，先保留錯誤紀錄並改用新的空測試庫重跑。
3. 比對各表筆數與收支總額、隨機查驗收據與原 PIN。匯入腳本將大收據拆成小 SQL 陳述式，重建時仍存入同一筆帳。

## Worker 執行層工作清單

| Railway 版本 | Worker 實作與驗收 |
| --- | --- |
| Express 與 `public/` | 靜態資產綁定放置 `public/`，Worker 處理 `/api/*`，保留 Cookie、CSP、同源寫入規則及禁止快取 API |
| `node:sqlite` | 查詢改用 `env.DB.prepare().bind()`，逐項驗證使用者範圍。離線去重和 PIN 重設需重新實作成 D1 原子寫入，提供一致的成功／失敗結果 |
| 本機交易與登入限流 | 用 D1 唯一鍵／條件更新提供原子去重與一次性復原碼。以 D1 持久計數器或可用的邊緣限制實作跨執行個體登入限流 |
| 每分鐘週期處理 | 使用 Cron Trigger 呼叫 `scheduled`，預設以台灣日期計算到期，生成紀錄與推進日期採同批交易，並處理重試 |
| SQLite 線上快照 | 使用 D1 匯出與 Time Travel，另外保留離站備份，先測還原到隔離資料庫 |
| 起始 PIN／Cookie | 以 Worker secret 管理初始設定碼，保留原 bcrypt 雜湊。每個成員遷移後重新登入 |

D1 Free 目前每庫容量上限 500 MB，SQL 陳述式 100 KB，每次 Worker 呼叫最多 50 個 D1 查詢，Time Travel 為 7 天。確認 Worker 和 D1 每日額度後再用真實家庭使用量估算。統計請用彙總查詢及月份索引，收據避免隨所有報表一起回傳。bcrypt 驗證需量測 Worker CPU，再決定是否採用符合免費方案的受控驗證方式。此項無法從 SQLite 測試推論。

## 切換與回復

先用 Cloudflare 隔離網址跑完整驗收，包括四人權限、離線、Cron、收據、效能額度、報表、相機與 Safari。正式切換另行授權。安排停寫時段，要求全員在 Railway 同步完畢，取最後快照再匯入。確認新站資料、權限和登入後再發網址。舊站保持停寫與可回復狀態。若 Cloudflare 已新增資料，先匯出新增資料並在隔離環境對帳，確認合併才能回切，避免產生兩份正式帳。

[Cloudflare D1 官方限制](https://developers.cloudflare.com/d1/platform/limits/)
