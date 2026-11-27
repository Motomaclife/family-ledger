# 蜜桃貓家庭記帳 3.0
沿用 Railway DB_PATH 和 Volume。先備份資料庫及 CSV；上傳根目錄 server.js、package.json、README.md、UPDATE.md 和 public 內所有檔案，確認 public/index.html 標題含 3.0。不要刪除 Volume。新增 budgets 表，不修改既有 users、sessions、expenses 表。父母共用家庭預算，孩子各自預算。仍須連網。
驗證：Node 語法檢查通過；Chromium 390px 模擬 API 測試登入、父母合計、新增、孩子個人顯示通過。環境無法下載 npm 套件，未執行真實 Express/SQLite 整合測試；部署後需驗證原 PIN、資料、四人權限、修改刪除及預算。畫面素材來自原設計稿裁切，非逐像素相同。
