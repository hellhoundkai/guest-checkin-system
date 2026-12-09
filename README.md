# 來賓報到與校長貴賓介紹系統

> **線上直接使用網址（GitHub Pages，免安裝）**：https://hellhoundkai.github.io/guest-checkin-system/

專為校園典禮與活動設計的即時同步報到系統，報到台勾選報到後，校長的平板／手機畫面會立刻顯示已報到貴賓，方便現場介紹並標記完成。

## 功能特色

1. **上傳 Excel 名單**：支援 `.xlsx`、`.xls`、`.csv`（欄位：`姓名`、`單位`、`職稱`），可選擇「附加」或「覆蓋」，並內建範本下載。
2. **隨時新增與編輯來賓**：現場臨時貴賓可即時新增，並可勾選「新增同時直接報到」。
3. **勾選報到即時同步**：報到台大按鈕勾選框，一勾即記錄報到時間並同步推送至校長畫面。
4. **校長專屬介紹畫面（`/principal`）**：大字體、高對比、支援標準／大字／特大切換、只顯示已報到貴賓、新報到即時高亮提醒。
5. **介紹完畢標記與復原**：校長一鍵點選「介紹完畢」，若誤按可至「已介紹完畢」分頁復原；報到台也會同步看到介紹狀態。
6. **QR Code 區網快速連線**：報到台一鍵顯示 QR Code，校長平板／手機連上同一個 Wi-Fi 掃描即可使用。
7. **匯出報到紀錄**：活動結束後可一鍵匯出包含報到時間與介紹狀態的 Excel 紀錄。

## 啟動方式

- **方式一（最簡單）**：直接雙擊資料夾內的 `啟動系統.bat`。
- **方式二（指令啟動）**：
  ```powershell
  npm.cmd install
  node server.js
  ```

啟動後：
- 報到台畫面：`http://localhost:3000`
- 校長畫面：`http://localhost:3000/principal`（或點擊報到台右上角「校長連線 QR Code」讓平板／手機掃描）

> 若區網內其他手機或平板無法連線，請確認兩台裝置連到同一個 Wi-Fi，並允許 Windows 防火牆放行 Node.js 的區網連線（Port `3000`）。

## 線上版（GitHub Pages）啟用 Firebase Firestore 雲端儲存

線上版位於 `docs/` 資料夾，已內建 **Firebase Firestore** 雲端儲存與跨裝置即時同步（保留原本上傳 Excel/CSV 名單、追加／覆蓋與匯出功能）。

1. 前往 [Firebase Console](https://console.firebase.google.com/) 建立新專案（免費 Spark 方案即可）。
2. 左側選單點選 **建構 → Firestore Database → 建立資料庫**（建議選擇 `asia-east1` 台灣區域）。
3. 切換至 Firestore 的 **規則（Rules）** 分頁，貼上以下規則並發布（僅開放本系統使用的 `events` 集合讀寫）：
   ```firestore
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /events/{eventId} {
         allow read, write: if true;
         match /guests/{guestId} {
           allow read, write: if true;
         }
       }
     }
   }
   ```
4. 點選專案左上角齒輪 **專案設定 → 您的應用程式 → 新增網頁（`</>`）應用程式**，複製 `firebaseConfig`。
5. 打開本專案的 `docs/firebase-config.js`，將 `apiKey`、`authDomain`、`projectId`、`storageBucket`、`messagingSenderId`、`appId` 貼入並推送回 GitHub，即可啟用雲端永久儲存。
   - 若尚未填入設定，系統會自動以原本的「本機瀏覽器 `localStorage` + PeerJS」模式運作。
   - 啟用後，電腦上傳的名單會儲存在雲端，其他裝置直接開啟同網址（或掃描 QR Code）即可同步檢視，即使關閉報到台分頁資料也不會遺失。
