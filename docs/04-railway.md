# Railway 安全部署指南

| 項目 | 值 |
| --- | --- |
| 專案 | exemplary-miracle |
| 服務 | family-ledger |
| 既有正式網址 | https://family-ledger-production-2957.up.railway.app/ |
| 持久化掛載 | /data |
| 資料庫路徑 | 目前服務 Variables 內 `DB_PATH` 的原值 |

## 先用隔離環境驗證

1. 在服務 Variables 記下 `DB_PATH` 原值，確認它位於 `/data` 下。不要自行猜測檔名。在原服務建立一致性 SQLite 快照並安全保存，參閱備份指南。
2. 在獲得 Railway 帳戶授權及可能費用確認後，建立隔離服務與獨立 Volume，匯入快照副本。隔離服務要限制存取。若要公開臨時網址，使用測試資料庫。
3. 連接 GitHub 的 `release/4.0` 分支。Dockerfile 使用 Node.js 24，啟動指令為 `node server.js`。設定 `NODE_ENV=production`，指派隔離服務自己的 `DB_PATH`，讓 Railway 提供 `PORT`。使用單一副本。
4. 若隔離服務是全新資料庫，才設定 `LEDGER_ALLOW_INIT=yes`，建立後拿掉。若有尚未註冊帳號，於 Variables 放入隨機產生的至少 20 字元 `LEDGER_SETUP_CODE`，由家人分別完成 PIN 登記，完成後可移除設定碼。
5. 驗證原資料庫副本能沿用原 PIN、正確讀到舊紀錄。測四個帳號、手機 Safari 安裝、相機／照片、飛航模式、回線同步、帳目重複檢查及快照回復。用合成資料執行新增或刪除驗收。

## 正式切換

需由你確認切換時段後再操作。先請全員同步離線筆數並暫停記帳；建立切換前快照，記下舊部署 ID。正式服務保持同一個既有 Volume、`/data` 和 `DB_PATH`。新版啟動時只會追加欄位、索引與表格。部署後確認網頁、HTTPS 登入、家庭／兒童可見範圍與舊帳讀取，再恢復使用。

若啟動後顯示資料庫路徑錯誤，先核對掛載和 Variables。不要開啟新庫初始化來繞過檢查。出現資料不符時依緊急回復指南處理。

[Railway Volume 備份與還原官方說明](https://docs.railway.com/volumes/backups)
