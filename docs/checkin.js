(() => {
  const STORAGE_KEY = 'guest_checkin_guests_v1';
  const ROOM_KEY = 'guest_checkin_room_id_v1';
  const CHANNEL_NAME = 'guest-checkin-sync-channel';

  const Cloud = window.CloudStore || null;
  const isCloudEnabled = Boolean(Cloud && Cloud.isConfigured() && Cloud.init());
  const deviceId = 'dev-' + Math.random().toString(36).slice(2, 10);
  const inFlightCheckins = new Set();
  let cloudUnsubscribe = null;
  let cloudConnected = false;
  let hasLoadedCloudOnce = false;

  let guests = loadGuests();
  let roomId = loadOrCreateRoomId();
  let currentFilter = 'all';
  let selectedRole = '';
  let selectedSurname = '';
  let searchQuery = '';
  let selectedFile = null;

  // PeerJS 與 BroadcastChannel（未設定雲端時的備援同步）
  let peer = null;
  const peerConnections = new Map(); // peerId -> DataConnection
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

  // DOM 元素
  const syncPill = document.getElementById('syncPill');
  const syncText = document.getElementById('syncText');
  const cloudNoticeBanner = document.getElementById('cloudNoticeBanner');
  const btnDismissCloudNotice = document.getElementById('btnDismissCloudNotice');
  const uploadSubmitBtn = document.getElementById('uploadSubmitBtn');
  const btnOpenPrincipal = document.getElementById('btnOpenPrincipal');
  const btnOpenWelcome = document.getElementById('btnOpenWelcome');
  const modalOpenTarget = document.getElementById('modalOpenTarget');
  const qrTargetTabs = document.getElementById('qrTargetTabs');
  const qrDescText = document.getElementById('qrDescText');
  let currentQrTarget = 'principal'; // 'principal' | 'welcome'

  const statTotal = document.getElementById('statTotal');
  const statCheckedIn = document.getElementById('statCheckedIn');
  const statPending = document.getElementById('statPending');
  const statIntroduced = document.getElementById('statIntroduced');

  const tabAllCount = document.getElementById('tabAllCount');
  const tabUncheckedCount = document.getElementById('tabUncheckedCount');
  const tabCheckedCount = document.getElementById('tabCheckedCount');
  const tabIntroducedCount = document.getElementById('tabIntroducedCount');

  const searchInput = document.getElementById('searchInput');
  const filterTabs = document.getElementById('filterTabs');
  const roleFilterGroup = document.getElementById('roleFilterGroup');
  const surnameFilterRow = document.getElementById('surnameFilterRow');
  const surnameFilterGroup = document.getElementById('surnameFilterGroup');
  const btnResetFilters = document.getElementById('btnResetFilters');
  const guestTableBody = document.getElementById('guestTableBody');
  const emptyState = document.getElementById('emptyState');
  const emptyTitle = document.getElementById('emptyTitle');
  const emptyDesc = document.getElementById('emptyDesc');

  const guestModal = document.getElementById('guestModal');
  const guestModalTitle = document.getElementById('guestModalTitle');
  const guestForm = document.getElementById('guestForm');
  const editGuestId = document.getElementById('editGuestId');
  const inputName = document.getElementById('inputName');
  const inputOrg = document.getElementById('inputOrg');
  const inputTitle = document.getElementById('inputTitle');
  const immediateCheckinWrap = document.getElementById('immediateCheckinWrap');
  const inputImmediateCheckin = document.getElementById('inputImmediateCheckin');
  const editCheckinWrap = document.getElementById('editCheckinWrap');
  const inputEditCheckin = document.getElementById('inputEditCheckin');
  const editCheckinHint = document.getElementById('editCheckinHint');

  const uploadModal = document.getElementById('uploadModal');
  const uploadForm = document.getElementById('uploadForm');
  const dropzone = document.getElementById('dropzone');
  const excelFileInput = document.getElementById('excelFileInput');
  const selectedFileName = document.getElementById('selectedFileName');

  const qrModal = document.getElementById('qrModal');
  const qrContainer = document.getElementById('qrContainer');
  const roomCodeDisplay = document.getElementById('roomCodeDisplay');
  const principalUrlInput = document.getElementById('principalUrlInput');
  const toastContainer = document.getElementById('toastContainer');

  // 工具函式
  function generateId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'g-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function generateRoomId() {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    let code = '';
    for (let i = 0; i < 8; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return 'gcs-' + code;
  }

  function loadOrCreateRoomId() {
    if (isCloudEnabled) {
      return Cloud.getDefaultRoomId();
    }
    let saved = '';
    try {
      saved = localStorage.getItem(ROOM_KEY) || '';
    } catch {}
    if (!saved || !/^gcs-[a-z0-9]{6,12}$/.test(saved)) {
      saved = generateRoomId();
      try { localStorage.setItem(ROOM_KEY, saved); } catch {}
    }
    return saved;
  }

  function loadGuests() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveGuests(strict = false) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(guests));
      return true;
    } catch (err) {
      if (strict) {
        const msg = err && err.name === 'QuotaExceededError'
          ? '瀏覽器本機儲存空間已滿，名單無法儲存'
          : '瀏覽器限制了本機儲存空間（如無痕或隱私模式），名單無法儲存';
        throw new Error(msg);
      }
      return false;
    }
  }

  function getMaxOrder() {
    return guests.reduce((max, g, idx) => {
      const val = typeof g.order === 'number' ? g.order : idx + 1;
      return val > max ? val : max;
    }, 0);
  }

  function formatCloudError(err, fallback) {
    if (!err) return fallback;
    if (err.code === 'permission-denied') {
      return '雲端資料庫權限不足，請確認 Firebase Firestore 的安全規則設定';
    }
    if (err.code === 'unavailable') {
      return '無法連線至雲端資料庫，請檢查網路連線';
    }
    return err.message || fallback;
  }

  function startCloudSync() {
    if (!isCloudEnabled) return;
    if (typeof cloudUnsubscribe === 'function') {
      cloudUnsubscribe();
      cloudUnsubscribe = null;
    }
    cloudConnected = false;
    hasLoadedCloudOnce = false;
    syncPill.classList.add('offline');
    syncText.textContent = '連線雲端資料庫中...';

    try {
      cloudUnsubscribe = Cloud.subscribeGuests(roomId, {
        onData: (cloudGuests, meta) => {
          const prevMap = new Map(guests.map(g => [g.id, g]));
          const changes = (meta && Array.isArray(meta.changes)) ? meta.changes : [];

          if (hasLoadedCloudOnce && !(meta && meta.hasPendingWrites) && changes.length > 0 && changes.length <= 5) {
            for (const chg of changes) {
              const g = chg.guest;
              if (!g || g.updatedBy === deviceId) continue;
              const prev = prevMap.get(g.id);
              if (chg.type === 'modified' && prev) {
                if (!prev.checkedIn && g.checkedIn) {
                  showToast(`🔄 另一台裝置已報到：${g.name}`, 'info');
                } else if (prev.checkedIn && !g.checkedIn) {
                  showToast(`🔄 另一台裝置已取消報到：${g.name}`, 'info');
                } else if (!prev.introduced && g.introduced) {
                  showToast(`🎤 校長已介紹完畢：${g.name}`, 'success');
                } else if (prev.introduced && !g.introduced) {
                  showToast(`🎤 校長已復原待介紹：${g.name}`, 'info');
                }
              } else if (chg.type === 'added' && !prev) {
                showToast(`🔄 另一台裝置新增來賓：${g.name}`, 'info');
              } else if (chg.type === 'removed' && prev) {
                showToast(`🔄 另一台裝置已刪除：${prev.name}`, 'info');
              }
            }
          }

          hasLoadedCloudOnce = true;
          cloudConnected = true;
          guests = cloudGuests;
          saveGuests(false);
          notifyLocalTabs('sync', {});
          render();
          syncPill.classList.remove('offline');
          syncText.textContent = meta && meta.fromCache
            ? `☁️ 雲端快取模式（場次：${roomId}）`
            : `☁️ 多機即時同步中（場次：${roomId}）`;
        },
        onError: (err) => {
          cloudConnected = false;
          syncPill.classList.add('offline');
          syncText.textContent = '雲端同步異常，請檢查網路或權限';
          showToast(formatCloudError(err, '雲端同步失敗'), 'error');
        }
      });
    } catch (err) {
      syncPill.classList.add('offline');
      syncText.textContent = '雲端連線失敗';
      showToast(formatCloudError(err, '無法啟動雲端同步'), 'error');
    }
  }

  function getPrincipalUrl() {
    const url = new URL('./principal.html', window.location.href);
    url.searchParams.set('room', roomId);
    return url.toString();
  }

  function getWelcomeUrl() {
    const url = new URL('./welcome.html', window.location.href);
    url.searchParams.set('room', roomId);
    return url.toString();
  }

  function updatePrincipalLinks() {
    btnOpenPrincipal.href = getPrincipalUrl();
    if (btnOpenWelcome) btnOpenWelcome.href = getWelcomeUrl();
    if (modalOpenTarget) {
      modalOpenTarget.href = currentQrTarget === 'welcome' ? getWelcomeUrl() : getPrincipalUrl();
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTime(iso) {
    if (!iso) return '—';
    return new Date(iso).toLocaleTimeString('zh-TW', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function showToast(message, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, 2800);
  }

  function openModal(modalEl) {
    modalEl.classList.add('open');
  }

  function closeModal(modalEl) {
    modalEl.classList.remove('open');
  }

  // 即時通知同裝置分頁（BroadcastChannel 毫秒級同步，搭配雲端 Firestore 跨裝置同步）
  function notifyLocalTabs(reason = 'update', meta = {}) {
    if (!bc) return;
    try {
      bc.postMessage({
        type: 'sync',
        reason,
        meta,
        guests,
        roomId,
        timestamp: new Date().toISOString()
      });
    } catch {}
  }

  // 同步廣播給所有校長畫面（本機分頁 + 跨裝置 PeerJS；雲端模式由 Firestore 推播跨裝置 + BC 加速同機分頁）
  function broadcastSync(reason = 'update', meta = {}, strictSave = false) {
    saveGuests(strictSave);
    notifyLocalTabs(reason, meta);
    if (isCloudEnabled) {
      return;
    }
    const payload = {
      type: 'sync',
      reason,
      meta,
      guests,
      roomId,
      timestamp: new Date().toISOString()
    };

    for (const [pid, conn] of peerConnections.entries()) {
      if (conn && conn.open) {
        try {
          conn.send(payload);
        } catch {
          peerConnections.delete(pid);
        }
      } else {
        peerConnections.delete(pid);
      }
    }
    updateSyncStatusUI();
  }

  function updateSyncStatusUI() {
    if (isCloudEnabled) {
      syncPill.classList.toggle('offline', !cloudConnected);
      syncText.textContent = cloudConnected
        ? `☁️ 雲端即時同步中（場次：${roomId}）`
        : '連線雲端資料庫中...';
      return;
    }
    const count = peerConnections.size;
    if (!peer || peer.disconnected || peer.destroyed) {
      syncPill.classList.add('offline');
      syncText.textContent = '連線伺服器重連中...';
      return;
    }
    syncPill.classList.remove('offline');
    syncText.textContent = count > 0
      ? `即時同步中・已連線 ${count} 台裝置`
      : '即時同步待命中（可掃 QR Code 連線）';
  }

  // 處理來自校長端的操作指令（例如：介紹完畢 / 復原）
  function handleRemoteAction(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'request-sync') {
      broadcastSync('init', {});
      return;
    }
    if (msg.type === 'set-introduced' && msg.id) {
      const guest = guests.find(g => g.id === msg.id);
      if (!guest || !guest.checkedIn) return;
      guest.introduced = Boolean(msg.introduced);
      guest.introducedAt = guest.introduced ? new Date().toISOString() : null;
      render();
      broadcastSync(guest.introduced ? 'introduced' : 'unintroduced', {
        guestId: guest.id,
        guestName: guest.name
      });
      showToast(
        guest.introduced ? `校長已介紹完畢：${guest.name}` : `校長已將 ${guest.name} 復原為待介紹`,
        guest.introduced ? 'success' : 'info'
      );
    }
  }

  // 同裝置分頁同步
  if (bc) {
    bc.onmessage = (evt) => {
      handleRemoteAction(evt.data);
    };
  }

  // 初始化 PeerJS（報到台作為 Host）
  function initPeerHost() {
    if (typeof Peer === 'undefined') {
      syncPill.classList.add('offline');
      syncText.textContent = '僅本機分頁同步';
      return;
    }

    if (peer) {
      try { peer.destroy(); } catch {}
      peerConnections.clear();
    }

    peer = new Peer(roomId, { debug: 0 });

    peer.on('open', () => {
      updateSyncStatusUI();
    });

    peer.on('connection', (conn) => {
      conn.on('open', () => {
        peerConnections.set(conn.peer, conn);
        updateSyncStatusUI();
        conn.send({
          type: 'sync',
          reason: 'init',
          meta: {},
          guests,
          roomId,
          timestamp: new Date().toISOString()
        });
        showToast('校長裝置已成功連線！', 'success');
      });

      conn.on('data', (data) => {
        if (data && data.type === 'ping') {
          if (conn.open) conn.send({ type: 'pong' });
          return;
        }
        handleRemoteAction(data);
      });

      conn.on('close', () => {
        peerConnections.delete(conn.peer);
        updateSyncStatusUI();
      });

      conn.on('error', () => {
        peerConnections.delete(conn.peer);
        updateSyncStatusUI();
      });
    });

    peer.on('disconnected', () => {
      updateSyncStatusUI();
      setTimeout(() => {
        if (peer && !peer.destroyed && peer.disconnected) {
          try { peer.reconnect(); } catch {}
        }
      }, 3000);
    });

    peer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        // 如果同一個房間代碼已被另一分頁佔用，自動換一個新代碼
        roomId = generateRoomId();
        localStorage.setItem(ROOM_KEY, roomId);
        updatePrincipalLinks();
        setTimeout(initPeerHost, 600);
        return;
      }
      updateSyncStatusUI();
    });
  }

  const QUICK_ROLES = ['會長', '校長', '議員', '里長'];

  function matchesRole(guest, role) {
    if (!role) return true;
    const text = `${guest.title || ''} ${guest.organization || ''}`;
    return text.includes(role);
  }

  function getGuestSurname(guest) {
    const trimmed = String(guest.name || '').trim();
    return trimmed ? trimmed.charAt(0) : '';
  }

  function renderQuickFilters() {
    // 計算各職稱人數（以目前報到狀態篩選為基準）
    const statusFiltered = guests.filter(g => {
      if (currentFilter === 'unchecked' && g.checkedIn) return false;
      if (currentFilter === 'checked' && !g.checkedIn) return false;
      if (currentFilter === 'introduced' && !g.introduced) return false;
      return true;
    });

    QUICK_ROLES.forEach(role => {
      const count = statusFiltered.filter(g => matchesRole(g, role)).length;
      const countEl = roleFilterGroup.querySelector(`[data-role-count="${role}"]`);
      if (countEl) countEl.textContent = count;
      const btn = roleFilterGroup.querySelector(`button[data-role="${role}"]`);
      if (btn) btn.classList.toggle('is-empty', count === 0);
    });

    roleFilterGroup.querySelectorAll('button[data-role]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.role === selectedRole);
    });

    // 動態統計姓氏（以目前報到狀態 + 職稱篩選為基準，讓點完職稱後姓氏列表更精準）
    const surnameSource = statusFiltered.filter(g => matchesRole(g, selectedRole));
    const surnameMap = new Map();
    for (const g of surnameSource) {
      const s = getGuestSurname(g);
      if (!s) continue;
      surnameMap.set(s, (surnameMap.get(s) || 0) + 1);
    }

    if (selectedSurname && !surnameMap.has(selectedSurname)) {
      selectedSurname = '';
    }

    if (surnameMap.size === 0) {
      surnameFilterRow.style.display = 'none';
      surnameFilterGroup.innerHTML = '';
    } else {
      surnameFilterRow.style.display = 'flex';
      const sortedSurnames = [...surnameMap.entries()].sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0], 'zh-Hant');
      });

      const allBtn = `<button class="filter-chip surname-chip ${selectedSurname === '' ? 'active' : ''}" data-surname="" type="button">全部</button>`;
      const surnameBtns = sortedSurnames.map(([s, cnt]) =>
        `<button class="filter-chip surname-chip ${selectedSurname === s ? 'active' : ''}" data-surname="${escapeHtml(s)}" type="button">${escapeHtml(s)} <span class="chip-count">${cnt}</span></button>`
      ).join('');
      surnameFilterGroup.innerHTML = allBtn + surnameBtns;
    }

    // 是否顯示「清除篩選」按鈕
    const hasActiveFilter = Boolean(selectedRole || selectedSurname || searchQuery.trim() || currentFilter !== 'all');
    btnResetFilters.style.display = hasActiveFilter ? 'inline-flex' : 'none';
  }

  // 渲染畫面
  function render() {
    const total = guests.length;
    const checkedCount = guests.filter(g => g.checkedIn).length;
    const uncheckedCount = total - checkedCount;
    const introducedCount = guests.filter(g => g.introduced).length;

    statTotal.textContent = total;
    statCheckedIn.textContent = checkedCount;
    statPending.textContent = uncheckedCount;
    statIntroduced.textContent = introducedCount;

    tabAllCount.textContent = total;
    tabUncheckedCount.textContent = uncheckedCount;
    tabCheckedCount.textContent = checkedCount;
    tabIntroducedCount.textContent = introducedCount;

    renderQuickFilters();

    const q = searchQuery.trim().toLowerCase();
    const filtered = guests.filter(g => {
      if (currentFilter === 'unchecked' && g.checkedIn) return false;
      if (currentFilter === 'checked' && !g.checkedIn) return false;
      if (currentFilter === 'introduced' && !g.introduced) return false;
      if (selectedRole && !matchesRole(g, selectedRole)) return false;
      if (selectedSurname && getGuestSurname(g) !== selectedSurname) return false;
      if (q) {
        const hay = `${g.name} ${g.organization} ${g.title}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // 未報到排前面，已報到的來賓自動移至表單最後面
    filtered.sort((a, b) => {
      const aChecked = Boolean(a.checkedIn);
      const bChecked = Boolean(b.checkedIn);
      if (aChecked !== bChecked) {
        return aChecked ? 1 : -1;
      }
      return 0;
    });

    if (filtered.length === 0) {
      guestTableBody.innerHTML = '';
      emptyState.style.display = 'block';
      if (guests.length === 0) {
        emptyTitle.textContent = '目前尚無來賓名單';
        emptyDesc.textContent = '請點選上方「上傳 Excel 名單」或「新增來賓」開始建立名單。';
      } else {
        emptyTitle.textContent = '沒有符合條件的來賓';
        emptyDesc.textContent = '請嘗試切換篩選條件或清除搜尋關鍵字。';
      }
      return;
    }

    emptyState.style.display = 'none';
    guestTableBody.innerHTML = filtered.map(g => {
      let introBadge = '<span class="badge badge-pending">尚未報到</span>';
      if (g.checkedIn && !g.introduced) {
        introBadge = '<span class="badge badge-waiting">⏳ 待校長介紹</span>';
      } else if (g.introduced) {
        introBadge = `<span class="badge badge-done">✓ 已介紹 (${formatTime(g.introducedAt)})</span>`;
      }

      const isLocked = Boolean(g.checkedIn && g.introduced);

      return `
        <tr class="${g.checkedIn ? 'is-checked-in' : ''}" data-id="${escapeHtml(g.id)}">
          <td>
            <label class="checkin-label ${isLocked ? 'is-locked' : ''}" title="${isLocked ? '校長已介紹完畢，為避免誤觸已鎖定；如需取消報到請點選右側「編輯」' : ''}">
              <input
                type="checkbox"
                class="checkin-checkbox"
                data-action="toggle-checkin"
                data-id="${escapeHtml(g.id)}"
                ${g.checkedIn ? 'checked' : ''}
                ${isLocked ? 'disabled' : ''}
              />
              <span>${isLocked ? '🔒 已報到' : (g.checkedIn ? '已報到' : '報到')}</span>
            </label>
          </td>
          <td class="guest-name-cell">${escapeHtml(g.name)}</td>
          <td>${escapeHtml(g.organization) || '<span style="color:#94a3b8;">—</span>'}</td>
          <td>${escapeHtml(g.title) || '<span style="color:#94a3b8;">—</span>'}</td>
          <td>${introBadge}</td>
          <td>
            <div class="row-action-stack">
              <button class="btn btn-outline row-action-btn" data-action="edit" data-id="${escapeHtml(g.id)}" type="button">編輯</button>
              <button class="btn btn-danger-outline row-action-btn" data-action="delete" data-id="${escapeHtml(g.id)}" type="button">刪除</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  // Excel 欄位智慧解析
  function pickColumnValue(row, keys, useFallback, colIndex) {
    for (const key of keys) {
      if (row[key] !== undefined && String(row[key]).trim() !== '') {
        return String(row[key]).trim();
      }
    }
    const rowKeys = Object.keys(row);
    for (const rk of rowKeys) {
      const normalized = rk.trim().toLowerCase();
      if (keys.some(k => normalized === k.toLowerCase() || normalized.includes(k.toLowerCase()))) {
        if (String(row[rk]).trim() !== '') {
          return String(row[rk]).trim();
        }
      }
    }
    if (useFallback && rowKeys[colIndex] !== undefined) {
      return String(row[rowKeys[colIndex]] || '').trim();
    }
    return '';
  }

  // 下載 Excel 範本
  function downloadTemplate() {
    if (typeof XLSX === 'undefined') {
      showToast('Excel 元件尚未載入完成，請稍後再試', 'error');
      return;
    }
    const sampleData = [
      { 姓名: '王大明', 單位: '台北市教育局', 職稱: '局長' },
      { 姓名: '林美華', 單位: '國立台灣大學', 職稱: '副校長' },
      { 姓名: '陳志豪', 單位: '家長會', 職稱: '會長' }
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    ws['!cols'] = [{ wch: 16 }, { wch: 24 }, { wch: 16 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '來賓名單');
    XLSX.writeFile(wb, '來賓名單範本.xlsx');
    showToast('已下載 Excel 範本', 'success');
  }

  // 匯出報到紀錄
  function exportExcel() {
    if (typeof XLSX === 'undefined') {
      showToast('Excel 元件尚未載入完成，請稍後再試', 'error');
      return;
    }
    const fmt = iso => iso ? new Date(iso).toLocaleString('zh-TW', { hour12: false }) : '';
    const rows = guests.map((g, idx) => ({
      編號: idx + 1,
      姓名: g.name,
      單位: g.organization,
      職稱: g.title,
      報到狀態: g.checkedIn ? '已報到' : '未報到',
      報到時間: fmt(g.checkedInAt),
      校長介紹狀態: g.introduced ? '已介紹完畢' : (g.checkedIn ? '待介紹' : '-'),
      介紹完成時間: fmt(g.introducedAt)
    }));

    const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [
      { 編號: '', 姓名: '', 單位: '', 職稱: '', 報到狀態: '', 報到時間: '', 校長介紹狀態: '', 介紹完成時間: '' }
    ]);
    ws['!cols'] = [
      { wch: 8 }, { wch: 16 }, { wch: 24 }, { wch: 16 },
      { wch: 12 }, { wch: 22 }, { wch: 14 }, { wch: 22 }
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '報到紀錄');
    const dateStr = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `來賓報到紀錄_${dateStr}.xlsx`);
    showToast('已匯出報到紀錄 Excel', 'success');
  }

  // 顯示 QR Code
  function renderQrModal() {
    const isWelcome = currentQrTarget === 'welcome';
    const url = isWelcome ? getWelcomeUrl() : getPrincipalUrl();
    principalUrlInput.value = url;
    roomCodeDisplay.textContent = roomId;
    if (modalOpenTarget) modalOpenTarget.href = url;
    if (qrDescText) {
      if (isCloudEnabled) {
        qrDescText.textContent = isWelcome
          ? '已啟用雲端同步：用大螢幕電腦或拍照平板掃描下方 QR Code 即可即時顯示已報到貴賓（名單已永久儲存於雲端）。'
          : '已啟用雲端同步：請讓校長用平板或手機掃描下方 QR Code 即可跨裝置即時同步（報到台關閉資料也不會遺失）。';
      } else {
        qrDescText.textContent = isWelcome
          ? '請用大螢幕電腦或拍照平板掃描下方 QR Code，即可開啟全螢幕迎賓拍照畫面（活動期間請保持本報到台分頁開啟）：'
          : '請讓校長用平板或手機掃描下方 QR Code，即可跨裝置即時同步（活動期間請保持本報到台分頁開啟）：';
      }
    }
    if (qrTargetTabs) {
      qrTargetTabs.querySelectorAll('button[data-qr-target]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.qrTarget === currentQrTarget);
      });
    }
    qrContainer.innerHTML = '';
    if (typeof QRCode !== 'undefined') {
      new QRCode(qrContainer, {
        text: url,
        width: 210,
        height: 210,
        colorDark: '#1e293b',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M
      });
    } else {
      qrContainer.textContent = '請直接複製下方網址開啟';
    }
  }

  // 事件綁定：搜尋與篩選
  searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    render();
  });

  filterTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-tab');
    if (!btn) return;
    currentFilter = btn.dataset.filter;
    filterTabs.querySelectorAll('.filter-tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    render();
  });

  // 職稱快篩（點已選中的可再次點取消）
  roleFilterGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-role]');
    if (!btn) return;
    const role = btn.dataset.role;
    selectedRole = (selectedRole === role && role !== '') ? '' : role;
    selectedSurname = '';
    render();
  });

  // 姓氏快篩（點已選中的可再次點取消）
  surnameFilterGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-surname]');
    if (!btn) return;
    const surname = btn.dataset.surname;
    selectedSurname = (selectedSurname === surname && surname !== '') ? '' : surname;
    render();
  });

  // 一鍵清除所有篩選
  btnResetFilters.addEventListener('click', () => {
    currentFilter = 'all';
    selectedRole = '';
    selectedSurname = '';
    searchQuery = '';
    searchInput.value = '';
    filterTabs.querySelectorAll('.filter-tab').forEach(b => {
      b.classList.toggle('active', b.dataset.filter === 'all');
    });
    render();
  });

  // 事件：勾選報到
  guestTableBody.addEventListener('change', async (e) => {
    const checkbox = e.target.closest('[data-action="toggle-checkin"]');
    if (!checkbox) return;
    const guest = guests.find(g => g.id === checkbox.dataset.id);
    if (!guest) return;

    const checkedIn = checkbox.checked;
    if (!checkedIn && guest.introduced) {
      checkbox.checked = true;
      showToast('校長已介紹完畢，不可直接取消報到；如需取消請點選右側「編輯」', 'error');
      return;
    }

    const now = new Date().toISOString();
    const patch = checkedIn
      ? { checkedIn: true, checkedInAt: now, updatedBy: deviceId }
      : { checkedIn: false, checkedInAt: null, introduced: false, introducedAt: null, updatedBy: deviceId };

    if (isCloudEnabled) {
      if (inFlightCheckins.has(guest.id)) return;
      inFlightCheckins.add(guest.id);
      // 先樂觀更新畫面並即時通知同裝置分頁，同時寫入雲端推播給其他裝置
      const prevState = {
        checkedIn: guest.checkedIn,
        checkedInAt: guest.checkedInAt,
        introduced: guest.introduced,
        introducedAt: guest.introducedAt,
        updatedBy: guest.updatedBy
      };
      Object.assign(guest, patch);
      render();
      notifyLocalTabs(checkedIn ? 'checkin' : 'uncheckin', { guestId: guest.id, guestName: guest.name });

      try {
        await Cloud.updateGuest(roomId, guest.id, patch);
        showToast(checkedIn ? `✓ ${guest.name} 已報到（已同步至雲端）` : `已取消 ${guest.name} 的報到`, checkedIn ? 'success' : 'info');
      } catch (err) {
        Object.assign(guest, prevState);
        render();
        showToast(formatCloudError(err, '更新報到狀態失敗'), 'error');
      } finally {
        inFlightCheckins.delete(guest.id);
      }
      return;
    }

    const prevState = {
      checkedIn: guest.checkedIn,
      checkedInAt: guest.checkedInAt,
      introduced: guest.introduced,
      introducedAt: guest.introducedAt
    };
    Object.assign(guest, patch);

    try {
      broadcastSync(checkedIn ? 'checkin' : 'uncheckin', { guestId: guest.id, guestName: guest.name }, true);
      render();
      showToast(checkedIn ? `✓ ${guest.name} 已報到（已同步至校長畫面）` : `已取消 ${guest.name} 的報到`, checkedIn ? 'success' : 'info');
    } catch (err) {
      Object.assign(guest, prevState);
      checkbox.checked = !checkedIn;
      showToast(err.message || '儲存報到狀態失敗', 'error');
    }
  });

  // 事件：編輯 / 刪除
  guestTableBody.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-action="edit"]');
    if (editBtn) {
      const guest = guests.find(g => g.id === editBtn.dataset.id);
      if (!guest) return;
      editGuestId.value = guest.id;
      guestModalTitle.textContent = '編輯來賓資料';
      inputName.value = guest.name;
      inputOrg.value = guest.organization;
      inputTitle.value = guest.title;
      immediateCheckinWrap.style.display = 'none';
      if (guest.checkedIn) {
        editCheckinWrap.style.display = 'flex';
        inputEditCheckin.checked = true;
        editCheckinHint.textContent = guest.introduced
          ? '⚠ 校長已介紹完畢；若取消勾選並儲存，將清除報到與介紹紀錄'
          : '已報到（取消勾選並儲存即可取消報到）';
      } else {
        editCheckinWrap.style.display = 'none';
      }
      openModal(guestModal);
      inputName.focus();
      return;
    }

    const delBtn = e.target.closest('[data-action="delete"]');
    if (delBtn) {
      const idx = guests.findIndex(g => g.id === delBtn.dataset.id);
      if (idx === -1) return;
      const target = guests[idx];
      if (!confirm(`確定要刪除來賓「${target.name}」嗎？`)) return;

      if (isCloudEnabled) {
        try {
          await Cloud.deleteGuest(roomId, target.id);
          showToast(`已刪除 ${target.name}`, 'info');
        } catch (err) {
          showToast(formatCloudError(err, '刪除來賓失敗'), 'error');
        }
        return;
      }

      guests.splice(idx, 1);
      try {
        broadcastSync('delete', { guestId: target.id, guestName: target.name }, true);
        render();
        showToast(`已刪除 ${target.name}`, 'info');
      } catch (err) {
        guests.splice(idx, 0, target);
        showToast(err.message || '儲存刪除失敗', 'error');
      }
    }
  });

  // 新增 / 編輯送出
  document.getElementById('btnAddGuest').addEventListener('click', () => {
    editGuestId.value = '';
    guestModalTitle.textContent = '新增來賓';
    guestForm.reset();
    immediateCheckinWrap.style.display = 'flex';
    editCheckinWrap.style.display = 'none';
    openModal(guestModal);
    inputName.focus();
  });

  guestForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = editGuestId.value;
    const name = inputName.value.trim();
    const organization = inputOrg.value.trim();
    const title = inputTitle.value.trim();

    if (!name) {
      showToast('請輸入來賓姓名', 'error');
      return;
    }

    const now = new Date().toISOString();
    if (id) {
      const guest = guests.find(g => g.id === id);
      if (guest) {
        const wantsUncheckin = guest.checkedIn && !inputEditCheckin.checked;
        if (wantsUncheckin && guest.introduced) {
          if (!confirm(`「${guest.name}」已經由校長介紹完畢，確定要取消報到並清除介紹紀錄嗎？`)) {
            return;
          }
        }
        const updatedGuest = {
          ...guest,
          name,
          organization,
          title,
          updatedBy: deviceId,
          ...(wantsUncheckin ? { checkedIn: false, checkedInAt: null, introduced: false, introducedAt: null } : {})
        };

        if (isCloudEnabled) {
          try {
            await Cloud.upsertGuest(roomId, updatedGuest);
            showToast(wantsUncheckin ? `已更新資料並取消 ${name} 的報到` : `已更新 ${name} 的資料`, 'success');
            closeModal(guestModal);
          } catch (err) {
            showToast(formatCloudError(err, '更新來賓資料失敗'), 'error');
          }
          return;
        }

        const snapshot = { ...guest };
        Object.assign(guest, updatedGuest);
        try {
          broadcastSync(wantsUncheckin ? 'uncheckin' : 'update', { guestId: guest.id, guestName: guest.name }, true);
          render();
          showToast(wantsUncheckin ? `已更新資料並取消 ${name} 的報到` : `已更新 ${name} 的資料`, 'success');
          closeModal(guestModal);
        } catch (err) {
          Object.assign(guest, snapshot);
          showToast(err.message || '儲存資料失敗', 'error');
        }
      }
    } else {
      const checkedIn = inputImmediateCheckin.checked;
      const newGuest = {
        id: generateId(),
        name,
        organization,
        title,
        checkedIn,
        checkedInAt: checkedIn ? now : null,
        introduced: false,
        introducedAt: null,
        createdAt: now,
        order: getMaxOrder() + 1,
        updatedBy: deviceId
      };

      if (isCloudEnabled) {
        try {
          await Cloud.upsertGuest(roomId, newGuest);
          showToast(checkedIn ? `已新增並報到：${name}` : `已新增來賓：${name}`, 'success');
          closeModal(guestModal);
        } catch (err) {
          showToast(formatCloudError(err, '新增來賓失敗'), 'error');
        }
        return;
      }

      guests.push(newGuest);
      try {
        broadcastSync(checkedIn ? 'checkin' : 'add', { guestId: newGuest.id, guestName: newGuest.name }, true);
        render();
        showToast(checkedIn ? `已新增並報到：${name}` : `已新增來賓：${name}`, 'success');
        closeModal(guestModal);
      } catch (err) {
        guests.pop();
        showToast(err.message || '儲存來賓失敗', 'error');
      }
    }
  });

  // 上傳 Excel
  document.getElementById('btnUploadExcel').addEventListener('click', () => {
    selectedFile = null;
    excelFileInput.value = '';
    selectedFileName.textContent = '';
    uploadForm.querySelector('input[name="uploadMode"][value="append"]').checked = true;
    openModal(uploadModal);
  });

  dropzone.addEventListener('click', () => excelFileInput.click());
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files.length > 0) {
      selectedFile = e.dataTransfer.files[0];
      selectedFileName.textContent = `已選擇：${selectedFile.name}`;
    }
  });
  excelFileInput.addEventListener('change', () => {
    if (excelFileInput.files.length > 0) {
      selectedFile = excelFileInput.files[0];
      selectedFileName.textContent = `已選擇：${selectedFile.name}`;
    }
  });

  async function readWorkbookFromFile(file) {
    const arrayBuffer = await file.arrayBuffer();
    const isCsv = /\.csv$/i.test(file.name || '');
    if (isCsv && typeof TextDecoder !== 'undefined') {
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(arrayBuffer);
        return XLSX.read(text, { type: 'string' });
      } catch {
        // 非 UTF-8（例如 Big5 / ANSI CSV）則退回原本的 array 解析
      }
    }
    return XLSX.read(arrayBuffer, { type: 'array' });
  }

  uploadForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selectedFile) {
      showToast('請先選擇要上傳的 Excel 檔案', 'error');
      return;
    }
    if (typeof XLSX === 'undefined') {
      showToast('Excel 解析元件尚未載入，請確認網路連線', 'error');
      return;
    }

    const mode = uploadForm.querySelector('input[name="uploadMode"]:checked').value;
    if (mode === 'replace' && guests.length > 0) {
      if (!confirm('選擇「覆蓋現有名單」將清除現有的報到與介紹紀錄，確定要繼續嗎？')) {
        return;
      }
    }

    const origBtnText = uploadSubmitBtn ? uploadSubmitBtn.textContent : '開始匯入';
    if (uploadSubmitBtn) {
      uploadSubmitBtn.disabled = true;
      uploadSubmitBtn.textContent = isCloudEnabled ? '上傳儲存中...' : '匯入中...';
    }

    try {
      const workbook = await readWorkbookFromFile(selectedFile);
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) throw new Error('Excel 檔案中沒有工作表');

      const sheet = workbook.Sheets[firstSheetName];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      if (rows.length === 0) throw new Error('Excel 工作表中沒有任何資料列');

      const nameKeys = ['姓名', '來賓姓名', '貴賓姓名', '名稱', '名字', 'name'];
      const orgKeys = ['單位', '服務單位', '機構', '機關', '公司', '學校', '所屬單位', 'organization', 'org', 'unit', 'company'];
      const titleKeys = ['職稱', '頭銜', '職務', '稱謂', 'title', 'position'];

      const sampleKeys = Object.keys(rows[0]).map(k => k.trim().toLowerCase());
      const hasRecognizedHeader = sampleKeys.some(k =>
        nameKeys.some(nk => k.includes(nk.toLowerCase())) ||
        orgKeys.some(ok => k.includes(ok.toLowerCase())) ||
        titleKeys.some(tk => k.includes(tk.toLowerCase()))
      );

      const now = new Date().toISOString();
      const baseOrder = mode === 'replace' ? 0 : getMaxOrder();
      const imported = [];
      for (const row of rows) {
        const name = pickColumnValue(row, nameKeys, !hasRecognizedHeader, 0);
        const organization = pickColumnValue(row, orgKeys, !hasRecognizedHeader, 1);
        const title = pickColumnValue(row, titleKeys, !hasRecognizedHeader, 2);
        if (!name) continue;

        imported.push({
          id: generateId(),
          name,
          organization,
          title,
          checkedIn: false,
          checkedInAt: null,
          introduced: false,
          introducedAt: null,
          createdAt: now,
          order: baseOrder + imported.length + 1
        });
      }

      if (imported.length === 0) {
        throw new Error('找不到有效的來賓資料，請確認檔案包含「姓名」、「單位」、「職稱」欄位');
      }

      if (isCloudEnabled) {
        await Cloud.batchImportGuests(roomId, imported, mode, baseOrder);
        showToast(`成功匯入 ${imported.length} 位來賓（已儲存至雲端）！`, 'success');
        closeModal(uploadModal);
        return;
      }

      const prevGuests = [...guests];
      if (mode === 'replace') {
        guests = imported;
      } else {
        guests.push(...imported);
      }

      try {
        broadcastSync('upload', { count: imported.length, mode }, true);
        render();
        showToast(`成功匯入 ${imported.length} 位來賓！`, 'success');
        closeModal(uploadModal);
      } catch (saveErr) {
        guests = prevGuests;
        throw saveErr;
      }
    } catch (err) {
      showToast(formatCloudError(err, err.message || '無法解析 Excel 檔案'), 'error');
    } finally {
      if (uploadSubmitBtn) {
        uploadSubmitBtn.disabled = false;
        uploadSubmitBtn.textContent = origBtnText;
      }
    }
  });

  // 範本 / 匯出 / 清空
  document.getElementById('btnDownloadTemplate').addEventListener('click', downloadTemplate);
  document.getElementById('btnTemplateInModal').addEventListener('click', downloadTemplate);
  document.getElementById('btnExportExcel').addEventListener('click', exportExcel);

  document.getElementById('btnClearAll').addEventListener('click', async () => {
    if (guests.length === 0) {
      showToast('名單已經是空的', 'info');
      return;
    }
    if (!confirm(`確定要清空全部 ${guests.length} 筆來賓名單與報到紀錄嗎？此動作無法復原。`)) {
      return;
    }

    if (isCloudEnabled) {
      try {
        await Cloud.clearAllGuests(roomId);
        showToast('已清空雲端全部名單', 'info');
      } catch (err) {
        showToast(formatCloudError(err, '清空雲端名單失敗'), 'error');
      }
      return;
    }

    const prevGuests = [...guests];
    guests = [];
    try {
      broadcastSync('clear', {}, true);
      render();
      showToast('已清空全部名單', 'info');
    } catch (err) {
      guests = prevGuests;
      showToast(err.message || '清空名單失敗', 'error');
    }
  });

  // QR Code 彈窗與更換代碼
  document.getElementById('btnShowQr').addEventListener('click', () => {
    renderQrModal();
    openModal(qrModal);
  });

  if (qrTargetTabs) {
    qrTargetTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-qr-target]');
      if (!btn) return;
      currentQrTarget = btn.dataset.qrTarget;
      renderQrModal();
    });
  }

  document.getElementById('btnRegenRoom').addEventListener('click', () => {
    const confirmMsg = isCloudEnabled
      ? '更換活動場次代碼將切換至一份全新的雲端名單，且校長平板需重新掃描 QR Code，確定要更換嗎？'
      : '更換連線代碼後，已連線的校長平板需要重新掃描新的 QR Code，確定要更換嗎？';
    if (!confirm(confirmMsg)) return;
    roomId = generateRoomId();
    try { localStorage.setItem(ROOM_KEY, roomId); } catch {}
    if (isCloudEnabled) {
      const url = new URL(window.location.href);
      url.searchParams.set('room', roomId);
      window.history.replaceState({}, '', url.toString());
      startCloudSync();
    } else {
      initPeerHost();
    }
    updatePrincipalLinks();
    renderQrModal();
    showToast('已切換至新的連線代碼', 'info');
  });

  document.getElementById('btnCopyUrl').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(principalUrlInput.value);
      showToast('已複製校長畫面網址', 'success');
    } catch {
      principalUrlInput.select();
      document.execCommand('copy');
      showToast('已複製校長畫面網址', 'success');
    }
  });

  if (btnDismissCloudNotice && cloudNoticeBanner) {
    btnDismissCloudNotice.addEventListener('click', () => {
      cloudNoticeBanner.style.display = 'none';
    });
  }

  // 關閉彈窗
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => {
      const modalEl = document.getElementById(btn.dataset.closeModal);
      if (modalEl) closeModal(modalEl);
    });
  });

  [guestModal, uploadModal, qrModal].forEach(backdrop => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop);
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      [guestModal, uploadModal, qrModal].forEach(closeModal);
    }
  });

  // 啟動
  updatePrincipalLinks();
  render();
  if (isCloudEnabled) {
    if (cloudNoticeBanner) cloudNoticeBanner.style.display = 'none';
    startCloudSync();
  } else {
    if (cloudNoticeBanner) cloudNoticeBanner.style.display = 'flex';
    initPeerHost();
  }
})();
