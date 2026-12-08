(() => {
  let guests = [];
  let activeTab = 'waiting'; // 'waiting' | 'done'
  let sortOrder = 'asc'; // 'asc' (先到在前) | 'desc' (最新在前)
  let soundEnabled = false;
  const recentArrivals = new Map(); // guestId -> expireTimestamp

  // DOM 元素
  const syncPill = document.getElementById('syncPill');
  const syncText = document.getElementById('syncText');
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

  // 輕柔 Web Audio 提示音（不需外部音檔）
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
    } catch {
      // 瀏覽器未解鎖音效時靜默忽略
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

    // 排序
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

  // SSE 即時連線
  function connectSSE() {
    const es = new EventSource('/api/events');

    es.onopen = () => {
      syncPill.classList.remove('offline');
      syncText.textContent = '即時同步中';
    };

    es.addEventListener('sync', (evt) => {
      try {
        const data = JSON.parse(evt.data);
        guests = Array.isArray(data.guests) ? data.guests : [];

        if (data.reason === 'checkin' && data.meta?.guestId) {
          recentArrivals.set(data.meta.guestId, Date.now() + 15000);
          playGentleChime();
          if (data.meta.guestName) {
            showToast(`新貴賓報到：${data.meta.guestName}`, 'info');
          }
          setTimeout(() => render(), 15200);
        }

        render();
      } catch (err) {
        console.error('解析同步資料失敗:', err);
      }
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
      guests = data.guests || [];
      render();
    } catch {
      showToast('無法連線至伺服器', 'error');
    }
  }

  // 切換待介紹 / 已介紹
  cardWaiting.addEventListener('click', () => {
    activeTab = 'waiting';
    render();
  });

  cardDone.addEventListener('click', () => {
    activeTab = 'done';
    render();
  });

  // 排序切換
  btnSortToggle.addEventListener('click', () => {
    sortOrder = sortOrder === 'asc' ? 'desc' : 'asc';
    btnSortToggle.textContent = sortOrder === 'asc'
      ? '排序：依報到順序（先到在前）'
      : '排序：最新報到在前';
    render();
  });

  // 提示音開關
  btnSoundToggle.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    btnSoundToggle.textContent = soundEnabled ? '🔔 提示音：開' : '🔇 提示音：關';
    if (soundEnabled) playGentleChime();
  });

  // 字體大小切換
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

  // 點選「介紹完畢」或「復原」
  guestCardList.addEventListener('click', async (e) => {
    const introBtn = e.target.closest('[data-action="introduce"]');
    if (introBtn) {
      const id = introBtn.dataset.id;
      introBtn.disabled = true;
      try {
        const res = await fetch(`/api/guests/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ introduced: true })
        });
        if (!res.ok) throw new Error('更新失敗');
        const { guest } = await res.json();
        showToast(`✓ 已標記介紹完畢：${guest.name}`, 'success');
      } catch (err) {
        introBtn.disabled = false;
        showToast(err.message, 'error');
      }
      return;
    }

    const undoBtn = e.target.closest('[data-action="undo"]');
    if (undoBtn) {
      const id = undoBtn.dataset.id;
      undoBtn.disabled = true;
      try {
        const res = await fetch(`/api/guests/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ introduced: false })
        });
        if (!res.ok) throw new Error('復原失敗');
        const { guest } = await res.json();
        showToast(`已將 ${guest.name} 移回待介紹清單`, 'info');
      } catch (err) {
        undoBtn.disabled = false;
        showToast(err.message, 'error');
      }
    }
  });

  // 啟動
  fetchGuests();
  connectSSE();
  setInterval(updateElapsedTimers, 5000);
})();
