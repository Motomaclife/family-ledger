# GitHub 更新操作指南

此服務由 Motomaclife/family-ledger 的 main 直接部署。先同步 main，在獨立的測試資料庫完成驗收。發布前再比對遠端提交，若有新提交，整合後重新驗收。

1. 使用 Node.js 24 執行 npm ci、npm test。
2. 安裝 Playwright Core 和相容 Chromium，設定 CHROMIUM_PATH 後執行 npm run test:browser。
3. 核對 git diff，只提交程式、文件、測試及使用測試帳目產生的截圖。正式資料庫、環境變數、PIN 及備份應留在受保護位置。
4. 將驗收通過的提交推送到 main，採正常 fast-forward 更新。
5. 檢查 Railway 部署及正式站首頁、樣式、Service Worker 版本和登入前 API 權限。完整資料回復流程見 06-recovery.md。
