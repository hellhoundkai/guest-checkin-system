(() => {
  const STORAGE_KEY = 'guest_checkin_guests_v1';
  const CHANNEL_NAME = 'guest-checkin-sync-channel';

  const params = new URLSearchParams(window.location.search);
  let targetRoomId = (params.get('room') || '').trim();

  const Cloud = window.CloudStore || null;
  const isCloudEnabled = Boolean(Cloud && Cloud.isConfigured() && Cloud.init());
  let cloudUnsubscribe = null;
  let hasLoadedCloudOnce = false;
  let prevCheckedInIds = new Set();

  let guests = loadLocalGuests();
  let activeTab = 'waiting'; // 'waiting' | 'done'
  let sortOrder = 'asc'; // 'asc' | 'desc'
  let soundEnabled = false;
  const recentArrivals = new Map();

  let peer = null;
  let hostConn = null;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

  // DOM 元素
  const syncPill = document.getElementById('syncPill');
  const syncText = document.getElementById('syncText');
  const connectBanner = document.getElementById('connectBanner');
  const manualConnectForm = document.getElementById('manualConnectForm');
  const manualRoomInput = document.getElementById('manualRoomInput');

  const cardWaiting = document.getElementById('cardWaiting');
  const cardDone = document.getElementById('cardDone');
  const waitingCount = document.getElementById('waitingCount');
  const doneCount = document.getElementById('doneCount');
  const listTitle = document.getElementById('listTitle');
  const btnSortToggle = document.getElementById('btnSortToggle');
  const btnSoundToggle = document.getElementById('btnSoundToggle');
  const guestCardList = document.getElementById('guestCardList');
  const emptyState = document.getElementById('emptyState');
  const emptyIcon = document.getElementById('emptyIcon');
  const emptyTitle = document.getElementById('emptyTitle');
  const emptyDesc = document.getElementById('emptyDesc');
  const toastContainer = document.getElementById('toastContainer');

  function loadLocalGuests() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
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
    if (!iso) return '';
    return new Date(iso).toLocaleTimeString('zh-TW', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function getElapsedInfo(iso) {
    if (!iso) return { text: '', isRecent: true };
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 60) {
      return {
        text: diffSec < 10 ? '🚶 剛剛報到' : `🚶 ${diffSec} 秒前報到`,
        isRecent: true
      };
    }
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) {
      return {
        text: mins < 3 ? `🚶 ${mins} 分鐘前報到` : `⏱ ${mins} 分鐘前報到`,
        isRecent: mins < 3
      };
    }
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return {
      text: remMins > 0 ? `⏱ ${hrs} 小時 ${remMins} 分前報到` : `⏱ ${hrs} 小時前報到`,
      isRecent: false
    };
  }

  function updateElapsedTimers() {
    document.querySelectorAll('[data-elapsed-at]').forEach(el => {
      const iso = el.dataset.elapsedAt;
      const info = getElapsedInfo(iso);
      el.textContent = info.text;
      el.classList.toggle('is-recent', info.isRecent);
      el.classList.toggle('is-ready', !info.isRecent);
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
    }, 2600);
  }

  function playGentleChime() {
    if (!soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch {}
  }

  function applyIncomingSync(data) {
    if (!data || data.type !== 'sync' || !Array.isArray(data.guests)) return;
    guests = data.guests;

    if (data.reason === 'checkin' && data.meta?.guestId) {
      recentArrivals.set(data.meta.guestId, Date.now() + 15000);
      playGentleChime();
      if (data.meta.guestName) {
        showToast(`新貴賓報到：${data.meta.guestName}`, 'info');
      }
      setTimeout(() => render(), 15200);
    }
    render();
  }

  function setStatus(online, text) {
    syncPill.classList.toggle('offline', !online);
    syncText.textContent = text;
  }

  // 同裝置分頁同步（即使在雲端模式下也做毫秒級加速，避免等待網路往返）
  if (bc) {
    bc.onmessage = (evt) => {
      const data = evt.data;
      if (data && data.type === 'sync' && Array.isArray(data.guests)) {
        if (isCloudEnabled && data.roomId && targetRoomId && data.roomId !== targetRoomId) {
          return;
        }
        if (isCloudEnabled) {
          prevCheckedInIds = new Set(data.guests.filter(g => g.checkedIn).map(g => g.id));
          hasLoadedCloudOnce = true;
        }
        applyIncomingSync(data);
        if (!targetRoomId && !isCloudEnabled) {
          setStatus(true, '本機即時同步中');
        }
      }
    };
  }

  window.addEventListener('storage', (evt) => {
    if (evt.key === STORAGE_KEY) {
      guests = loadLocalGuests();
      render();
    }
  });

  // 雲端 Firestore 即時連線
  function connectToCloud(roomId) {
    if (!isCloudEnabled) return;
    const effectiveRoom = Cloud.sanitizeRoomId(roomId || Cloud.getDefaultRoomId());
    targetRoomId = effectiveRoom;
    connectBanner.style.display = 'none';
    setStatus(false, '連線雲端資料庫中...');

    if (typeof cloudUnsubscribe === 'function') {
      cloudUnsubscribe();
      cloudUnsubscribe = null;
    }
    hasLoadedCloudOnce = false;
    prevCheckedInIds = new Set();

    try {
      cloudUnsubscribe = Cloud.subscribeGuests(effectiveRoom, {
        onData: (cloudGuests, meta) => {
          const nextCheckedInIds = new Set(cloudGuests.filter(g => g.checkedIn).map(g => g.id));
          if (hasLoadedCloudOnce) {
            const newlyArrived = cloudGuests.filter(g => g.checkedIn && !prevCheckedInIds.has(g.id));
            if (newlyArrived.length > 0) {
              newlyArrived.forEach(g => recentArrivals.set(g.id, Date.now() + 15000));
              playGentleChime();
              const names = newlyArrived.map(g => g.name).join('、');
              showToast(`新貴賓報到：${names}`, 'info');
              setTimeout(() => render(), 15200);
            }
          }
          hasLoadedCloudOnce = true;
          prevCheckedInIds = nextCheckedInIds;
          guests = cloudGuests;
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(guests)); } catch {}
          setStatus(true, meta && meta.fromCache
            ? `☁️ 雲端快取模式（場次：${effectiveRoom}）`
            : `☁️ 雲端即時同步中（場次：${effectiveRoom}）`);
          render();
        },
        onError: (err) => {
          setStatus(false, '雲端同步異常，請檢查網路或權限');
          showToast((err && err.code === 'permission-denied')
            ? '雲端資料庫權限不足，請檢查 Firestore 安全規則'
            : '雲端同步發生錯誤', 'error');
        }
      });
    } catch {
      setStatus(false, '無法連線雲端資料庫');
    }
  }

  // 跨裝置 PeerJS 連線至報到台
  function connectToHost(roomId) {
    if (isCloudEnabled) {
      connectToCloud(roomId);
      return;
    }
    if (!roomId) {
      connectBanner.style.display = 'flex';
      setStatus(true, '本機分頁同步模式');
      if (bc) bc.postMessage({ type: 'request-sync' });
      return;
    }

    connectBanner.style.display = 'none';
    setStatus(false, '正在連線報到台...');

    if (typeof Peer === 'undefined') {
      setStatus(false, '連線元件載入失敗');
      return;
    }

    clearTimeout(reconnectTimer);
    clearInterval(heartbeatTimer);

    if (peer) {
      try { peer.destroy(); } catch {}
    }

    peer = new Peer(undefined, { debug: 0 });

    peer.on('open', () => {
      const conn = peer.connect(roomId, { reliable: true });
      hostConn = conn;

      conn.on('open', () => {
        setStatus(true, '已連線報到台・即時同步中');
        conn.send({ type: 'request-sync' });
        clearInterval(heartbeatTimer);
        heartbeatTimer = setInterval(() => {
          if (conn.open) {
            try { conn.send({ type: 'ping' }); } catch {}
          }
        }, 20000);
      });

      conn.on('data', (data) => {
        if (data && data.type === 'pong') return;
        applyIncomingSync(data);
      });

      conn.on('close', () => {
        setStatus(false, '與報到台斷線，重新連線中...');
        scheduleReconnect();
      });

      conn.on('error', () => {
        setStatus(false, '連線中斷，重新連線中...');
        scheduleReconnect();
      });
    });

    peer.on('error', () => {
      setStatus(false, '找不到報到台或網路不穩，重試中...');
      scheduleReconnect();
    });
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    clearInterval(heartbeatTimer);
    if (!targetRoomId) return;
    reconnectTimer = setTimeout(() => {
      connectToHost(targetRoomId);
    }, 3500);
  }

  // 送出「介紹完畢 / 復原」動作
  async function sendIntroduceUpdate(id, introduced) {
    const guest = guests.find(g => g.id === id);
    const now = introduced ? new Date().toISOString() : null;

    if (isCloudEnabled) {
      // 先樂觀更新畫面並即時通知同裝置分頁，避免等待雲端寫入往返
      const prevIntroduced = guest ? guest.introduced : false;
      const prevIntroducedAt = guest ? guest.introducedAt : null;
      if (guest) {
        guest.introduced = Boolean(introduced);
        guest.introducedAt = now;
        render();
        showToast(
          introduced ? `✓ 已標記介紹完畢：${guest.name}` : `已將 ${guest.name} 移回待介紹清單`,
          introduced ? 'success' : 'info'
        );
      }
      if (bc) {
        try { bc.postMessage({ type: 'set-introduced', id, introduced }); } catch {}
      }
      try {
        await Cloud.updateGuest(targetRoomId || Cloud.getDefaultRoomId(), id, {
          introduced: Boolean(introduced),
          introducedAt: now
        });
      } catch (err) {
        if (guest) {
          guest.introduced = prevIntroduced;
          guest.introducedAt = prevIntroducedAt;
          render();
        }
        showToast((err && err.code === 'permission-denied')
          ? '雲端寫入權限不足，無法更新介紹狀態'
          : '更新雲端狀態失敗，請檢查網路', 'error');
      }
      return;
    }

    // 1. 透過 PeerJS 通知報到台
    if (hostConn && hostConn.open) {
      hostConn.send({ type: 'set-introduced', id, introduced });
    }
    // 2. 透過 BroadcastChannel 通知同裝置報到台
    if (bc) {
      bc.postMessage({ type: 'set-introduced', id, introduced });
    }
    // 3. 樂觀更新本畫面
    if (guest) {
      guest.introduced = introduced;
      guest.introducedAt = now;
      // 若為同裝置單機模式，也直接同步寫回 localStorage
      if (!targetRoomId || !hostConn || !hostConn.open) {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(guests));
        } catch {}
      }
      render();
      showToast(
        introduced ? `✓ 已標記介紹完畢：${guest.name}` : `已將 ${guest.name} 移回待介紹清單`,
        introduced ? 'success' : 'info'
      );
    }
  }

  function render() {
    const now = Date.now();
    for (const [id, exp] of recentArrivals.entries()) {
      if (exp <= now) recentArrivals.delete(id);
    }

    const checkedInGuests = guests.filter(g => g.checkedIn);
    const waitingList = checkedInGuests.filter(g => !g.introduced);
    const doneList = checkedInGuests.filter(g => g.introduced);

    waitingCount.textContent = waitingList.length;
    doneCount.textContent = doneList.length;

    cardWaiting.classList.toggle('active-waiting', activeTab === 'waiting');
    cardDone.classList.toggle('active-done', activeTab === 'done');

    const targetList = activeTab === 'waiting' ? [...waitingList] : [...doneList];

    targetList.sort((a, b) => {
      const timeA = new Date(activeTab === 'waiting' ? (a.checkedInAt || a.createdAt) : (a.introducedAt || a.checkedInAt)).getTime();
      const timeB = new Date(activeTab === 'waiting' ? (b.checkedInAt || b.createdAt) : (b.introducedAt || b.checkedInAt)).getTime();
      return sortOrder === 'asc' ? timeA - timeB : timeB - timeA;
    });

    listTitle.textContent = activeTab === 'waiting'
      ? `⏳ 待介紹貴賓（${waitingList.length} 位）`
      : `✅ 已介紹完畢（${doneList.length} 位）`;

    if (targetList.length === 0) {
      guestCardList.innerHTML = '';
      emptyState.style.display = 'block';
      if (activeTab === 'waiting') {
        emptyIcon.textContent = doneList.length > 0 ? '🎉' : '👋';
        emptyTitle.textContent = doneList.length > 0 ? '所有已報到貴賓皆已介紹完畢！' : '目前尚無已報到的貴賓';
        emptyDesc.textContent = '報到台勾選來賓報到後，名單會立即自動顯示在這裡。';
      } else {
        emptyIcon.textContent = '📝';
        emptyTitle.textContent = '尚未有已介紹完畢的紀錄';
        emptyDesc.textContent = '在「待介紹貴賓」點選「介紹完畢」後，貴賓會移至這裡。';
      }
      return;
    }

    emptyState.style.display = 'none';
    guestCardList.innerHTML = targetList.map(g => {
      const isNew = activeTab === 'waiting' && recentArrivals.has(g.id);
      const orgHtml = g.organization ? `<span class="p-guest-org">${escapeHtml(g.organization)}</span>` : '';
      const titleHtml = g.title ? `<span class="p-guest-title">${escapeHtml(g.title)}</span>` : '';
      const newBadge = isNew ? '<span class="new-badge">NEW 剛報到</span>' : '';

      if (activeTab === 'waiting') {
        const elapsed = getElapsedInfo(g.checkedInAt);
        return `
          <article class="p-guest-card waiting ${isNew ? 'new-arrival' : ''}" data-id="${escapeHtml(g.id)}">
            <div class="p-guest-info">
              <div class="p-guest-meta-row">
                ${orgHtml}
                ${titleHtml}
                ${newBadge}
              </div>
              <div class="p-guest-name">${escapeHtml(g.name)}</div>
              <div class="p-guest-time">
                <span class="elapsed-badge ${elapsed.isRecent ? 'is-recent' : 'is-ready'}" data-elapsed-at="${escapeHtml(g.checkedInAt || '')}">${escapeHtml(elapsed.text)}</span>
                <span>報到時間：${formatTime(g.checkedInAt)}</span>
              </div>
            </div>
            <button class="btn-introduce" data-action="introduce" data-id="${escapeHtml(g.id)}" type="button">
              ✓ 介紹完畢
            </button>
          </article>
        `;
      }

      return `
        <article class="p-guest-card done" data-id="${escapeHtml(g.id)}">
          <div class="p-guest-info">
            <div class="p-guest-meta-row">
              ${orgHtml}
              ${titleHtml}
              <span class="badge badge-done">✓ 已介紹</span>
            </div>
            <div class="p-guest-name">${escapeHtml(g.name)}</div>
            <div class="p-guest-time">
              報到時間：${formatTime(g.checkedInAt)} ・ 介紹完成：${formatTime(g.introducedAt)}
            </div>
          </div>
          <button class="btn-undo" data-action="undo" data-id="${escapeHtml(g.id)}" type="button">
            ↩ 復原為待介紹
          </button>
        </article>
      `;
    }).join('');
  }

  // 事件綁定
  manualConnectForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = manualRoomInput.value.trim();
    if (!code) return;
    targetRoomId = code;
    const url = new URL(window.location.href);
    url.searchParams.set('room', code);
    window.history.replaceState({}, '', url.toString());
    connectToHost(targetRoomId);
  });

  cardWaiting.addEventListener('click', () => {
    activeTab = 'waiting';
    render();
  });

  cardDone.addEventListener('click', () => {
    activeTab = 'done';
    render();
  });

  btnSortToggle.addEventListener('click', () => {
    sortOrder = sortOrder === 'asc' ? 'desc' : 'asc';
    btnSortToggle.textContent = sortOrder === 'asc'
      ? '排序：依報到順序（先到在前）'
      : '排序：最新報到在前';
    render();
  });

  btnSoundToggle.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    btnSoundToggle.textContent = soundEnabled ? '🔔 提示音：開' : '🔇 提示音：關';
    if (soundEnabled) playGentleChime();
  });

  const savedFont = localStorage.getItem('principalFontSize') || 'font-large';
  applyFont(savedFont);

  function applyFont(fontClass) {
    document.body.classList.remove('font-normal', 'font-large', 'font-xlarge');
    document.body.classList.add(fontClass);
    document.querySelectorAll('.font-switcher button').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.font === fontClass);
    });
    localStorage.setItem('principalFontSize', fontClass);
  }

  document.querySelector('.font-switcher').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-font]');
    if (!btn) return;
    applyFont(btn.dataset.font);
  });

  guestCardList.addEventListener('click', (e) => {
    const introBtn = e.target.closest('[data-action="introduce"]');
    if (introBtn) {
      sendIntroduceUpdate(introBtn.dataset.id, true);
      return;
    }

    const undoBtn = e.target.closest('[data-action="undo"]');
    if (undoBtn) {
      sendIntroduceUpdate(undoBtn.dataset.id, false);
    }
  });

  // 啟動
  render();
  connectToHost(targetRoomId);
  setInterval(updateElapsedTimers, 5000);
})();
