# GitHub 更新操作指南

操作目標為 [Motomaclife/family-ledger](https://github.com/Motomaclife/family-ledger)。先看 Railway 連線到哪個分支，避免上傳時提前觸發正式部署。以下以新的 `release/4.0` 分支準備 PR。

```sh
git clone https://github.com/Motomaclife/family-ledger.git
cd family-ledger
git switch -c release/4.0
```

1. 將交付包中的程式、`public/`、`scripts/`、`tests/`、`docs/`、Dockerfile 和套件檔合併到 repo。若有既存 Railway、GitHub Actions 或其他環境設定，檢視差異後個別合併。
2. 執行 `npm ci` 與 `npm test`，再檢查 `git diff` 和 `git status`。確認暫存區沒有資料庫、`-wal`／`-shm`、備份、PIN、`.env` 或任何 Cloudflare 匯入資料。
3. 提交到 `release/4.0` 並推送，開啟 PR。無本機 Git 時，也可在 GitHub 網頁先建立分支再使用 **Add file → Upload files** 上傳解壓縮內容。
4. 依 Railway 指南完成隔離環境與實機驗收。正式分支的合併與自動部署等到你確認後再執行。
