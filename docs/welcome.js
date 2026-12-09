(() => {
  const STORAGE_KEY = 'guest_checkin_guests_v1';
  const BANNER_KEY = 'guest_welcome_banner_v1';
  const THEME_KEY = 'guest_welcome_theme_v1';
  const CHANNEL_NAME = 'guest-checkin-sync-channel';

  const THEMES = [
    { id: 'theme-royal', label: '🎨 主題：皇家藍金' },
    { id: 'theme-crimson', label: '🎨 主題：典禮紅金' },
    { id: 'theme-ivory', label: '🎨 主題：象牙白金' }
  ];

  const params = new URLSearchParams(window.location.search);
  let targetRoomId = (params.get('room') || '').trim();

  const Cloud = window.CloudStore || null;
  const isCloudEnabled = Boolean(Cloud && Cloud.isConfigured() && Cloud.init());
  let cloudUnsubscribe = null;

  let allGuests = loadLocalGuests();
  let checkedInList = [];
  let currentGuestId = null;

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
  const emblemWrap = document.getElementById('emblemWrap');
  const welcomeKicker = document.getElementById('welcomeKicker');
  const showcaseArea = document.getElementById('showcaseArea');
  const btnPrev = document.getElementById('btnPrev');
  const btnNext = document.getElementById('btnNext');
  const waitingBadge = document.getElementById('waitingBadge');
  const counterPill = document.getElementById('counterPill');
  const btnJumpLatest = document.getElementById('btnJumpLatest');
  const btnThemeSwitch = document.getElementById('btnThemeSwitch');
  const btnEditBanner = document.getElementById('btnEditBanner');
  const bannerModal = document.getElementById('bannerModal');
  const bannerForm = document.getElementById('bannerForm');
  const bannerTextarea = document.getElementById('bannerTextarea');
  const btnBannerClose = document.getElementById('btnBannerClose');
  const btnBannerCancel = document.getElementById('btnBannerCancel');
  const btnBannerReset = document.getElementById('btnBannerReset');
  const btnHideControls = document.getElementById('btnHideControls');
  const btnFullscreen = document.getElementById('btnFullscreen');

  // 載入自訂歡迎詞與主題
  const savedBanner = localStorage.getItem(BANNER_KEY);
  if (savedBanner) welcomeKicker.textContent = savedBanner;

  let themeIndex = Math.max(0, THEMES.findIndex(t => t.id === localStorage.getItem(THEME_KEY)));
  function applyTheme(idx) {
    themeIndex = idx % THEMES.length;
    document.body.classList.remove('theme-royal', 'theme-crimson', 'theme-ivory');
    const theme = THEMES[themeIndex];
    if (theme.id !== 'theme-royal') document.body.classList.add(theme.id);
    btnThemeSwitch.textContent = theme.label;
    localStorage.setItem(THEME_KEY, theme.id);
  }
  applyTheme(themeIndex);

  btnThemeSwitch.addEventListener('click', () => applyTheme(themeIndex + 1));

  // 金色星塵微粒動畫（柔美儀式感）
  function initParticles() {
    const canvas = document.getElementById('goldParticles');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let width = 0;
    let height = 0;
    const particles = [];
    const COUNT = 46;

    function resize() {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    }
    resize();
    window.addEventListener('resize', resize);

    for (let i = 0; i < COUNT; i++) {
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: Math.random() * 2.6 + 0.9,
        vy: -(Math.random() * 0.28 + 0.08),
        vx: (Math.random() - 0.5) * 0.18,
        alpha: Math.random() * 0.55 + 0.15,
        phase: Math.random() * Math.PI * 2
      });
    }

    function draw() {
      ctx.clearRect(0, 0, width, height);
      const rgb = getComputedStyle(document.body).getPropertyValue('--particle-color').trim() || '245, 208, 120';
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.phase += 0.015;
        if (p.y < -10) { p.y = height + 10; p.x = Math.random() * width; }
        if (p.x < -10) p.x = width + 10;
        if (p.x > width + 10) p.x = -10;
        const a = p.alpha * (0.65 + 0.35 * Math.sin(p.phase));
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3.2);
        grad.addColorStop(0, `rgba(${rgb}, ${a})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  }
  initParticles();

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

  // 更新已報到清單：若有正在顯示的來賓，絕對維持原位不跳走！
  function rebuildCheckedInList() {
    const prevId = currentGuestId;

    checkedInList = allGuests
      .filter(g => g.checkedIn)
      .sort((a, b) => {
        const ta = new Date(a.checkedInAt || a.createdAt || 0).getTime();
        const tb = new Date(b.checkedInAt || b.createdAt || 0).getTime();
        return ta - tb;
      });

    if (checkedInList.length === 0) {
      currentGuestId = null;
      render(true);
      return;
    }

    // 只有在目前沒有顯示任何人（例如第一位剛報到，或原本顯示的人被取消報到/刪除）時，才自動選取第一位／最後一位
    if (!currentGuestId || !checkedInList.some(g => g.id === currentGuestId)) {
      currentGuestId = checkedInList[0].id;
      render(true);
      return;
    }

    // 若仍是同一個人，只更新底部計數與下一位提示，不重新觸發動畫以免干擾拍照！
    render(prevId !== currentGuestId);
  }

  function getCurrentIndex() {
    if (!currentGuestId || checkedInList.length === 0) return -1;
    return checkedInList.findIndex(g => g.id === currentGuestId);
  }

  let lastRenderedGuestSig = '';

  function render(forceShowcase = false) {
    const total = checkedInList.length;
    const idx = getCurrentIndex();

    if (total === 0 || idx === -1) {
      if (lastRenderedGuestSig !== '__EMPTY__') {
        lastRenderedGuestSig = '__EMPTY__';
        showcaseArea.innerHTML = `
          <div class="waiting-empty">
            <div class="waiting-empty-title">歡迎蒞臨指導</div>
            <div class="waiting-empty-sub">貴賓完成報到後，將顯示於此舞台供合影留念</div>
          </div>
        `;
      }
      counterPill.textContent = '0 / 0';
      btnPrev.disabled = true;
      btnNext.disabled = true;
      btnNext.classList.remove('has-waiting');
      waitingBadge.style.display = 'none';
      btnJumpLatest.style.display = 'none';
      return;
    }

    const guest = checkedInList[idx];
    const sig = `${guest.id}|${guest.name}|${guest.organization}|${guest.title}`;
    if (forceShowcase || sig !== lastRenderedGuestSig) {
      lastRenderedGuestSig = sig;
      const orgHtml = guest.organization
        ? `<div class="guest-org">${escapeHtml(guest.organization)}</div>`
        : '';
      const titleHtml = guest.title
        ? `<div class="guest-title-badge">${escapeHtml(guest.title)}</div>`
        : '';

      showcaseArea.innerHTML = `
        <div class="guest-showcase">
          ${orgHtml}
          ${titleHtml}
          <div class="guest-name">${escapeHtml(guest.name)}</div>
          <div class="honor-divider">蒞 臨 指 導</div>
        </div>
      `;
    }

    const remainingAfter = total - 1 - idx;
    counterPill.textContent = `${idx + 1} / ${total}`;
    btnPrev.disabled = idx <= 0;
    btnNext.disabled = remainingAfter <= 0;

    if (remainingAfter > 0) {
      btnNext.classList.add('has-waiting');
      waitingBadge.style.display = 'inline-block';
      waitingBadge.textContent = `+${remainingAfter}`;
      btnJumpLatest.style.display = remainingAfter > 1 ? 'inline-flex' : 'none';
    } else {
      btnNext.classList.remove('has-waiting');
      waitingBadge.style.display = 'none';
      btnJumpLatest.style.display = 'none';
    }
  }

  function applyIncomingSync(data) {
    if (!data || data.type !== 'sync' || !Array.isArray(data.guests)) return;
    allGuests = data.guests;
    rebuildCheckedInList();
  }

  // 同裝置分頁同步（即使在雲端模式下也做毫秒級加速）
  if (bc) {
    bc.onmessage = (evt) => {
      const data = evt.data;
      if (data && data.type === 'sync' && Array.isArray(data.guests)) {
        if (isCloudEnabled && data.roomId && targetRoomId && data.roomId !== targetRoomId) {
          return;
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
      allGuests = loadLocalGuests();
      rebuildCheckedInList();
    }
  });

  // 雲端 Firestore 即時同步
  function connectToCloud(roomId) {
    if (!isCloudEnabled) return;
    const effectiveRoom = Cloud.sanitizeRoomId(roomId || Cloud.getDefaultRoomId());
    targetRoomId = effectiveRoom;
    connectBar.style.display = 'none';
    setStatus(false, '連線雲端資料庫中...');

    if (typeof cloudUnsubscribe === 'function') {
      cloudUnsubscribe();
      cloudUnsubscribe = null;
    }

    try {
      cloudUnsubscribe = Cloud.subscribeGuests(effectiveRoom, {
        onData: (cloudGuests, meta) => {
          allGuests = cloudGuests;
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(allGuests)); } catch {}
          setStatus(true, meta && meta.fromCache
            ? `☁️ 雲端快取模式（場次：${effectiveRoom}）`
            : `☁️ 雲端即時同步中（場次：${effectiveRoom}）`);
          rebuildCheckedInList();
        },
        onError: () => {
          setStatus(false, '雲端同步異常，請檢查網路或權限');
        }
      });
    } catch {
      setStatus(false, '無法連線雲端資料庫');
    }
  }

  // 跨裝置 PeerJS 連線
  function connectToHost(roomId) {
    if (isCloudEnabled) {
      connectToCloud(roomId);
      return;
    }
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
      render(true);
    }
  }

  function goNext() {
    const idx = getCurrentIndex();
    if (idx >= 0 && idx < checkedInList.length - 1) {
      currentGuestId = checkedInList[idx + 1].id;
      render(true);
    }
  }

  function jumpLatest() {
    if (checkedInList.length > 0) {
      currentGuestId = checkedInList[checkedInList.length - 1].id;
      render(true);
    }
  }

  btnPrev.addEventListener('click', goPrev);
  btnNext.addEventListener('click', goNext);
  btnJumpLatest.addEventListener('click', jumpLatest);

  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      goPrev();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
      e.preventDefault();
      goNext();
    }
  });

  // 自訂歡迎詞（支援手動換行）
  function openBannerModal() {
    bannerTextarea.value = welcomeKicker.textContent;
    bannerModal.classList.add('open');
    setTimeout(() => bannerTextarea.focus(), 30);
  }

  function closeBannerModal() {
    bannerModal.classList.remove('open');
  }

  btnEditBanner.addEventListener('click', openBannerModal);
  emblemWrap.addEventListener('click', openBannerModal);
  btnBannerClose.addEventListener('click', closeBannerModal);
  btnBannerCancel.addEventListener('click', closeBannerModal);

  bannerModal.addEventListener('click', (e) => {
    if (e.target === bannerModal) closeBannerModal();
  });

  btnBannerReset.addEventListener('click', () => {
    bannerTextarea.value = '誠摯歡迎';
    bannerTextarea.focus();
  });

  bannerForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = bannerTextarea.value.replace(/\r\n/g, '\n').trim();
    if (!text) return;
    welcomeKicker.textContent = text;
    localStorage.setItem(BANNER_KEY, text);
    closeBannerModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && bannerModal.classList.contains('open')) {
      closeBannerModal();
    }
  });

  // 拍照淡化底部按鈕
  btnHideControls.addEventListener('click', () => {
    const hidden = document.body.classList.toggle('controls-hidden');
    btnHideControls.classList.toggle('active', hidden);
    btnHideControls.textContent = hidden ? '📸 按鈕已淡化' : '📸 淡化右側按鈕';
  });

  // 全螢幕
  btnFullscreen.addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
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
