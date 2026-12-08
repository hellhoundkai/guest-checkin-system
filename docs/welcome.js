(() => {
  const STORAGE_KEY = 'guest_checkin_guests_v1';
  const BANNER_KEY = 'guest_welcome_banner_v1';
  const CHANNEL_NAME = 'guest-checkin-sync-channel';

  const params = new URLSearchParams(window.location.search);
  let targetRoomId = (params.get('room') || '').trim();

  let allGuests = loadLocalGuests();
  let checkedInList = [];
  let currentGuestId = null;
  let autoFollowLatest = true;

  let peer = null;
  let hostConn = null;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

  // DOM 元素
  const syncPill = document.getElementById('syncPill');
  const syncText = document.getElementById('syncText');
  const connectBar = document.getElementById('connectBar');
  const manualRoomInput = document.getElementById('manualRoomInput');
  const welcomeKicker = document.getElementById('welcomeKicker');
  const showcaseArea = document.getElementById('showcaseArea');
  const btnPrev = document.getElementById('btnPrev');
  const btnNext = document.getElementById('btnNext');
  const counterPill = document.getElementById('counterPill');
  const btnJumpLatest = document.getElementById('btnJumpLatest');
  const btnAutoFollow = document.getElementById('btnAutoFollow');
  const btnEditBanner = document.getElementById('btnEditBanner');
  const btnHideControls = document.getElementById('btnHideControls');
  const btnFullscreen = document.getElementById('btnFullscreen');

  // 載入自訂歡迎詞
  const savedBanner = localStorage.getItem(BANNER_KEY);
  if (savedBanner) welcomeKicker.textContent = savedBanner;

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

  function setStatus(online, text) {
    syncPill.classList.toggle('offline', !online);
    syncText.textContent = text;
  }

  function rebuildCheckedInList(preferGuestId = null) {
    checkedInList = allGuests
      .filter(g => g.checkedIn)
      .sort((a, b) => {
        const ta = new Date(a.checkedInAt || a.createdAt || 0).getTime();
        const tb = new Date(b.checkedInAt || b.createdAt || 0).getTime();
        return ta - tb;
      });

    if (checkedInList.length === 0) {
      currentGuestId = null;
      render();
      return;
    }

    if (preferGuestId && checkedInList.some(g => g.id === preferGuestId)) {
      currentGuestId = preferGuestId;
    } else if (!currentGuestId || !checkedInList.some(g => g.id === currentGuestId)) {
      // 預設停在最新報到的那位
      currentGuestId = checkedInList[checkedInList.length - 1].id;
    }

    render();
  }

  function getCurrentIndex() {
    if (!currentGuestId || checkedInList.length === 0) return -1;
    return checkedInList.findIndex(g => g.id === currentGuestId);
  }

  function render() {
    const total = checkedInList.length;
    const idx = getCurrentIndex();

    if (total === 0 || idx === -1) {
      showcaseArea.innerHTML = `
        <div class="waiting-empty">
          <div class="waiting-empty-title">歡迎蒞臨指導</div>
          <div class="waiting-empty-sub">來賓於報到台完成報到後，將自動顯示貴賓姓名與單位供合影留念</div>
        </div>
      `;
      counterPill.textContent = '尚無已報到來賓';
      btnPrev.disabled = true;
      btnNext.disabled = true;
      btnJumpLatest.style.display = 'none';
      return;
    }

    const guest = checkedInList[idx];
    const orgHtml = guest.organization
      ? `<div class="guest-org">${escapeHtml(guest.organization)}</div>`
      : '';
    const titleHtml = guest.title
      ? `<div class="guest-title-badge">${escapeHtml(guest.title)}</div>`
      : '';

    showcaseArea.innerHTML = `
      <div class="guest-showcase" key="${escapeHtml(guest.id)}">
        ${orgHtml}
        ${titleHtml}
        <div class="guest-name">${escapeHtml(guest.name)}</div>
        <div class="guest-honorific">蒞 臨 指 導</div>
      </div>
    `;

    counterPill.textContent = `第 ${idx + 1} 位 ／ 共 ${total} 位已報到`;
    btnPrev.disabled = idx <= 0;
    btnNext.disabled = idx >= total - 1;
    btnJumpLatest.style.display = idx < total - 1 ? 'inline-flex' : 'none';
  }

  function applyIncomingSync(data) {
    if (!data || data.type !== 'sync' || !Array.isArray(data.guests)) return;
    allGuests = data.guests;

    let preferId = null;
    if (autoFollowLatest && data.reason === 'checkin' && data.meta?.guestId) {
      preferId = data.meta.guestId;
    }
    rebuildCheckedInList(preferId);
  }

  // 同裝置分頁同步
  if (bc) {
    bc.onmessage = (evt) => {
      if (evt.data && evt.data.type === 'sync') {
        applyIncomingSync(evt.data);
        if (!targetRoomId) {
          setStatus(true, '本機即時同步中');
        }
      }
    };
  }

  window.addEventListener('storage', (evt) => {
    if (evt.key === STORAGE_KEY) {
      allGuests = loadLocalGuests();
      rebuildCheckedInList(autoFollowLatest ? (allGuests.filter(g => g.checkedIn).slice(-1)[0]?.id || null) : null);
    }
  });

  // 跨裝置 PeerJS 連線
  function connectToHost(roomId) {
    if (!roomId) {
      connectBar.style.display = 'flex';
      setStatus(true, '本機分頁同步模式');
      if (bc) bc.postMessage({ type: 'request-sync' });
      return;
    }

    connectBar.style.display = 'none';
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

  // 上一位 / 下一位 / 跳至最新
  function goPrev() {
    const idx = getCurrentIndex();
    if (idx > 0) {
      currentGuestId = checkedInList[idx - 1].id;
      render();
    }
  }

  function goNext() {
    const idx = getCurrentIndex();
    if (idx >= 0 && idx < checkedInList.length - 1) {
      currentGuestId = checkedInList[idx + 1].id;
      render();
    }
  }

  function jumpLatest() {
    if (checkedInList.length > 0) {
      currentGuestId = checkedInList[checkedInList.length - 1].id;
      render();
    }
  }

  btnPrev.addEventListener('click', goPrev);
  btnNext.addEventListener('click', goNext);
  btnJumpLatest.addEventListener('click', jumpLatest);

  // 鍵盤左右鍵切換，方便簡報筆／無線鍵盤操作
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      goPrev();
    } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
      e.preventDefault();
      goNext();
    }
  });

  // 自動跟隨最新報到開關
  btnAutoFollow.addEventListener('click', () => {
    autoFollowLatest = !autoFollowLatest;
    btnAutoFollow.classList.toggle('active', autoFollowLatest);
    btnAutoFollow.textContent = autoFollowLatest ? '⚡ 自動顯示最新：開' : '⚡ 自動顯示最新：關';
  });

  // 自訂歡迎詞
  function editBannerText() {
    const next = prompt('請輸入大螢幕上方的歡迎詞（例如：誠摯歡迎、○○國小校慶歡迎貴賓）：', welcomeKicker.textContent);
    if (next !== null && next.trim()) {
      welcomeKicker.textContent = next.trim();
      localStorage.setItem(BANNER_KEY, next.trim());
    }
  }
  btnEditBanner.addEventListener('click', editBannerText);
  welcomeKicker.addEventListener('click', editBannerText);

  // 拍照淡化底部按鈕
  btnHideControls.addEventListener('click', () => {
    const hidden = document.body.classList.toggle('controls-hidden');
    btnHideControls.classList.toggle('active', hidden);
    btnHideControls.textContent = hidden ? '📸 按鈕已淡化' : '📸 拍照淡化按鈕';
  });

  // 全螢幕
  btnFullscreen.addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        btnFullscreen.textContent = '⛶ 退出全螢幕';
      } else {
        await document.exitFullscreen();
        btnFullscreen.textContent = '⛶ 全螢幕';
      }
    } catch {}
  });

  document.addEventListener('fullscreenchange', () => {
    btnFullscreen.textContent = document.fullscreenElement ? '⛶ 退出全螢幕' : '⛶ 全螢幕';
  });

  // 手動輸入連線代碼
  connectBar.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = manualRoomInput.value.trim();
    if (!code) return;
    targetRoomId = code;
    const url = new URL(window.location.href);
    url.searchParams.set('room', code);
    window.history.replaceState({}, '', url.toString());
    connectToHost(targetRoomId);
  });

  // 啟動
  rebuildCheckedInList();
  connectToHost(targetRoomId);
})();
