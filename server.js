const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const QRCode = require('qrcode');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'guests.json');

// 確保資料目錄存在
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// 載入與儲存來賓資料
function loadGuests() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      return [];
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('讀取來賓資料失敗，將使用空名單:', err.message);
    return [];
  }
}

let guests = loadGuests();

function saveGuests() {
  const tempFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(guests, null, 2), 'utf8');
  fs.renameSync(tempFile, DATA_FILE);
}

// SSE 連線管理
const sseClients = new Set();

function broadcast(reason, meta = {}) {
  const payload = JSON.stringify({
    reason,
    meta,
    guests,
    timestamp: new Date().toISOString()
  });
  for (const res of sseClients) {
    try {
      res.write(`event: sync\ndata: ${payload}\n\n`);
    } catch {
      sseClients.delete(res);
    }
  }
}

// 取得區網 IPv4 清單
function getLanAddresses() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [ifaceName, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    const isVirtual = /vmware|virtualbox|vbox|vethernet|wsl|hyper-v|docker|loopback|tailscale|zerotier/i.test(ifaceName);
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        let priority = 2;
        if (!isVirtual && addr.address.startsWith('192.168.')) priority = 0;
        else if (!isVirtual && (addr.address.startsWith('10.') || /^172\.(1[6-9]|2\d|3[0-1])\./.test(addr.address))) priority = 1;
        else if (isVirtual) priority = 3;

        candidates.push({
          name: ifaceName,
          address: addr.address,
          priority
        });
      }
    }
  }

  candidates.sort((a, b) => a.priority - b.priority);
  return candidates;
}

// 中介軟體
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

// 頁面路由
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/principal', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'principal.html'));
});

app.get('/welcome', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'welcome.html'));
});

// 伺服器連線資訊與 QR Code
app.get('/api/info', async (req, res) => {
  const lanList = getLanAddresses();
  const primaryIp = lanList.length > 0 ? lanList[0].address : 'localhost';
  const baseUrl = `http://${primaryIp}:${PORT}`;
  const principalUrl = `${baseUrl}/principal`;

  let qrDataUrl = '';
  try {
    qrDataUrl = await QRCode.toDataURL(principalUrl, {
      width: 260,
      margin: 2,
      color: { dark: '#1e293b', light: '#ffffff' }
    });
  } catch (err) {
    console.error('產生 QR Code 失敗:', err.message);
  }

  res.json({
    port: PORT,
    localUrl: `http://localhost:${PORT}`,
    principalLocalUrl: `http://localhost:${PORT}/principal`,
    primaryIp,
    checkinUrl: baseUrl,
    principalUrl,
    lanAddresses: lanList.map(item => ({
      name: item.name,
      address: item.address,
      checkinUrl: `http://${item.address}:${PORT}`,
      principalUrl: `http://${item.address}:${PORT}/principal`
    })),
    qrDataUrl
  });
});

// SSE 即時同步端點
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  sseClients.add(res);

  const initialPayload = JSON.stringify({
    reason: 'init',
    meta: {},
    guests,
    timestamp: new Date().toISOString()
  });
  res.write(`event: sync\ndata: ${initialPayload}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

// 取得全部來賓
app.get('/api/guests', (req, res) => {
  res.json({ guests });
});

// 新增單筆來賓
app.post('/api/guests', (req, res) => {
  const name = String(req.body.name || '').trim();
  const organization = String(req.body.organization || '').trim();
  const title = String(req.body.title || '').trim();
  const checkedIn = Boolean(req.body.checkedIn);

  if (!name) {
    return res.status(400).json({ error: '請輸入來賓姓名' });
  }

  const now = new Date().toISOString();
  const newGuest = {
    id: crypto.randomUUID(),
    name,
    organization,
    title,
    checkedIn,
    checkedInAt: checkedIn ? now : null,
    introduced: false,
    introducedAt: null,
    createdAt: now
  };

  guests.push(newGuest);
  saveGuests();
  broadcast(checkedIn ? 'checkin' : 'add', { guestId: newGuest.id, guestName: newGuest.name });

  res.status(201).json({ guest: newGuest });
});

// 更新來賓資訊 / 報到狀態 / 介紹狀態
app.patch('/api/guests/:id', (req, res) => {
  const guest = guests.find(g => g.id === req.params.id);
  if (!guest) {
    return res.status(404).json({ error: '找不到該名來賓' });
  }

  const now = new Date().toISOString();
  let reason = 'update';

  if (typeof req.body.name === 'string') {
    const trimmed = req.body.name.trim();
    if (!trimmed) {
      return res.status(400).json({ error: '來賓姓名不可為空' });
    }
    guest.name = trimmed;
  }

  if (typeof req.body.organization === 'string') {
    guest.organization = req.body.organization.trim();
  }

  if (typeof req.body.title === 'string') {
    guest.title = req.body.title.trim();
  }

  if (typeof req.body.checkedIn === 'boolean') {
    const wasCheckedIn = guest.checkedIn;
    if (!req.body.checkedIn && guest.introduced && !req.body.forceUncheckin) {
      return res.status(400).json({ error: '校長已介紹完畢，如需取消報到請透過「編輯」操作' });
    }
    guest.checkedIn = req.body.checkedIn;
    if (guest.checkedIn && !wasCheckedIn) {
      guest.checkedInAt = now;
      reason = 'checkin';
    } else if (!guest.checkedIn) {
      guest.checkedInAt = null;
      guest.introduced = false;
      guest.introducedAt = null;
      reason = 'uncheckin';
    }
  }

  if (typeof req.body.introduced === 'boolean') {
    if (req.body.introduced && !guest.checkedIn) {
      return res.status(400).json({ error: '尚未報到的來賓無法標記為已介紹' });
    }
    guest.introduced = req.body.introduced;
    guest.introducedAt = guest.introduced ? now : null;
    reason = guest.introduced ? 'introduced' : 'unintroduced';
  }

  saveGuests();
  broadcast(reason, { guestId: guest.id, guestName: guest.name });

  res.json({ guest });
});

// 刪除單筆來賓
app.delete('/api/guests/:id', (req, res) => {
  const index = guests.findIndex(g => g.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: '找不到該名來賓' });
  }

  const [removed] = guests.splice(index, 1);
  saveGuests();
  broadcast('delete', { guestId: removed.id, guestName: removed.name });

  res.json({ deleted: removed });
});

// 清空所有來賓
app.delete('/api/guests', (req, res) => {
  guests = [];
  saveGuests();
  broadcast('clear', {});
  res.json({ success: true });
});

// 解析 Excel 欄位
function pickColumnValue(row, keys, fallbackKeys, colIndex) {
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
  if (fallbackKeys && rowKeys[colIndex] !== undefined) {
    return String(row[rowKeys[colIndex]] || '').trim();
  }
  return '';
}

// 上傳 Excel 名單
app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: '請選擇要上傳的 Excel 檔案' });
  }

  const mode = req.body.mode === 'replace' ? 'replace' : 'append';

  try {
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return res.status(400).json({ error: 'Excel 檔案中沒有任何工作表' });
    }

    const sheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

    if (rows.length === 0) {
      return res.status(400).json({ error: 'Excel 工作表中沒有任何資料列' });
    }

    const nameKeys = ['姓名', '來賓姓名', '貴賓姓名', '名稱', '名字', 'name'];
    const orgKeys = ['單位', '服務單位', '機構', '機關', '公司', '學校', '所屬單位', 'organization', 'org', 'unit', 'company'];
    const titleKeys = ['職稱', '頭銜', '職務', '稱謂', 'title', 'position'];

    // 判斷是否有明確表頭
    const sampleKeys = Object.keys(rows[0]).map(k => k.trim().toLowerCase());
    const hasRecognizedHeader = sampleKeys.some(k =>
      nameKeys.some(nk => k.includes(nk.toLowerCase())) ||
      orgKeys.some(ok => k.includes(ok.toLowerCase())) ||
      titleKeys.some(tk => k.includes(tk.toLowerCase()))
    );

    const now = new Date().toISOString();
    const imported = [];
    let skipped = 0;

    for (const row of rows) {
      const name = pickColumnValue(row, nameKeys, !hasRecognizedHeader, 0);
      const organization = pickColumnValue(row, orgKeys, !hasRecognizedHeader, 1);
      const title = pickColumnValue(row, titleKeys, !hasRecognizedHeader, 2);

      if (!name) {
        skipped += 1;
        continue;
      }

      imported.push({
        id: crypto.randomUUID(),
        name,
        organization,
        title,
        checkedIn: false,
        checkedInAt: null,
        introduced: false,
        introducedAt: null,
        createdAt: now
      });
    }

    if (imported.length === 0) {
      return res.status(400).json({
        error: '找不到有效的來賓資料，請確認檔案包含「姓名」、「單位」、「職稱」欄位'
      });
    }

    if (mode === 'replace') {
      guests = imported;
    } else {
      guests.push(...imported);
    }

    saveGuests();
    broadcast('upload', { count: imported.length, mode });

    res.json({
      importedCount: imported.length,
      skippedCount: skipped,
      totalCount: guests.length,
      mode
    });
  } catch (err) {
    console.error('解析 Excel 失敗:', err);
    res.status(400).json({ error: '無法解析檔案，請確認上傳的是有效的 .xlsx / .xls / .csv 檔案' });
  }
});

// 下載 Excel 範本
app.get('/api/template', (req, res) => {
  const sampleData = [
    { 姓名: '王大明', 單位: '台北市教育局', 職稱: '局長' },
    { 姓名: '林美華', 單位: '國立台灣大學', 職稱: '副校長' },
    { 姓名: '陳志豪', 單位: '家長會', 職稱: '會長' }
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleData);
  worksheet['!cols'] = [{ wch: 16 }, { wch: 24 }, { wch: 16 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, '來賓名單');

  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent('來賓名單範本.xlsx')}`);
  res.send(buffer);
});

// 匯出報到與介紹結果 Excel
app.get('/api/export', (req, res) => {
  const formatTime = iso => {
    if (!iso) return '';
    return new Date(iso).toLocaleString('zh-TW', { hour12: false });
  };

  const exportRows = guests.map((g, idx) => ({
    編號: idx + 1,
    姓名: g.name,
    單位: g.organization,
    職稱: g.title,
    報到狀態: g.checkedIn ? '已報到' : '未報到',
    報到時間: formatTime(g.checkedInAt),
    校長介紹狀態: g.introduced ? '已介紹完畢' : (g.checkedIn ? '待介紹' : '-'),
    介紹完成時間: formatTime(g.introducedAt)
  }));

  const worksheet = XLSX.utils.json_to_sheet(exportRows.length > 0 ? exportRows : [
    { 編號: '', 姓名: '', 單位: '', 職稱: '', 報到狀態: '', 報到時間: '', 校長介紹狀態: '', 介紹完成時間: '' }
  ]);
  worksheet['!cols'] = [
    { wch: 8 }, { wch: 16 }, { wch: 24 }, { wch: 16 },
    { wch: 12 }, { wch: 22 }, { wch: 14 }, { wch: 22 }
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, '報到紀錄');

  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const dateStr = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`來賓報到紀錄_${dateStr}.xlsx`)}`);
  res.send(buffer);
});

// 啟動伺服器
app.listen(PORT, '0.0.0.0', () => {
  const lanList = getLanAddresses();
  console.log('\n====================================================');
  console.log('  來賓報到與校長貴賓介紹系統 已啟動！');
  console.log('====================================================');
  console.log(`  本機報到台畫面：http://localhost:${PORT}`);
  console.log(`  本機校長畫面：  http://localhost:${PORT}/principal`);
  if (lanList.length > 0) {
    console.log('----------------------------------------------------');
    console.log('  區網連線網址（平板／手機連同一個 Wi-Fi 即可開啟）：');
    for (const item of lanList) {
      console.log(`  [${item.name}]`);
      console.log(`    報到台：http://${item.address}:${PORT}`);
      console.log(`    校長看：http://${item.address}:${PORT}/principal`);
    }
  }
  console.log('====================================================\n');
});
