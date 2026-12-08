(() => {
  let guests = [];
  let currentFilter = 'all';
  let selectedRole = '';
  let selectedSurname = '';
  let searchQuery = '';
  let selectedFile = null;

  // DOM 元素
  const syncPill = document.getElementById('syncPill');
  const syncText = document.getElementById('syncText');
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

  // 彈窗與表單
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
  const uploadSubmitBtn = document.getElementById('uploadSubmitBtn');

  const qrModal = document.getElementById('qrModal');
  const qrImage = document.getElementById('qrImage');
  const principalUrlInput = document.getElementById('principalUrlInput');
  const otherLanList = document.getElementById('otherLanList');
  const toastContainer = document.getElementById('toastContainer');

  // 工具函式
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
    const d = new Date(iso);
    return d.toLocaleTimeString('zh-TW', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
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
          <td class="time-text">${formatTime(g.checkedInAt)}</td>
          <td>${introBadge}</td>
          <td>
            <div style="display:flex; gap:6px;">
              <button class="btn btn-outline btn-sm" data-action="edit" data-id="${escapeHtml(g.id)}" type="button">編輯</button>
              <button class="btn btn-danger-outline btn-sm" data-action="delete" data-id="${escapeHtml(g.id)}" type="button">刪除</button>
            </div>
          </td>
        </tr>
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
        render();
        if (data.reason === 'introduced' && data.meta?.guestName) {
          showToast(`校長已介紹完畢：${data.meta.guestName}`, 'success');
        }
      } catch (err) {
        console.error('解析同步訊息失敗:', err);
      }
    });

    es.onerror = () => {
      syncPill.classList.add('offline');
      syncText.textContent = '重新連線中...';
    };
  }

  // 初始載入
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

  // 事件：搜尋與篩選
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

  roleFilterGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-role]');
    if (!btn) return;
    const role = btn.dataset.role;
    selectedRole = (selectedRole === role && role !== '') ? '' : role;
    selectedSurname = '';
    render();
  });

  surnameFilterGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-surname]');
    if (!btn) return;
    const surname = btn.dataset.surname;
    selectedSurname = (selectedSurname === surname && surname !== '') ? '' : surname;
    render();
  });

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

  // 事件：表格勾選報到 / 編輯 / 刪除
  guestTableBody.addEventListener('change', async (e) => {
    const checkbox = e.target.closest('[data-action="toggle-checkin"]');
    if (!checkbox) return;
    const id = checkbox.dataset.id;
    const checkedIn = checkbox.checked;
    const current = guests.find(g => g.id === id);

    if (!checkedIn && current && current.introduced) {
      checkbox.checked = true;
      showToast('校長已介紹完畢，不可直接取消報到；如需取消請點選右側「編輯」', 'error');
      return;
    }

    try {
      const res = await fetch(`/api/guests/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checkedIn })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || '更新報到狀態失敗');
      }
      const { guest } = await res.json();
      showToast(checkedIn ? `✓ ${guest.name} 已報到（已同步至校長畫面）` : `已取消 ${guest.name} 的報到`, checkedIn ? 'success' : 'info');
    } catch (err) {
      checkbox.checked = !checkedIn;
      showToast(err.message, 'error');
    }
  });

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
      const guest = guests.find(g => g.id === delBtn.dataset.id);
      if (!guest) return;
      if (!confirm(`確定要刪除來賓「${guest.name}」嗎？`)) return;
      try {
        const res = await fetch(`/api/guests/${encodeURIComponent(guest.id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('刪除失敗');
        showToast(`已刪除 ${guest.name}`, 'info');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  // 新增來賓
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
    const payload = {
      name: inputName.value.trim(),
      organization: inputOrg.value.trim(),
      title: inputTitle.value.trim()
    };

    if (!payload.name) {
      showToast('請輸入來賓姓名', 'error');
      return;
    }

    try {
      if (id) {
        const guest = guests.find(g => g.id === id);
        const wantsUncheckin = guest && guest.checkedIn && !inputEditCheckin.checked;
        if (wantsUncheckin && guest.introduced) {
          if (!confirm(`「${guest.name}」已經由校長介紹完畢，確定要取消報到並清除介紹紀錄嗎？`)) {
            return;
          }
        }
        if (wantsUncheckin) {
          payload.checkedIn = false;
          payload.forceUncheckin = true;
        }
        const res = await fetch(`/api/guests/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error('更新失敗');
        showToast(wantsUncheckin ? `已更新資料並取消 ${payload.name} 的報到` : `已更新 ${payload.name} 的資料`, 'success');
      } else {
        payload.checkedIn = inputImmediateCheckin.checked;
        const res = await fetch('/api/guests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error('新增失敗');
        showToast(payload.checkedIn ? `已新增並報到：${payload.name}` : `已新增來賓：${payload.name}`, 'success');
      }
      closeModal(guestModal);
    } catch (err) {
      showToast(err.message, 'error');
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

  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragover');
  });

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

  uploadForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selectedFile) {
      showToast('請先選擇要上傳的 Excel 檔案', 'error');
      return;
    }

    const mode = uploadForm.querySelector('input[name="uploadMode"]:checked').value;
    if (mode === 'replace' && guests.length > 0) {
      if (!confirm('選擇「覆蓋現有名單」將清除現有的報到與介紹紀錄，確定要繼續嗎？')) {
        return;
      }
    }

    const formData = new FormData();
    formData.append('file', selectedFile);
    formData.append('mode', mode);

    uploadSubmitBtn.disabled = true;
    uploadSubmitBtn.textContent = '匯入中...';

    try {
      const res = await fetch('/api/upload', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '匯入失敗');
      showToast(`成功匯入 ${data.importedCount} 位來賓！`, 'success');
      closeModal(uploadModal);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      uploadSubmitBtn.disabled = false;
      uploadSubmitBtn.textContent = '開始匯入';
    }
  });

  // 清空名單
  document.getElementById('btnClearAll').addEventListener('click', async () => {
    if (guests.length === 0) {
      showToast('名單已經是空的', 'info');
      return;
    }
    if (!confirm(`確定要清空全部 ${guests.length} 筆來賓名單與報到紀錄嗎？此動作無法復原。`)) {
      return;
    }
    try {
      const res = await fetch('/api/guests', { method: 'DELETE' });
      if (!res.ok) throw new Error('清空失敗');
      showToast('已清空全部名單', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // QR Code 彈窗
  document.getElementById('btnShowQr').addEventListener('click', async () => {
    try {
      const res = await fetch('/api/info');
      const info = await res.json();
      qrImage.src = info.qrDataUrl || '';
      principalUrlInput.value = info.principalUrl;

      if (info.lanAddresses && info.lanAddresses.length > 1) {
        otherLanList.innerHTML = '<strong>其他可用的區網位址：</strong><br>' +
          info.lanAddresses.map(a => `${escapeHtml(a.name)}：<code>${escapeHtml(a.principalUrl)}</code>`).join('<br>');
      } else {
        otherLanList.innerHTML = '';
      }
      openModal(qrModal);
    } catch {
      showToast('無法取得連線資訊', 'error');
    }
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

  // 關閉彈窗按鈕與點擊背景關閉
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
  fetchGuests();
  connectSSE();
})();
