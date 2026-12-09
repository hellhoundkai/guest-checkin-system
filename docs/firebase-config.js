/**
 * Firebase Firestore 雲端資料庫設定檔
 *
 * 啟用步驟（約 3 分鐘，免費額度即可應付校園活動）：
 * 1. 前往 https://console.firebase.google.com/ 建立專案（或使用現有專案）。
 * 2. 在左側選單點選「建構」→「Firestore Database」→「建立資料庫」（選擇鄰近區域如 asia-east1）。
 * 3. 在 Firestore 的「規則 (Rules)」分頁設定讀寫權限（詳見 README.md）。
 * 4. 點選專案設定（齒輪圖示）→「您的應用程式」→ 新增「網頁 (</>)」應用程式，取得 firebaseConfig。
 * 5. 將下方的空字串替換成您的實際設定值，提交推送至 GitHub 後即自動啟用雲端儲存與跨裝置即時同步。
 *
 * 注意：若維持空白，系統會自動以原本的「本機瀏覽器暫存（localStorage）+ PeerJS」模式運作。
 */
window.FIREBASE_CONFIG = {
  apiKey: 'AIzaSyA60T3n2ODfqBTa_hG0gyWgi9C_sTI1pAU',
  authDomain: 'guest-checkin-system-5880a.firebaseapp.com',
  projectId: 'guest-checkin-system-5880a',
  storageBucket: 'guest-checkin-system-5880a.firebasestorage.app',
  messagingSenderId: '516471218007',
  appId: '1:516471218007:web:2e9675c69557a1e15a2812'
};

// 預設雲端活動場次代碼（未帶 ?room=... 參數時，所有裝置皆會讀寫同一份名單）
window.DEFAULT_EVENT_ID = 'default';
