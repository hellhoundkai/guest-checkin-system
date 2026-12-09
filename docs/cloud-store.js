/**
 * CloudStore：Firebase Firestore 雲端儲存與即時同步抽象層
 * - 供 index.html (報到台)、principal.html (校長畫面)、welcome.html (歡迎拍照畫面) 共用
 * - 當 window.FIREBASE_CONFIG 尚未填入時，isConfigured() 會回傳 false，各頁面自動退回本機模式
 */
(() => {
  const BATCH_LIMIT = 400; // Firestore 單次 batch 上限為 500，保留安全緩衝

  let appInstance = null;
  let dbInstance = null;
  let initError = null;

  function isConfigured() {
    const cfg = window.FIREBASE_CONFIG;
    if (!cfg || typeof cfg !== 'object') return false;
    const apiKey = String(cfg.apiKey || '').trim();
    const projectId = String(cfg.projectId || '').trim();
    if (!apiKey || !projectId) return false;
    if (apiKey.startsWith('YOUR_') || projectId.startsWith('YOUR_')) return false;
    return true;
  }

  function getDefaultRoomId() {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = (params.get('room') || '').trim();
    if (fromUrl) return sanitizeRoomId(fromUrl);
    return sanitizeRoomId(window.DEFAULT_EVENT_ID || 'default');
  }

  function sanitizeRoomId(raw) {
    const cleaned = String(raw || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '');
    return cleaned || 'default';
  }

  function init() {
    if (!isConfigured()) return null;
    if (dbInstance) return dbInstance;

    if (typeof window.firebase === 'undefined' || typeof window.firebase.firestore !== 'function') {
      initError = new Error('Firebase SDK 尚未載入，請確認網路連線');
      return null;
    }

    try {
      appInstance = window.firebase.apps && window.firebase.apps.length > 0
        ? window.firebase.apps[0]
        : window.firebase.initializeApp(window.FIREBASE_CONFIG);

      dbInstance = window.firebase.firestore();

      // 避免校園網路／防毒軟體阻擋 WebChannel 導致延遲，自動偵測並切換最佳即時連線
      // 不啟用 IndexedDB multi-tab persistence，避免多分頁搶鎖造成數秒延遲（本機已用 localStorage 快取）
      try {
        dbInstance.settings({
          experimentalAutoDetectLongPolling: true
        });
      } catch {}

      initError = null;
      return dbInstance;
    } catch (err) {
      initError = err;
      console.error('[CloudStore] Firebase 初始化失敗:', err);
      return null;
    }
  }

  function getInitError() {
    return initError;
  }

  function guestsCollection(roomId) {
    const db = init();
    if (!db) throw initError || new Error('雲端資料庫尚未初始化');
    return db.collection('events').doc(sanitizeRoomId(roomId)).collection('guests');
  }

  function eventDoc(roomId) {
    const db = init();
    if (!db) throw initError || new Error('雲端資料庫尚未初始化');
    return db.collection('events').doc(sanitizeRoomId(roomId));
  }

  function normalizeGuest(docId, data) {
    const d = data || {};
    return {
      id: String(d.id || docId),
      name: String(d.name || ''),
      organization: String(d.organization || ''),
      title: String(d.title || ''),
      checkedIn: Boolean(d.checkedIn),
      checkedInAt: d.checkedInAt || null,
      introduced: Boolean(d.introduced),
      introducedAt: d.introducedAt || null,
      createdAt: d.createdAt || new Date().toISOString(),
      order: typeof d.order === 'number' ? d.order : 0,
      updatedBy: d.updatedBy || ''
    };
  }

  function sortGuests(list) {
    return list.sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      const ta = new Date(a.createdAt || 0).getTime();
      const tb = new Date(b.createdAt || 0).getTime();
      if (ta !== tb) return ta - tb;
      return a.id.localeCompare(b.id);
    });
  }

  function subscribeGuests(roomId, { onData, onError } = {}) {
    const col = guestsCollection(roomId);
    return col.onSnapshot(
      (snapshot) => {
        const list = [];
        snapshot.forEach((doc) => {
          list.push(normalizeGuest(doc.id, doc.data()));
        });
        sortGuests(list);
        const changes = typeof snapshot.docChanges === 'function'
          ? snapshot.docChanges().map((chg) => ({
            type: chg.type,
            guest: normalizeGuest(chg.doc.id, chg.doc.data())
          }))
          : [];
        if (typeof onData === 'function') {
          onData(list, {
            fromCache: snapshot.metadata ? snapshot.metadata.fromCache : false,
            hasPendingWrites: snapshot.metadata ? snapshot.metadata.hasPendingWrites : false,
            changes
          });
        }
      },
      (err) => {
        console.error('[CloudStore] 即時監聽錯誤:', err);
        if (typeof onError === 'function') onError(err);
      }
    );
  }

  async function upsertGuest(roomId, guest) {
    const col = guestsCollection(roomId);
    const payload = normalizeGuest(guest.id, guest);
    await col.doc(payload.id).set(payload, { merge: true });
  }

  async function updateGuest(roomId, guestId, patch) {
    const col = guestsCollection(roomId);
    await col.doc(String(guestId)).set(patch, { merge: true });
  }

  async function deleteGuest(roomId, guestId) {
    const col = guestsCollection(roomId);
    await col.doc(String(guestId)).delete();
  }

  async function clearAllGuests(roomId) {
    const db = init();
    const col = guestsCollection(roomId);
    const snap = await col.get();
    if (snap.empty) return;

    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += BATCH_LIMIT) {
      const batch = db.batch();
      const chunk = docs.slice(i, i + BATCH_LIMIT);
      for (const d of chunk) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }
  }

  async function batchImportGuests(roomId, importedGuests, mode = 'append', existingMaxOrder = 0) {
    const db = init();
    const col = guestsCollection(roomId);

    if (mode === 'replace') {
      await clearAllGuests(roomId);
    }

    const baseOrder = mode === 'replace' ? 0 : (Number(existingMaxOrder) || 0);
    for (let i = 0; i < importedGuests.length; i += BATCH_LIMIT) {
      const batch = db.batch();
      const chunk = importedGuests.slice(i, i + BATCH_LIMIT);
      chunk.forEach((g, idx) => {
        const order = baseOrder + i + idx + 1;
        const payload = normalizeGuest(g.id, { ...g, order });
        batch.set(col.doc(payload.id), payload);
      });
      await batch.commit();
    }
  }

  async function touchEvent(roomId, reason) {
    try {
      await eventDoc(roomId).set(
        {
          roomId: sanitizeRoomId(roomId),
          lastReason: reason,
          updatedAt: new Date().toISOString()
        },
        { merge: true }
      );
    } catch {
      // 若僅針對 guests 子集合開權限，不因 event metadata 寫入失敗而中斷主要流程
    }
  }

  window.CloudStore = {
    isConfigured,
    getDefaultRoomId,
    sanitizeRoomId,
    init,
    getInitError,
    subscribeGuests,
    upsertGuest,
    updateGuest,
    deleteGuest,
    clearAllGuests,
    batchImportGuests
  };
})();
