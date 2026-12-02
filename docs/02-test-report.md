# 真實測試結果報告

| 環境 | 執行內容 |
| --- | --- |
| API | Node.js 24、Express、真實檔案型 SQLite，測試以 HTTP 實際登入與寫入 |
| 舊版資料 | 建立未含新欄位的 SQLite 資料庫，內有舊成員 ID、bcrypt PIN 及歷史帳目 |
| 行動版 | Chromium，Playwright iPhone 13 設定。使用實際網站和同一個測試後端，未攔截 API 或代造回應 |
| 離線 | 瀏覽器網路關閉後重新開頁；IndexedDB 待同步筆數跨重新載入保存；回線後以 API 讀取真實 SQLite 紀錄 |

## 結果

- 爸爸、媽媽皆可查看全家；Eason、Kyle 只看到自己的紀錄。四位成員都被拒絕編輯及刪除他人紀錄。
- 新欄位加入後，原有 ID、PIN 雜湊、歷史帳目仍能沿用。照片與金額可寫入和讀回。
- 測試拒絕錯誤日期、非 JPEG 格式、跨來源寫入、與登入成員不符的同步請求。一次性復原碼使用後即失效，修改或重設 PIN 後先前登入被撤銷。錯誤登入超過上限回應 HTTP 429。
- 回線重試使用唯一操作識別碼。同一筆離線新增經重試仍只有一筆資料，未出現重複扣款。
- 完整備份取自仍在運行的服務。SQLite 通過完整性及外鍵檢查。以還原檔重新啟動後，PIN、收據、歷史、週期和設定與快照一致。
- D1 匯入 SQL 用 SQLite 重新執行，檢查筆數、大收據重組、舊雜湊與舊工作階段排除。前一版另使用 Wrangler 4.168.0 對本機 D1 執行匯入及查詢，19 個匯入陳述式均成功，讀回 4 位成員、NT$ 1,235 測試帳目、85,031 位元組收據及 0 筆舊工作階段。
- 手機測試實際操作分類圖示與保費繳納、分類、年度報表、超支提示、範本、計算機、零用錢及主題。截圖為瀏覽器視窗輸出，採用測試帳目。

詳細測試輸出在 `evidence/database-tests.txt` 、`evidence/browser-tests.txt` 和 `evidence/d1-local-tests.txt`。

## 重跑方式

```sh
npm ci
npm test
npm install --no-save --package-lock=false playwright-core
CHROMIUM_PATH=/path/to/chromium npm run test:browser
```

測試建立臨時資料庫。需空出本機 3782、3783 連接埠。D1 資料轉換測試需要 Python 3。

## 尚待外部驗收

iPhone 實機的 Safari、正式 Railway Volume／資料庫副本、Cloudflare 遠端 Worker 的登入與排程。上述測試均使用隔離資料，沒有連線寫入正式網站。當瀏覽器不保留離線網站資料，或沒有可用的 IndexedDB 快取時，須重新連線登入。

本版新增保費提前部分付款、已有支出沖銷及回沖、卡費跨月、貸款餘額與孩子首頁可用餘額的測試。畫面為 Chromium 手機尺寸實際渲染，iOS 實機相機及 Safari 安裝需在實體裝置驗證。

本次手機截圖保留於驗收環境。GitHub evidence 內的 PNG 為既有版本截圖；本版實際執行結果見 browser-tests.txt 及 database-tests.txt。

## 2026-12-03 貸款與統計更新

以先前正式版的程式建立測試 SQLite，存入一筆既有房貸及本金還款，再以新版連續啟動兩次。還款僅連結一次，金額一致，資料庫完整性檢查通過。

本版測試涵蓋同名還款、月底與跨月補繳、逾期、分拆本息、離線重送、刪改回沖、手動校正、改名、刪除及封存。手機瀏覽器實際操作季度與年度分類下鑽、年度十二個淨額、房貸首頁提醒與校正。測試使用隔離資料，詳見 evidence/database-tests.txt 與 evidence/browser-tests.txt。
