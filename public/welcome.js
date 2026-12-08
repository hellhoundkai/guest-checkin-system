(() => {
  const BANNER_KEY = 'guest_welcome_banner_v1';

  let allGuests = [];
  let checkedInList = [];
  let currentGuestId = null;
  let autoFollowLatest = true;

  const syncPill = document.getElementById('syncPill');
  const syncText = document.getElementById('syncText');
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

  const savedBanner = localStorage.getItem(BANNER_KEY);
  if (savedBanner) welcomeKicker.textContent = savedBanner;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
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
    const orgHtml = guest.organization ? `<div class="guest-org">${escapeHtml(guest.organization)}</div>` : '';
    const titleHtml = guest.title ? `<div class="guest-title-badge">${escapeHtml(guest.title)}</div>` : '';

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

  function connectSSE() {
    const es = new EventSource('/api/events');
    es.onopen = () => {
      syncPill.classList.remove('offline');
      syncText.textContent = '即時同步中';
    };
    es.addEventListener('sync', (evt) => {
      try {
        const data = JSON.parse(evt.data);
        allGuests = Array.isArray(data.guests) ? data.guests : [];
        let preferId = null;
        if (autoFollowLatest && data.reason === 'checkin' && data.meta?.guestId) {
          preferId = data.meta.guestId;
        }
        rebuildCheckedInList(preferId);
      } catch {}
    });
    es.onerror = () => {
      syncPill.classList.add('offline');
      syncText.textContent = '重新連線中...';
    };
  }

  async function fetchGuests() {
    try {
      const res = await fetch('/api/guests');
      const data = await res.json();
      allGuests = data.guests || [];
      rebuildCheckedInList();
    } catch {}
  }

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

  btnPrev.addEventListener('click', goPrev);
  btnNext.addEventListener('click', goNext);
  btnJumpLatest.addEventListener('click', () => {
    if (checkedInList.length > 0) {
      currentGuestId = checkedInList[checkedInList.length - 1].id;
      render();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') goPrev();
    else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
      e.preventDefault();
      goNext();
    }
  });

  btnAutoFollow.addEventListener('click', () => {
    autoFollowLatest = !autoFollowLatest;
    btnAutoFollow.classList.toggle('active', autoFollowLatest);
    btnAutoFollow.textContent = autoFollowLatest ? '⚡ 自動顯示最新：開' : '⚡ 自動顯示最新：關';
  });

  function editBannerText() {
    const next = prompt('請輸入大螢幕上方的歡迎詞：', welcomeKicker.textContent);
    if (next !== null && next.trim()) {
      welcomeKicker.textContent = next.trim();
      localStorage.setItem(BANNER_KEY, next.trim());
    }
  }
  btnEditBanner.addEventListener('click', editBannerText);
  welcomeKicker.addEventListener('click', editBannerText);

  btnHideControls.addEventListener('click', () => {
    const hidden = document.body.classList.toggle('controls-hidden');
    btnHideControls.classList.toggle('active', hidden);
    btnHideControls.textContent = hidden ? '📸 按鈕已淡化' : '📸 拍照淡化按鈕';
  });

  btnFullscreen.addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {}
  });

  document.addEventListener('fullscreenchange', () => {
    btnFullscreen.textContent = document.fullscreenElement ? '⛶ 退出全螢幕' : '⛶ 全螢幕';
  });

  fetchGuests();
  connectSSE();
})();
