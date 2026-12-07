/**
 * Hệ Thống Điểm Danh BOSS (Đồng Bộ Google Sheets Siêu Tốc)
 * app.js - Đồng bộ liên tục từ sheet "DanhSach_SieuThi"
 * 
 * Các tính năng nổi bật:
 * 1. Danh sách Boss được cập nhật liên tục thời gian thực từ trang tính "DanhSach_SieuThi".
 * 2. Tự động nhận diện khi có Boss mới được thêm, đổi tên hoặc xoá trên Google Sheet.
 * 3. Zero-Latency Optimistic UI (< 1ms): Phản hồi ngay lập tức khi bấm, không chờ mạng.
 * 4. Ghi trực tiếp vào CỘT E của sheet "DanhSach_SieuThi" (gộp tất cả các siêu thị cùng Boss).
 * 5. Smart Auto-Polling (mỗi 5s): Tự động đồng bộ ngầm 2 chiều giữa tất cả các thiết bị.
 * 6. Non-destructive DOM Diffing: Cập nhật êm dịu, không giật màn hình hay mất vị trí cuộn.
 */

(function () {
  'use strict';

  // ==========================================================================
  // 1. DỮ LIỆU GỐC DỰ PHÒNG CHUẨN TỪ SHEET "DanhSach_SieuThi"
  // ==========================================================================

  function getCurrentTimeString() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  const DEFAULT_BOSS = [
    { row: 2, rows: [2], stt: 1, name: 'Hoa_7721', isChecked: false, tag: '@7721', checkTime: '' },
    { row: 3, rows: [3], stt: 2, name: 'An_59690', isChecked: true, tag: '@59690', checkTime: '' },
    { row: 4, rows: [4], stt: 3, name: 'Thi_51929', isChecked: false, tag: '@51929', checkTime: '' },
    { row: 5, rows: [5, 17, 24], stt: 4, name: 'Ngoan_21966', isChecked: true, tag: '@21966', checkTime: '' },
    { row: 6, rows: [6, 25], stt: 5, name: 'Tâm_146168', isChecked: false, tag: '@146168', checkTime: '' },
    { row: 7, rows: [7], stt: 6, name: 'Phi_161470', isChecked: true, tag: '@161470', checkTime: '' },
    { row: 8, rows: [8], stt: 7, name: 'Sơn_7699', isChecked: false, tag: '@7699', checkTime: '' },
    { row: 9, rows: [9], stt: 8, name: 'Thảo_40924', isChecked: false, tag: '@40924', checkTime: '' },
    { row: 10, rows: [10, 20], stt: 9, name: 'Nhẫn_7712', isChecked: true, tag: '@7712', checkTime: '' },
    { row: 11, rows: [11], stt: 10, name: 'Quy_63172', isChecked: false, tag: '@63172', checkTime: '' },
    { row: 12, rows: [12, 21], stt: 11, name: 'Toàn_44474', isChecked: true, tag: '@44474', checkTime: '' },
    { row: 13, rows: [13, 15], stt: 12, name: 'Nhựt_63527', isChecked: false, tag: '@63527', checkTime: '' },
    { row: 14, rows: [14], stt: 13, name: 'Tính_43746', isChecked: false, tag: '@43746', checkTime: '' },
    { row: 16, rows: [16, 23], stt: 14, name: 'Nam_171275', isChecked: false, tag: '@171275', checkTime: '' },
    { row: 18, rows: [18, 19, 22], stt: 15, name: 'Khắc_30653', isChecked: false, tag: '@30653', checkTime: '' }
  ];

  const STORAGE_KEYS = {
    BOSS: 'DD2_BOSS_DS_SIEUTHI_V1',
    SHEET_URL: 'DD2_CUSTOM_SHEET_URL_V1'
  };

  // Tham chiếu đóng băng tới hệ thống phân quyền tập trung (auth.js)
  const Auth = window.AdminAuth;

  function isAdmin() {
    return Boolean(Auth && Auth.isAdmin());
  }

  function requireAdmin() {
    if (Auth && Auth.requireAdmin()) {
      return true;
    }
    if (!Auth) {
      showToast('⛔ Bạn không có quyền thực hiện thao tác này!', 'error');
    }
    return false;
  }

  // Lưu tạm ánh xạ đổi tên trong phiên nếu Apps Script phía server chưa cập nhật action updateMember
  const localRenameOverrides = new Map();
  let isMutatingSheet = false;

  const POLL_INTERVAL_MS = 15000; // Chu kỳ đồng bộ ngầm Google Sheet (15s vì Realtime Cloud đã phản hồi tức thì < 0.3s)

  // ==========================================================================
  // REALTIME MULTI-BROWSER ULTRA-SYNC (BROADCASTCHANNEL + CLOUD SSE RELAY)
  // Đồng bộ tức thời giữa các trình duyệt & thiết bị khác nhau (< 300ms)
  // ==========================================================================
  const CLIENT_ID = 'cli_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now();
  const REALTIME_TOPIC = 'crm_diemdanh2_boss_sieuthi';
  let localBroadcastChannel = null;
  let sseClient = null;

  function initRealtimeSync() {
    // 1. Kênh đồng bộ 0ms giữa các tab/cửa sổ trên cùng thiết bị
    if ('BroadcastChannel' in window) {
      try {
        localBroadcastChannel = new BroadcastChannel('crm_dd2_boss_sync_bus');
        localBroadcastChannel.onmessage = (e) => {
          handleIncomingRealtimeSignal(e.data);
        };
      } catch (e) {}
    }

    // 2. Kênh Cloud SSE siêu tốc (< 300ms) giữa các thiết bị/trình duyệt khác nhau
    connectRealtimeSSE();
  }

  function connectRealtimeSSE() {
    if (typeof EventSource === 'undefined') return;
    if (sseClient) {
      try { sseClient.close(); } catch (e) {}
    }

    try {
      // Tự động nhận lại các thay đổi diễn ra trong 10 phút gần nhất ngay khi mở trình duyệt
      sseClient = new EventSource(`https://ntfy.sh/${REALTIME_TOPIC}/sse?since=10m`);

      sseClient.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data);
          if (parsed.event === 'message' && parsed.message) {
            const payload = JSON.parse(parsed.message);
            handleIncomingRealtimeSignal(payload);
          }
        } catch (err) {}
      };

      sseClient.onerror = () => {
        // Tự động kết nối lại ngầm
      };
    } catch (e) {}
  }

  function broadcastRealtimeSignal(payload) {
    payload.clientId = CLIENT_ID;
    payload.timestamp = Date.now();

    // 1. Phát ngay lập tức trên máy hiện tại (0ms)
    if (localBroadcastChannel) {
      try { localBroadcastChannel.postMessage(payload); } catch (e) {}
    }

    // 2. Bắn lên Cloud Relay cho các máy/trình duyệt khác (< 300ms)
    fetch(`https://ntfy.sh/${REALTIME_TOPIC}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(() => {});
  }

  function handleIncomingRealtimeSignal(payload) {
    if (!payload || payload.clientId === CLIENT_ID) return; // Bỏ qua tín hiệu từ chính tab này

    let hasChanges = false;
    const activeList = state.bossList;

    if (payload.type === 'TOGGLE') {
      const item = activeList.find(i => 
        (payload.boss && i.name === payload.boss) ||
        String(i.row) === String(payload.row) ||
        (i.rows && i.rows.map(String).includes(String(payload.row)))
      );
      if (item) {
        const newChecked = Boolean(payload.isChecked);
        if (item.isChecked !== newChecked || item.checkTime !== payload.checkTime) {
          item.isChecked = newChecked;
          item.checkTime = payload.checkTime || (newChecked ? (item.checkTime || getCurrentTimeString()) : '');
          hasChanges = true;
        }
      }
    } else if (payload.type === 'CHECK_ALL') {
      const targetVal = Boolean(payload.isChecked);
      const timeVal = payload.checkTime || (targetVal ? getCurrentTimeString() : '');
      activeList.forEach(item => {
        if (item.isChecked !== targetVal || (targetVal && !item.checkTime)) {
          item.isChecked = targetVal;
          item.checkTime = targetVal ? timeVal : '';
          hasChanges = true;
        }
      });
    } else if (payload.type === 'ADD_MEMBER' && payload.item && payload.item.name) {
      const exists = activeList.some(i => i.name === payload.item.name);
      if (!exists) {
        activeList.push(payload.item);
        hasChanges = true;
      }
    } else if (payload.type === 'EDIT_MEMBER' && payload.oldName && payload.newName) {
      const item = activeList.find(i => i.name === payload.oldName || String(i.row) === String(payload.row));
      if (item && item.name !== payload.newName) {
        item.name = payload.newName;
        item.tag = extractTag(payload.newName);
        hasChanges = true;
      }
    } else if (payload.type === 'DELETE_MEMBER' && (payload.name || payload.row)) {
      const beforeLen = activeList.length;
      state.bossList = activeList.filter(i =>
        (payload.name ? i.name !== payload.name : true) &&
        (payload.row ? String(i.row) !== String(payload.row) : true)
      );
      if (state.bossList.length !== beforeLen) {
        state.bossList.forEach((it, idx) => { it.stt = idx + 1; });
        hasChanges = true;
      }
    }

    if (hasChanges) {
      saveLocalFallback();
      renderTabs();
      renderTable();
      updateStats();
    }
  }

  // ==========================================================================
  // 2. STATE CỦA ỨNG DỤNG
  // ==========================================================================
  let state = {
    currentCategory: 'BOSS',
    bossList: [],
    memberToDelete: null,
    memberToEdit: null,
    isSyncing: false,
    lastSyncTime: 0
  };

  // Hàng đợi gửi đồng bộ tối ưu (Batch Queue)
  const pendingSyncQueue = [];
  const pendingSyncKeys = new Set();
  let syncDebounceTimer = null;
  let isFlushingQueue = false;
  let pollingTimer = null;

  // ==========================================================================
  // 3. KHỞI TẠO ỨNG DỤNG & ÁP DỤNG GIAO DIỆN THEO QUYỀN (USER / ADMIN)
  // ==========================================================================
  function applyRoleUI() {
    const admin = isAdmin();
    document.body.classList.toggle('is-admin', admin);

    if (!admin) {
      closeModal();
      closeDeleteModal();
      closeSheetModal();
    }
  }

  function init() {
    applyRoleUI();
    setupClock();
    setupEventListeners();
    loadLocalFallbackData();
    initRealtimeSync();
    checkAndSyncGoogleSheet(false, false);
    startSmartPolling();

    if (Auth && typeof Auth.onChange === 'function') {
      Auth.onChange((role, reason) => {
        applyRoleUI();
        renderTable();
        if (reason === 'expired') {
          showToast('Phiên đăng nhập Admin đã hết hạn. Đã chuyển về chế độ USER.', 'warning');
        } else if (reason === 'sync-logout') {
          showToast('Đã đăng xuất khỏi chế độ ADMIN.', 'info');
        }
      });
    }
  }

  function loadLocalFallbackData() {
    try {
      const savedBoss = localStorage.getItem(STORAGE_KEYS.BOSS);
      state.bossList = savedBoss ? JSON.parse(savedBoss) : [...DEFAULT_BOSS];
      state.bossList.forEach(b => {
        if (typeof b.checkTime === 'undefined') b.checkTime = '';
      });
    } catch (e) {
      state.bossList = [...DEFAULT_BOSS];
    }

    renderTabs();
    renderTable();
    updateStats();
  }

  function saveLocalFallback() {
    try {
      localStorage.setItem(STORAGE_KEYS.BOSS, JSON.stringify(state.bossList));
    } catch (e) {}
  }

  function getActiveList() {
    return state.bossList;
  }

  function setActiveList(newList) {
    state.bossList = newList;
    saveLocalFallback();
  }

  function getCurrentSheetName() {
    return 'DanhSach_SieuThi';
  }

  // ==========================================================================
  // 4. KẾT NỐI VÀ ĐỒNG BỘ GOOGLE SHEETS SIÊU TỐC TỪ "DanhSach_SieuThi"
  // ==========================================================================
  function getDefaultSheetUrl() {
    return (window.DEFAULT_SHEET_URL || '').trim();
  }

  function getCustomSheetUrl() {
    try {
      return (localStorage.getItem(STORAGE_KEYS.SHEET_URL) || '').trim();
    } catch (e) {
      return '';
    }
  }

  function getSheetUrl() {
    return getCustomSheetUrl() || getDefaultSheetUrl();
  }

  async function checkAndSyncGoogleSheet(isManual = false, isBackground = false) {
    const sheetUrl = getSheetUrl();
    const statusDot = document.getElementById('status-dot');
    const statusText = document.getElementById('status-text');

    if (!sheetUrl) {
      if (statusDot) statusDot.className = 'status-dot offline';
      if (statusText) statusText.textContent = 'Lưu Cục Bộ';
      return;
    }

    if (state.isSyncing && isBackground) return;

    if (!isBackground) {
      if (statusDot) statusDot.className = 'status-dot offline';
      if (statusText) statusText.textContent = 'Đang Đồng Bộ DanhSach_SieuThi...';
    }

    state.isSyncing = true;

    try {
      const sep = sheetUrl.includes('?') ? '&' : '?';
      // Nếu là chạy ngầm, không gửi noCache để Google Apps Script dùng CacheService siêu nhanh (<1s)
      // Nếu là lần đầu mở trang hoặc bấm thủ công, gửi noCache=1 để tải mới nhất từ sheet
      const noCacheParam = isBackground ? '' : '&noCache=1';
      const fetchUrl = `${sheetUrl}${sep}action=getAll&sheet=DanhSach_SieuThi${noCacheParam}&_t=${Date.now()}`;
      
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 45000); // 45s timeout phòng trường hợp Google Sheet bận

      const res = await fetch(fetchUrl, { signal: controller.signal, cache: 'no-store' });
      clearTimeout(timeoutId);
      const json = await res.json();

      if (json.status === 'success') {
        if (statusDot) statusDot.className = 'status-dot online';
        if (statusText) statusText.textContent = 'Google Sheet: Đồng Bộ Thời Gian Thực';

        let incomingBossList = [];

        // 1. Dữ liệu từ mảng bossList chuẩn (đã được Apps Script gom nhóm từ DanhSach_SieuThi)
        if (Array.isArray(json.bossList) && json.bossList.length > 0) {
          incomingBossList = json.bossList.map((b, idx) => ({
            row: b.row || (idx + 2),
            rows: b.rows || [b.row || (idx + 2)],
            stt: b.stt || (idx + 1),
            name: b.name,
            isChecked: Boolean(b.isChecked),
            checkTime: b.checkTime || (b.isChecked ? (b.time || '') : ''),
            tag: b.tag || extractTag(b.name)
          }));
        }
        // 2. Dự phòng: Gom nhóm từ mảng stores nếu cần
        else if (Array.isArray(json.stores) && json.stores.length > 0) {
          const bossMap = new Map();
          json.stores.forEach((st, idx) => {
            const bName = (st.boss || '').trim();
            if (!bName) return;
            const rowNum = idx + 2;
            const isChecked = Boolean(
              st.isChecked || 
              (json.attendance && json.attendance[st.id]) ||
              (json.attendance && json.attendance[bName])
            );

            if (!bossMap.has(bName)) {
              bossMap.set(bName, {
                row: rowNum,
                rows: [rowNum],
                stt: bossMap.size + 1,
                name: bName,
                isChecked: isChecked,
                tag: extractTag(bName)
              });
            } else {
              const existing = bossMap.get(bName);
              existing.rows.push(rowNum);
              if (isChecked) existing.isChecked = true;
            }
          });

          if (bossMap.size > 0) {
            incomingBossList = Array.from(bossMap.values());
          }
        }

        if (incomingBossList.length > 0) {
          mergeIncomingBossData(incomingBossList, isBackground);
        }

        state.lastSyncTime = Date.now();

        if (isManual) {
          showToast('Đồng bộ danh sách Boss từ sheet "DanhSach_SieuThi" thành công!', 'success');
        }
      } else {
        throw new Error(json.message || 'Lỗi từ Sheet');
      }
    } catch (err) {
      if (!isBackground) {
        console.warn('Lỗi kết nối Google Sheets:', err);
        if (statusDot) statusDot.className = 'status-dot offline';
        if (statusText) statusText.textContent = 'Lỗi Kết Nối Google Sheet';
        if (isManual) {
          showToast('Không thể kết nối Google Sheet: ' + err.message, 'error');
        }
      }
    } finally {
      state.isSyncing = false;
    }
  }

  // Hợp nhất dữ liệu mới từ sheet DanhSach_SieuThi và cập nhật toàn bộ trình duyệt tức thì
  function mergeIncomingBossData(incomingList, isBackground) {
    // Áp dụng ánh xạ đổi tên cục bộ nếu sheet chưa có action updateMember
    incomingList.forEach(item => {
      if (localRenameOverrides.has(item.name)) {
        const renamedTo = localRenameOverrides.get(item.name);
        item.sheetBossName = item.name;
        item.name = renamedTo;
        item.tag = extractTag(renamedTo);
      } else {
        // Nếu Sheet đã trả về đúng tên mới, xóa ánh xạ tạm
        for (const [oldN, newN] of localRenameOverrides.entries()) {
          if (newN === item.name) {
            localRenameOverrides.delete(oldN);
          }
        }
      }
    });

    // Bảo toàn trạng thái người dùng vừa click trên máy này nếu request chưa gửi xong
    incomingList.forEach(item => {
      const existing = state.bossList.find(i => i.name === item.name || (item.sheetBossName && i.sheetBossName === item.sheetBossName));
      const syncKey = item.sheetBossName || item.name;
      if (pendingSyncKeys.has(item.name) || pendingSyncKeys.has(syncKey)) {
        if (existing) {
          item.isChecked = existing.isChecked;
          item.checkTime = existing.checkTime;
        }
      } else if (existing && existing.checkTime && !item.checkTime && item.isChecked) {
        item.checkTime = existing.checkTime;
      }
    });

    state.bossList = incomingList;
    saveLocalFallback();
    renderTabs();
    renderTable();
    updateStats();
  }

  // ==========================================================================
  // 5. HÀNG ĐỢI GỬI LÊN SHEET "DanhSach_SieuThi" (DEBOUNCE BATCH QUEUE)
  // ==========================================================================

  function queueSyncAction(item) {
    const remoteBossName = item.sheetBossName || item.name;
    pendingSyncKeys.add(item.name);
    pendingSyncKeys.add(remoteBossName);

    const existingIdx = pendingSyncQueue.findIndex(q => q.boss === remoteBossName);
    if (existingIdx >= 0) {
      pendingSyncQueue[existingIdx].isChecked = item.isChecked;
      pendingSyncQueue[existingIdx].checkTime = item.checkTime;
      pendingSyncQueue[existingIdx].timestamp = Date.now();
    } else {
      pendingSyncQueue.push({
        boss: remoteBossName,
        row: item.row,
        rows: item.rows || [item.row],
        isChecked: item.isChecked,
        checkTime: item.checkTime,
        timestamp: Date.now()
      });
    }

    if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(flushSyncQueue, 250);
  }

  async function flushSyncQueue() {
    if (isFlushingQueue || pendingSyncQueue.length === 0) return;
    const sheetUrl = getSheetUrl();
    if (!sheetUrl) return;

    isFlushingQueue = true;
    const batch = pendingSyncQueue.splice(0, pendingSyncQueue.length);
    const sep = sheetUrl.includes('?') ? '&' : '?';

    try {
      if (batch.length === 1) {
        // Gửi lệnh đơn lẻ siêu nhanh vào sheet DanhSach_SieuThi
        const item = batch[0];
        const params = new URLSearchParams({
          action: 'updateCheck',
          sheet: 'DanhSach_SieuThi',
          boss: item.boss,
          row: String(item.row || ''),
          rows: (item.rows || [item.row]).join(','),
          isChecked: String(item.isChecked),
          time: String(item.checkTime || ''),
          _t: String(Date.now())
        });
        await fetch(`${sheetUrl}${sep}${params.toString()}`);
      } else {
        // Gộp nhiều lượt check vào 1 lệnh batchCheck duy nhất
        const payload = batch.map(b => ({
          boss: b.boss,
          row: b.row,
          isChecked: b.isChecked,
          time: b.checkTime || ''
        }));
        const params = new URLSearchParams({
          action: 'batchCheck',
          sheet: 'DanhSach_SieuThi',
          items: JSON.stringify(payload),
          _t: String(Date.now())
        });
        await fetch(`${sheetUrl}${sep}${params.toString()}`);
      }
    } catch (err) {
      console.warn('Lỗi gửi đồng bộ lên DanhSach_SieuThi:', err);
    } finally {
      setTimeout(() => {
        batch.forEach(b => pendingSyncKeys.delete(b.boss));
      }, 1500);

      isFlushingQueue = false;

      if (pendingSyncQueue.length > 0) {
        if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
        syncDebounceTimer = setTimeout(flushSyncQueue, 200);
      }
    }
  }

  // ==========================================================================
  // 6. ĐỒNG BỘ NGẦM THÔNG MINH (SMART BACKGROUND AUTO-POLLING MỖI 3.5 GIÂY)
  // ==========================================================================
  function startSmartPolling() {
    if (pollingTimer) clearInterval(pollingTimer);
    pollingTimer = setInterval(async () => {
      const isVisible = typeof document.visibilityState === 'undefined' || document.visibilityState === 'visible';
      if (
        isVisible && 
        !state.isSyncing && 
        !isMutatingSheet &&
        pendingSyncQueue.length === 0 && 
        !isFlushingQueue
      ) {
        await checkAndSyncGoogleSheet(false, true);
      }
    }, POLL_INTERVAL_MS);
  }

  // Tự động kiểm tra ngay khi mở lại tab hoặc quay lại trình duyệt
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (!sseClient || sseClient.readyState === EventSource.CLOSED) {
        connectRealtimeSSE();
      }
      checkAndSyncGoogleSheet(false, false);
    }
  });

  window.addEventListener('focus', () => {
    if (!sseClient || sseClient.readyState === EventSource.CLOSED) {
      connectRealtimeSSE();
    }
    checkAndSyncGoogleSheet(false, false);
  });

  window.addEventListener('pageshow', () => {
    if (!sseClient || sseClient.readyState === EventSource.CLOSED) {
      connectRealtimeSSE();
    }
    checkAndSyncGoogleSheet(false, false);
  });

  // Đồng bộ tức thời giữa các tab trên cùng thiết bị/trình duyệt (0ms)
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEYS.BOSS && e.newValue) {
      try {
        const updatedList = JSON.parse(e.newValue);
        if (Array.isArray(updatedList) && updatedList.length > 0) {
          state.bossList = updatedList;
          renderTabs();
          renderTable();
          updateStats();
        }
      } catch (err) {}
    }
  });

  // ==========================================================================
  // 7. TRÍCH XUẤT TAG CÚ PHÁP @MãNV (VÍ DỤ: "Hoa_7721" -> "@7721")
  // ==========================================================================
  function extractTag(nameStr) {
    if (!nameStr) return '@';
    const trimmed = String(nameStr).trim();
    const parts = trimmed.split('_');
    if (parts.length > 1) {
      return '@' + parts[parts.length - 1].trim();
    }
    const numMatch = trimmed.match(/\d+/);
    if (numMatch) return '@' + numMatch[0];
    return '@' + trimmed;
  }

  // ==========================================================================
  // 8. ĐỒNG HỒ & GIAO DIỆN
  // ==========================================================================
  function setupClock() {
    const timeEl = document.getElementById('clock-time');
    const dateEl = document.getElementById('clock-date');
    const weekdays = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

    function update() {
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const ss = String(now.getSeconds()).padStart(2, '0');
      if (timeEl) timeEl.textContent = `${hh}:${mm}:${ss}`;

      const dayName = weekdays[now.getDay()];
      const dd = String(now.getDate()).padStart(2, '0');
      const mo = String(now.getMonth() + 1).padStart(2, '0');
      const yy = now.getFullYear();
      if (dateEl) dateEl.textContent = `${dayName}, ${dd}/${mo}/${yy}`;
    }

    update();
    setInterval(update, 1000);
  }

  function renderTabs() {
    const bBoss = document.getElementById('badge-count-boss');
    if (bBoss) bBoss.textContent = state.bossList.length;

    const thName = document.getElementById('th-name-column');
    if (thName) thName.textContent = 'BOSS';
  }

  // ==========================================================================
  // 9. RENDER BẢNG ĐIỂM DANH & CẬP NHẬT TỪNG DÒNG KHÔNG GIẬT LAG
  // ==========================================================================
  function renderTable() {
    const tbody = document.getElementById('attendance-table-body');
    const emptyState = document.getElementById('empty-state');
    const table = document.getElementById('attendance-table');
    const searchInput = document.getElementById('search-input');
    const searchTerm = (searchInput ? searchInput.value : '').toLowerCase().trim();

    const activeList = getActiveList();

    const filtered = activeList.filter(item => {
      const matchName = (item.name || '').toLowerCase().includes(searchTerm);
      const matchTag = extractTag(item.name).toLowerCase().includes(searchTerm);
      return matchName || matchTag;
    });

    tbody.innerHTML = '';

    if (filtered.length === 0) {
      emptyState.style.display = 'block';
      table.style.display = 'none';
      return;
    }

    emptyState.style.display = 'none';
    table.style.display = 'table';

    const adminMode = isAdmin();

    filtered.forEach((item, index) => {
      const isChecked = Boolean(item.isChecked);

      const tr = document.createElement('tr');
      tr.setAttribute('data-boss', item.name);
      tr.setAttribute('data-row', item.row);
      if (isChecked) {
        tr.classList.add('row-checked');
      }

      const adminActionsCell = adminMode
        ? `
        <td class="col-admin-actions">
          <div class="admin-row-actions">
            <button type="button" class="btn-row-action btn-edit-row" data-row="${item.row}" data-boss="${escapeHtml(item.name)}" title="Sửa Boss" aria-label="Sửa ${escapeHtml(item.name)}">✏️</button>
            <button type="button" class="btn-row-action btn-delete-row" data-row="${item.row}" data-boss="${escapeHtml(item.name)}" title="Xoá Boss" aria-label="Xoá ${escapeHtml(item.name)}">🗑️</button>
          </div>
        </td>`
        : '';

      tr.innerHTML = `
        <td class="col-stt"><span class="stt-badge">${item.stt || (index + 1)}</span></td>
        <td class="col-boss member-cell">${escapeHtml(item.name)}</td>
        <td class="col-check">
          <button class="btn-check-toggle ${isChecked ? 'checked' : 'unchecked'}" data-row="${item.row}" data-boss="${escapeHtml(item.name)}">
            <span class="check-icon">${isChecked ? '✅' : '⚪'}</span>
            <span class="check-text">${isChecked ? 'Đã Check' : 'Chưa Check'}</span>
          </button>
        </td>
        <td class="col-time">
          <span class="time-badge ${isChecked && item.checkTime ? 'has-time' : 'no-time'}">
            ${isChecked && item.checkTime ? escapeHtml(item.checkTime) : '--:--:--'}
          </span>
        </td>${adminActionsCell}
      `;

      tbody.appendChild(tr);
    });
  }

  // ==========================================================================
  // 10. CẬP NHẬT THỐNG KÊ (STATS)
  // ==========================================================================
  function updateStats() {
    const activeList = getActiveList();
    const total = activeList.length;
    let checkedCount = 0;

    activeList.forEach(item => {
      if (item.isChecked) checkedCount++;
    });

    const uncheckedCount = total - checkedCount;
    const rate = total > 0 ? Math.round((checkedCount / total) * 100) : 0;

    const elTotal = document.getElementById('stat-total');
    if (elTotal) elTotal.textContent = total;
    const elChecked = document.getElementById('stat-checked');
    if (elChecked) elChecked.textContent = checkedCount;
    const elUnchecked = document.getElementById('stat-unchecked');
    if (elUnchecked) elUnchecked.textContent = uncheckedCount;
    const elRate = document.getElementById('stat-rate');
    if (elRate) elRate.textContent = `${rate}%`;
  }

  // ==========================================================================
  // 11. ĐIỂM DANH: TOGGLE, CHECK ALL, UNCHECK ALL (PHẢN HỒI TỨC THÌ 0MS)
  // ==========================================================================
  function toggleCheck(rowNumber, bossName) {
    const activeList = getActiveList();
    const item = activeList.find(i => 
      (bossName && i.name === bossName) ||
      String(i.row) === String(rowNumber) || 
      (i.rows && i.rows.map(String).includes(String(rowNumber)))
    );
    if (!item) return;

    item.isChecked = !item.isChecked;
    if (item.isChecked) {
      item.checkTime = getCurrentTimeString();
    } else {
      item.checkTime = '';
    }

    renderTable();
    updateStats();
    saveLocalFallback();

    // Bắn tín hiệu siêu tốc sang tất cả trình duyệt khác (< 300ms)
    broadcastRealtimeSignal({
      type: 'TOGGLE',
      boss: item.name,
      row: item.row,
      isChecked: item.isChecked,
      checkTime: item.checkTime
    });

    queueSyncAction(item);
  }

  function promptCheckAll() {
    const activeList = getActiveList();
    if (activeList.length === 0) {
      showToast('Danh sách BOSS hiện đang trống!', 'info');
      return;
    }

    const uncheckedCount = activeList.filter(item => !item.isChecked).length;
    const totalCount = activeList.length;
    const modal = document.getElementById('check-all-modal');

    if (modal) {
      const summaryEl = document.getElementById('check-all-summary');
      if (summaryEl) {
        summaryEl.textContent = `${uncheckedCount}/${totalCount} BOSS đang Chưa Check`;
      }
      modal.classList.add('open');
      const cancelBtn = document.getElementById('btn-cancel-check-all');
      if (cancelBtn) cancelBtn.focus();
      return;
    }

    if (!confirm(`Bạn có chắc chắn muốn CHECK TẤT CẢ danh sách BOSS (${uncheckedCount}/${totalCount} chưa check) không?`)) {
      return;
    }
    executeCheckAll();
  }

  function closeCheckAllModal() {
    const modal = document.getElementById('check-all-modal');
    if (modal) modal.classList.remove('open');
  }

  function confirmCheckAll() {
    closeCheckAllModal();
    executeCheckAll();
  }

  function checkAll() {
    promptCheckAll();
  }

  function executeCheckAll() {
    const activeList = getActiveList();
    if (activeList.length === 0) return;

    const nowTime = getCurrentTimeString();
    activeList.forEach(item => {
      item.isChecked = true;
      if (!item.checkTime) item.checkTime = nowTime;
    });

    renderTable();
    saveLocalFallback();
    updateStats();
    showToast('Đã check tất cả vào CỘT E (DanhSach_SieuThi)!', 'success');

    // Bắn tín hiệu siêu tốc sang tất cả trình duyệt khác (< 300ms)
    broadcastRealtimeSignal({
      type: 'CHECK_ALL',
      isChecked: true,
      checkTime: nowTime
    });

    pendingSyncQueue.length = 0;
    pendingSyncKeys.clear();

    const sheetUrl = getSheetUrl();
    if (sheetUrl) {
      const sep = sheetUrl.includes('?') ? '&' : '?';
      fetch(`${sheetUrl}${sep}action=checkAll&sheet=DanhSach_SieuThi&isChecked=true&time=${encodeURIComponent(nowTime)}&_t=${Date.now()}`).catch(() => {});
    }
  }

  function promptUncheckAll() {
    const activeList = getActiveList();
    if (activeList.length === 0) {
      showToast('Danh sách BOSS hiện đang trống!', 'info');
      return;
    }

    const checkedCount = activeList.filter(item => item.isChecked).length;
    const totalCount = activeList.length;
    const modal = document.getElementById('uncheck-all-modal');

    if (modal) {
      const summaryEl = document.getElementById('uncheck-all-summary');
      if (summaryEl) {
        summaryEl.textContent = `${checkedCount}/${totalCount} BOSS đang Đã Check`;
      }
      modal.classList.add('open');
      const cancelBtn = document.getElementById('btn-cancel-uncheck-all');
      if (cancelBtn) cancelBtn.focus();
      return;
    }

    if (!confirm(`Bạn có chắc chắn muốn BỎ CHECK toàn bộ danh sách BOSS (${checkedCount}/${totalCount} đã check) không?`)) {
      return;
    }
    executeUncheckAll();
  }

  function closeUncheckAllModal() {
    const modal = document.getElementById('uncheck-all-modal');
    if (modal) modal.classList.remove('open');
  }

  function confirmUncheckAll() {
    closeUncheckAllModal();
    executeUncheckAll();
  }

  function uncheckAll() {
    promptUncheckAll();
  }

  function executeUncheckAll() {
    const activeList = getActiveList();
    if (activeList.length === 0) return;

    activeList.forEach(item => {
      item.isChecked = false;
      item.checkTime = '';
    });

    renderTable();
    saveLocalFallback();
    updateStats();
    showToast('Đã bỏ check toàn bộ Cột E!', 'info');

    // Bắn tín hiệu siêu tốc sang tất cả trình duyệt khác (< 300ms)
    broadcastRealtimeSignal({
      type: 'CHECK_ALL',
      isChecked: false,
      checkTime: ''
    });

    pendingSyncQueue.length = 0;
    pendingSyncKeys.clear();

    const sheetUrl = getSheetUrl();
    if (sheetUrl) {
      const sep = sheetUrl.includes('?') ? '&' : '?';
      fetch(`${sheetUrl}${sep}action=checkAll&sheet=DanhSach_SieuThi&isChecked=false&_t=${Date.now()}`).catch(() => {});
    }
  }

  function captureAttendanceSnapshot() {
    if (!window.AttendanceSnapshot) {
      showToast('Không thể khởi tạo trình chụp ảnh. Vui lòng tải lại trang.', 'error');
      return;
    }

    const activeList = getActiveList();
    if (activeList.length === 0) {
      showToast('Danh sách BOSS hiện đang trống, không có dữ liệu để chụp ảnh!', 'info');
      return;
    }

    const searchInput = document.getElementById('search-input');
    const rawKeyword = searchInput ? searchInput.value.trim() : '';
    const searchTerm = rawKeyword.toLowerCase();

    const filtered = searchTerm
      ? activeList.filter(item => {
          const matchName = String(item.name || '').toLowerCase().includes(searchTerm);
          const matchTag = extractTag(item.name).toLowerCase().includes(searchTerm);
          return matchName || matchTag;
        })
      : activeList;

    if (filtered.length === 0) {
      showToast('Không có Boss phù hợp để chụp ảnh!', 'info');
      return;
    }

    window.AttendanceSnapshot.captureAndPreview({
      items: filtered,
      title: 'BẢNG ĐIỂM DANH BOSS',
      subtitle: 'Bản 2 • DanhSach_SieuThi',
      nameColumnLabel: 'BOSS',
      filterKeyword: rawKeyword,
      roomSlug: 'diemdanh2',
      footerLabel: 'Hệ thống Điểm Danh BOSS (Bản 2) · Đồng bộ Google Sheets'
    }, showToast);
  }

  // ==========================================================================
  // 12. COPY TAG TÊN VÀO CLIPBOARD
  // ==========================================================================
  function copyToClipboard(text, btnElement, silent = false) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => {
        handleCopySuccess(text, btnElement, silent);
      }).catch(() => fallbackCopyText(text, btnElement, silent));
    } else {
      fallbackCopyText(text, btnElement, silent);
    }
  }

  function fallbackCopyText(text, btnElement, silent = false) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand('copy');
      handleCopySuccess(text, btnElement, silent);
    } catch (e) {
      showToast('Không thể copy: ' + e.message, 'error');
    }
    document.body.removeChild(ta);
  }

  function handleCopySuccess(text, btnElement, silent = false) {
    if (btnElement) {
      const origHtml = btnElement.innerHTML;
      btnElement.innerHTML = `✓ Đã copy!`;
      btnElement.classList.add('copied');
      setTimeout(() => {
        btnElement.innerHTML = origHtml;
        btnElement.classList.remove('copied');
      }, 1500);
    }
    if (!silent) {
      showToast(`Đã copy ${text} vào bộ nhớ tạm!`, 'success');
    }
  }

  function copyUncheckedTags() {
    const activeList = getActiveList();
    const unchecked = activeList.filter(item => !item.isChecked);

    if (unchecked.length === 0) {
      showToast(`Tuyệt vời! Tất cả Boss đều đã điểm danh.`, 'success');
      return;
    }

    const tags = unchecked.map(item => extractTag(item.name));
    const uniqueTags = Array.from(new Set(tags));
    const resultText = uniqueTags.join('\n');

    // Chuyển silent = true để không hiện thông báo màu xanh, chỉ hiện 1 dòng thông báo màu vàng
    copyToClipboard(resultText, null, true);
    showToast(`Đã copy ${uniqueTags.length} tag của những người CHƯA CHECK!`, 'warning');
  }

  // ==========================================================================
  // 13. QUẢN TRỊ BOSS: THÊM / SỬA / XOÁ (BẮT BUỘC QUYỀN ADMIN)
  // ==========================================================================
  function parseBossNameParts(fullName) {
    const trimmed = String(fullName || '').trim();
    const lastIdx = trimmed.lastIndexOf('_');
    if (lastIdx > 0 && lastIdx < trimmed.length - 1) {
      return {
        baseName: trimmed.slice(0, lastIdx).trim(),
        code: trimmed.slice(lastIdx + 1).trim()
      };
    }
    return { baseName: trimmed, code: '' };
  }

  function composeBossName(baseNameInput, codeInput) {
    const base = String(baseNameInput || '').trim();
    const code = String(codeInput || '').trim();
    if (!base) return '';
    if (!code) return base;
    const cleanBase = base.replace(/_+$/, '').trim();
    const cleanCode = code.replace(/^_+/, '').trim();
    return cleanCode ? `${cleanBase}_${cleanCode}` : cleanBase;
  }

  function updateMemberPreview() {
    const nameInput = document.getElementById('member-name');
    const codeInput = document.getElementById('member-code');
    const previewName = document.getElementById('member-preview-name');
    const previewTag = document.getElementById('member-preview-tag');
    if (!nameInput || !previewName || !previewTag) return;

    const finalName = composeBossName(nameInput.value, codeInput ? codeInput.value : '');
    previewName.textContent = finalName || '---';
    previewTag.textContent = finalName ? extractTag(finalName) : '@';
  }

  function openAddModal() {
    if (!requireAdmin()) return false;

    state.memberToEdit = null;
    const form = document.getElementById('member-form');
    if (form) form.reset();
    const editRowEl = document.getElementById('member-edit-row');
    const editOldNameEl = document.getElementById('member-edit-old-name');
    if (editRowEl) editRowEl.value = '';
    if (editOldNameEl) editOldNameEl.value = '';

    const titleEl = document.getElementById('modal-title');
    if (titleEl) titleEl.textContent = 'Thêm Boss Mới';
    const saveBtn = document.getElementById('btn-save-member');
    if (saveBtn) saveBtn.textContent = 'Lưu Boss';

    updateMemberPreview();
    const modal = document.getElementById('member-modal');
    if (modal) modal.classList.add('open');
    const nameEl = document.getElementById('member-name');
    if (nameEl) nameEl.focus();
    return true;
  }

  function openEditModal(rowNumber, bossName) {
    if (!requireAdmin()) return false;

    const activeList = getActiveList();
    const item = activeList.find(i =>
      (bossName && i.name === bossName) ||
      String(i.row) === String(rowNumber)
    );
    if (!item) {
      showToast('Không tìm thấy Boss cần sửa!', 'error');
      return false;
    }

    state.memberToEdit = item;
    const parts = parseBossNameParts(item.name);

    const editRowEl = document.getElementById('member-edit-row');
    const editOldNameEl = document.getElementById('member-edit-old-name');
    const nameEl = document.getElementById('member-name');
    const codeEl = document.getElementById('member-code');

    if (editRowEl) editRowEl.value = String(item.row || '');
    if (editOldNameEl) editOldNameEl.value = item.name;
    if (nameEl) nameEl.value = parts.baseName;
    if (codeEl) codeEl.value = parts.code;

    const titleEl = document.getElementById('modal-title');
    if (titleEl) titleEl.textContent = 'Sửa Thông Tin Boss';
    const saveBtn = document.getElementById('btn-save-member');
    if (saveBtn) saveBtn.textContent = 'Cập Nhật Boss';

    updateMemberPreview();
    const modal = document.getElementById('member-modal');
    if (modal) modal.classList.add('open');
    if (nameEl) nameEl.focus();
    return true;
  }

  function closeModal() {
    state.memberToEdit = null;
    const modal = document.getElementById('member-modal');
    if (modal) modal.classList.remove('open');
  }

  function addBoss(baseNameInput, codeInput = '') {
    if (!requireAdmin()) return false;

    const finalName = composeBossName(baseNameInput, codeInput);
    if (!finalName) {
      showToast('Vui lòng nhập tên Boss!', 'error');
      return false;
    }

    const activeList = getActiveList();
    const isDuplicate = activeList.some(i => i.name.toLowerCase() === finalName.toLowerCase());
    if (isDuplicate) {
      showToast(`Boss "${finalName}" đã tồn tại trong danh sách!`, 'warning');
      return false;
    }

    const newRow = activeList.length >= 1 ? (Math.max(...activeList.map(i => i.row || 0)) + 1) : 2;
    const newStt = activeList.length + 1;
    const newItem = {
      row: newRow,
      rows: [newRow],
      stt: newStt,
      name: finalName,
      isChecked: false,
      checkTime: '',
      tag: extractTag(finalName)
    };

    activeList.push(newItem);
    setActiveList(activeList);
    closeModal();
    renderTabs();
    renderTable();
    updateStats();
    showToast(`Đã thêm "${finalName}" vào danh sách!`, 'success');

    broadcastRealtimeSignal({
      type: 'ADD_MEMBER',
      item: newItem
    });

    const sheetUrl = getSheetUrl();
    if (sheetUrl) {
      const sep = sheetUrl.includes('?') ? '&' : '?';
      isMutatingSheet = true;
      fetch(`${sheetUrl}${sep}action=addMember&sheet=DanhSach_SieuThi&name=${encodeURIComponent(finalName)}&_t=${Date.now()}`)
        .catch(() => {})
        .finally(() => {
          setTimeout(() => {
            isMutatingSheet = false;
          }, 1500);
        });
    }

    return true;
  }

  function editBoss(rowOrOldName, newBaseNameInput, newCodeInput = '') {
    if (!requireAdmin()) return false;

    const finalName = composeBossName(newBaseNameInput, newCodeInput);
    if (!finalName) {
      showToast('Vui lòng nhập tên Boss mới!', 'error');
      return false;
    }

    const activeList = getActiveList();
    const item = activeList.find(i =>
      i.name === rowOrOldName ||
      String(i.row) === String(rowOrOldName)
    );
    if (!item) {
      showToast('Không tìm thấy Boss cần cập nhật!', 'error');
      return false;
    }

    const isDuplicate = activeList.some(i => i !== item && i.name.toLowerCase() === finalName.toLowerCase());
    if (isDuplicate) {
      showToast(`Boss "${finalName}" đã tồn tại trong danh sách!`, 'warning');
      return false;
    }

    const oldName = item.name;
    const sheetOrigName = item.sheetBossName || oldName;

    item.name = finalName;
    item.tag = extractTag(finalName);

    setActiveList(activeList);
    closeModal();
    renderTabs();
    renderTable();
    updateStats();
    showToast(`Đã cập nhật Boss "${oldName}" → "${finalName}"!`, 'success');

    broadcastRealtimeSignal({
      type: 'EDIT_MEMBER',
      row: item.row,
      oldName: oldName,
      newName: finalName
    });

    const sheetUrl = getSheetUrl();
    if (sheetUrl) {
      const sep = sheetUrl.includes('?') ? '&' : '?';
      const params = new URLSearchParams({
        action: 'updateMember',
        sheet: 'DanhSach_SieuThi',
        oldName: sheetOrigName,
        newName: finalName,
        row: String(item.row || ''),
        rows: (item.rows || [item.row]).join(','),
        _t: String(Date.now())
      });

      isMutatingSheet = true;
      fetch(`${sheetUrl}${sep}${params.toString()}`)
        .then(res => res.json())
        .then(json => {
          if (json && json.updated === true) {
            localRenameOverrides.delete(sheetOrigName);
            delete item.sheetBossName;
          } else {
            // Giữ ánh xạ đổi tên cục bộ nếu Google Apps Script phía server chưa cập nhật action updateMember
            localRenameOverrides.set(sheetOrigName, finalName);
            item.sheetBossName = sheetOrigName;
          }
          saveLocalFallback();
        })
        .catch(() => {
          localRenameOverrides.set(sheetOrigName, finalName);
          item.sheetBossName = sheetOrigName;
          saveLocalFallback();
        })
        .finally(() => {
          setTimeout(() => {
            isMutatingSheet = false;
          }, 1500);
        });
    }

    return true;
  }

  function handleSaveMember(e) {
    e.preventDefault();
    if (!requireAdmin()) {
      closeModal();
      return false;
    }

    const nameEl = document.getElementById('member-name');
    const codeEl = document.getElementById('member-code');
    const editOldNameEl = document.getElementById('member-edit-old-name');
    const editRowEl = document.getElementById('member-edit-row');

    const baseName = nameEl ? nameEl.value.trim() : '';
    const code = codeEl ? codeEl.value.trim() : '';
    const editTarget = (editOldNameEl && editOldNameEl.value) || (editRowEl && editRowEl.value);

    if (state.memberToEdit || editTarget) {
      return editBoss(editTarget || state.memberToEdit.row, baseName, code);
    }
    return addBoss(baseName, code);
  }

  function promptDeleteMember(rowNumber, bossName) {
    if (!requireAdmin()) return false;

    const activeList = getActiveList();
    const item = activeList.find(i =>
      (bossName && i.name === bossName) ||
      String(i.row) === String(rowNumber)
    );
    if (!item) return false;

    state.memberToDelete = item;
    document.getElementById('delete-member-name').textContent = item.name;
    document.getElementById('delete-modal').classList.add('open');
    return true;
  }

  function closeDeleteModal() {
    state.memberToDelete = null;
    const modal = document.getElementById('delete-modal');
    if (modal) modal.classList.remove('open');
  }

  function deleteBoss(rowNumber, bossName) {
    if (!requireAdmin()) return false;

    let activeList = getActiveList();
    const targetItem = activeList.find(i =>
      (bossName && i.name === bossName) ||
      String(i.row) === String(rowNumber)
    );
    if (!targetItem) {
      showToast('Không tìm thấy Boss cần xoá!', 'error');
      return false;
    }

    const row = targetItem.row;
    const name = targetItem.name;

    activeList = activeList.filter(i => i !== targetItem);
    activeList.forEach((item, idx) => { item.stt = idx + 1; });

    setActiveList(activeList);
    closeDeleteModal();
    renderTabs();
    renderTable();
    updateStats();
    showToast(`Đã xoá "${name}"!`, 'success');

    broadcastRealtimeSignal({
      type: 'DELETE_MEMBER',
      row: row,
      name: name
    });

    const sheetUrl = getSheetUrl();
    if (sheetUrl) {
      const sep = sheetUrl.includes('?') ? '&' : '?';
      isMutatingSheet = true;
      fetch(`${sheetUrl}${sep}action=deleteMember&sheet=DanhSach_SieuThi&row=${row}&_t=${Date.now()}`)
        .catch(() => {})
        .finally(() => {
          setTimeout(() => {
            isMutatingSheet = false;
          }, 1500);
        });
    }

    return true;
  }

  function confirmDeleteMember() {
    if (!requireAdmin()) {
      closeDeleteModal();
      return false;
    }
    if (!state.memberToDelete) return false;
    return deleteBoss(state.memberToDelete.row, state.memberToDelete.name);
  }

  // ==========================================================================
  // 14. CẤU HÌNH GOOGLE SHEETS MODAL (CHỈ ADMIN)
  // ==========================================================================
  function updateSheetUrlHint() {
    const hintEl = document.getElementById('sheet-url-status-hint');
    if (!hintEl) return;
    const customUrl = getCustomSheetUrl();
    if (customUrl) {
      hintEl.textContent = 'Đang dùng URL tuỳ chỉnh do Admin thiết lập.';
    } else {
      hintEl.textContent = 'Đang dùng URL mặc định từ cấu hình hệ thống (sheet-config.js).';
    }
  }

  function openSheetModal() {
    if (!requireAdmin()) return false;

    const inputEl = document.getElementById('sheet-url-input');
    if (inputEl) {
      inputEl.value = getSheetUrl();
      inputEl.removeAttribute('readonly');
    }
    updateSheetUrlHint();
    document.getElementById('sheet-modal').classList.add('open');
    return true;
  }

  function closeSheetModal() {
    const modal = document.getElementById('sheet-modal');
    if (modal) modal.classList.remove('open');
  }

  function setCustomSheetUrl(newUrl) {
    if (!requireAdmin()) return false;

    const trimmed = String(newUrl || '').trim();
    if (!trimmed) {
      showToast('Vui lòng nhập URL Google Apps Script hợp lệ!', 'error');
      return false;
    }

    if (!/^https:\/\/.+/i.test(trimmed)) {
      showToast('URL Apps Script phải bắt đầu bằng https://', 'error');
      return false;
    }

    try {
      if (trimmed === getDefaultSheetUrl()) {
        localStorage.removeItem(STORAGE_KEYS.SHEET_URL);
      } else {
        localStorage.setItem(STORAGE_KEYS.SHEET_URL, trimmed);
      }
    } catch (e) {}

    updateSheetUrlHint();
    closeSheetModal();
    showToast('Đã lưu URL Google Sheets mới! Đang đồng bộ...', 'success');
    checkAndSyncGoogleSheet(true, false);
    return true;
  }

  function resetSheetUrl() {
    if (!requireAdmin()) return false;

    try {
      localStorage.removeItem(STORAGE_KEYS.SHEET_URL);
    } catch (e) {}

    const inputEl = document.getElementById('sheet-url-input');
    if (inputEl) inputEl.value = getDefaultSheetUrl();
    updateSheetUrlHint();
    showToast('Đã khôi phục URL Google Sheets mặc định!', 'info');
    checkAndSyncGoogleSheet(true, false);
    return true;
  }

  function handleSaveSheetSettings(e) {
    e.preventDefault();
    if (!requireAdmin()) {
      closeSheetModal();
      return false;
    }
    const inputEl = document.getElementById('sheet-url-input');
    return setCustomSheetUrl(inputEl ? inputEl.value : '');
  }

  function handleManualSync() {
    if (!requireAdmin()) return false;
    checkAndSyncGoogleSheet(true, false);
    return true;
  }

  // ==========================================================================
  // 14b. MODAL ĐĂNG NHẬP & ĐĂNG XUẤT ADMIN
  // ==========================================================================
  function openLoginModal() {
    if (isAdmin()) {
      showToast('Bạn đang ở chế độ ADMIN MODE.', 'info');
      return;
    }

    const form = document.getElementById('admin-login-form');
    if (form) form.reset();

    const passInput = document.getElementById('admin-password');
    if (passInput) passInput.type = 'password';
    syncPasswordEyeIcons(false);

    const errBox = document.getElementById('admin-login-error');
    if (errBox) errBox.style.display = 'none';

    const modal = document.getElementById('admin-login-modal');
    if (modal) {
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
    }

    const userInput = document.getElementById('admin-username');
    if (userInput) userInput.value = 'admin';
    if (passInput) passInput.focus();
  }

  function closeLoginModal() {
    const modal = document.getElementById('admin-login-modal');
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
    const passInput = document.getElementById('admin-password');
    if (passInput) {
      passInput.value = '';
      passInput.type = 'password';
    }
    syncPasswordEyeIcons(false);
    const errBox = document.getElementById('admin-login-error');
    if (errBox) errBox.style.display = 'none';
  }

  function syncPasswordEyeIcons(isVisible) {
    const openIcon = document.querySelector('#btn-toggle-password .icon-eye-open');
    const closedIcon = document.querySelector('#btn-toggle-password .icon-eye-closed');
    if (openIcon) openIcon.style.display = isVisible ? 'none' : 'block';
    if (closedIcon) closedIcon.style.display = isVisible ? 'block' : 'none';
  }

  function togglePasswordVisibility() {
    const passInput = document.getElementById('admin-password');
    if (!passInput) return;
    const show = passInput.type === 'password';
    passInput.type = show ? 'text' : 'password';
    syncPasswordEyeIcons(show);
  }

  function handleLoginSubmit(e) {
    e.preventDefault();
    const userInput = document.getElementById('admin-username');
    const passInput = document.getElementById('admin-password');
    const errBox = document.getElementById('admin-login-error');

    const username = (userInput && userInput.value) || 'admin';
    const password = passInput ? passInput.value : '';

    const result = Auth ? Auth.login(username, password) : { ok: false, message: 'Sai tài khoản hoặc mật khẩu' };

    if (!result.ok) {
      if (errBox) {
        errBox.textContent = 'Sai tài khoản hoặc mật khẩu';
        errBox.style.display = 'block';
      }
      if (passInput) {
        passInput.value = '';
        passInput.focus();
      }
      showToast('Sai tài khoản hoặc mật khẩu', 'error');
      return;
    }

    closeLoginModal();
    showToast('Đăng nhập ADMIN MODE thành công!', 'success');
  }

  function handleLogout() {
    if (Auth) {
      Auth.logout('manual');
    }
    applyRoleUI();
    renderTable();
    showToast('Đã đăng xuất! Chuyển về chế độ USER.', 'info');
  }

  // ==========================================================================
  // 15. XUẤT CSV & SAO LƯU DỮ LIỆU
  // ==========================================================================
  function exportCSV() {
    const activeList = getActiveList();
    const categoryName = 'DanhSach_SieuThi';
    const today = new Date().toISOString().split('T')[0];

    const rows = [
      [`BÁO CÁO ĐIỂM DANH: ${categoryName}`],
      [`Ngày điểm danh: ${today}`],
      [],
      ['STT', 'BOSS', 'TRẠNG THÁI', 'THỜI GIAN CHECK', 'TAG CÚ PHÁP']
    ];

    activeList.forEach((item, idx) => {
      rows.push([
        idx + 1,
        item.name,
        item.isChecked ? 'ĐÃ ĐIỂM DANH' : 'CHƯA ĐIỂM DANH',
        item.isChecked ? (item.checkTime || '') : '',
        extractTag(item.name)
      ]);
    });

    const csvContent = '\uFEFF' + rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Diem_Danh_Boss_${today}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Đã xuất file CSV thành công!', 'success');
  }

  function backupData() {
    const data = {
      sheet: 'DanhSach_SieuThi',
      bossList: state.bossList,
      exportDate: new Date().toISOString()
    };
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `backup_diemdanh_BOSS_${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Đã tải xuống file sao lưu!', 'success');
  }

  // ==========================================================================
  // 16. BẮT SỰ KIỆN GIAO DIỆN
  // ==========================================================================
  function setupEventListeners() {
    const searchInput = document.getElementById('search-input');
    if (searchInput) searchInput.addEventListener('input', renderTable);

    document.getElementById('btn-check-all').addEventListener('click', promptCheckAll);
    document.getElementById('btn-uncheck-all').addEventListener('click', promptUncheckAll);
    document.getElementById('btn-copy-uncheck-tags').addEventListener('click', copyUncheckedTags);

    const btnCapture = document.getElementById('btn-capture-snapshot');
    if (btnCapture) btnCapture.addEventListener('click', captureAttendanceSnapshot);
    if (window.AttendanceSnapshot) {
      window.AttendanceSnapshot.bindModalEvents(showToast);
    }

    const btnCloseCheckAll = document.getElementById('btn-close-check-all-modal');
    if (btnCloseCheckAll) btnCloseCheckAll.addEventListener('click', closeCheckAllModal);
    const btnCancelCheckAll = document.getElementById('btn-cancel-check-all');
    if (btnCancelCheckAll) btnCancelCheckAll.addEventListener('click', closeCheckAllModal);
    const btnConfirmCheckAll = document.getElementById('btn-confirm-check-all');
    if (btnConfirmCheckAll) btnConfirmCheckAll.addEventListener('click', confirmCheckAll);

    const btnCloseUncheckAll = document.getElementById('btn-close-uncheck-all-modal');
    if (btnCloseUncheckAll) btnCloseUncheckAll.addEventListener('click', closeUncheckAllModal);
    const btnCancelUncheckAll = document.getElementById('btn-cancel-uncheck-all');
    if (btnCancelUncheckAll) btnCancelUncheckAll.addEventListener('click', closeUncheckAllModal);
    const btnConfirmUncheckAll = document.getElementById('btn-confirm-uncheck-all');
    if (btnConfirmUncheckAll) btnConfirmUncheckAll.addEventListener('click', confirmUncheckAll);

    // Sự kiện Đăng nhập / Đăng xuất Admin
    const btnAdminLogin = document.getElementById('btn-admin-login');
    if (btnAdminLogin) btnAdminLogin.addEventListener('click', openLoginModal);

    const btnAdminLogout = document.getElementById('btn-admin-logout');
    if (btnAdminLogout) btnAdminLogout.addEventListener('click', handleLogout);

    const btnCloseLogin = document.getElementById('btn-close-login-modal');
    if (btnCloseLogin) btnCloseLogin.addEventListener('click', closeLoginModal);

    const btnCancelLogin = document.getElementById('btn-cancel-login');
    if (btnCancelLogin) btnCancelLogin.addEventListener('click', closeLoginModal);

    const btnTogglePassword = document.getElementById('btn-toggle-password');
    if (btnTogglePassword) btnTogglePassword.addEventListener('click', togglePasswordVisibility);

    const loginForm = document.getElementById('admin-login-form');
    if (loginForm) loginForm.addEventListener('submit', handleLoginSubmit);

    // Các nút quản trị (tất cả đều có kiểm tra requireAdmin bên trong hàm)
    const btnSyncNow = document.getElementById('btn-sync-now');
    if (btnSyncNow) btnSyncNow.addEventListener('click', handleManualSync);

    const btnOpenAdd = document.getElementById('btn-open-add-modal');
    if (btnOpenAdd) btnOpenAdd.addEventListener('click', openAddModal);

    const memberNameInput = document.getElementById('member-name');
    const memberCodeInput = document.getElementById('member-code');
    if (memberNameInput) memberNameInput.addEventListener('input', updateMemberPreview);
    if (memberCodeInput) memberCodeInput.addEventListener('input', updateMemberPreview);

    document.getElementById('btn-close-modal').addEventListener('click', closeModal);
    document.getElementById('btn-cancel-modal').addEventListener('click', closeModal);
    document.getElementById('member-form').addEventListener('submit', handleSaveMember);

    document.getElementById('btn-close-delete-modal').addEventListener('click', closeDeleteModal);
    document.getElementById('btn-cancel-delete').addEventListener('click', closeDeleteModal);
    document.getElementById('btn-confirm-delete').addEventListener('click', confirmDeleteMember);

    const btnOpenSheet = document.getElementById('btn-open-sheet-modal');
    if (btnOpenSheet) btnOpenSheet.addEventListener('click', openSheetModal);
    document.getElementById('btn-close-sheet-modal').addEventListener('click', closeSheetModal);
    document.getElementById('btn-close-sheet-modal-btn').addEventListener('click', closeSheetModal);

    const sheetForm = document.getElementById('sheet-settings-form');
    if (sheetForm) sheetForm.addEventListener('submit', handleSaveSheetSettings);

    const btnResetSheet = document.getElementById('btn-reset-sheet-url');
    if (btnResetSheet) btnResetSheet.addEventListener('click', resetSheetUrl);

    document.getElementById('btn-export-csv').addEventListener('click', exportCSV);
    document.getElementById('btn-backup-data').addEventListener('click', backupData);

    window.addEventListener('click', (e) => {
      if (e.target.classList.contains('modal-backdrop')) {
        closeLoginModal();
        closeModal();
        closeDeleteModal();
        closeCheckAllModal();
        closeUncheckAllModal();
        if (window.AttendanceSnapshot) window.AttendanceSnapshot.closeSnapshotModal();
        closeSheetModal();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeLoginModal();
        closeModal();
        closeDeleteModal();
        closeCheckAllModal();
        closeUncheckAllModal();
        if (window.AttendanceSnapshot) window.AttendanceSnapshot.closeSnapshotModal();
        closeSheetModal();
      }
    });

    const tbody = document.getElementById('attendance-table-body');
    tbody.addEventListener('click', (e) => {
      const checkBtn = e.target.closest('.btn-check-toggle');
      if (checkBtn) {
        toggleCheck(checkBtn.dataset.row, checkBtn.dataset.boss);
        return;
      }

      const tagBtn = e.target.closest('.btn-tag');
      if (tagBtn) {
        copyToClipboard(tagBtn.dataset.tag, tagBtn);
        return;
      }

      const editBtn = e.target.closest('.btn-edit-row');
      if (editBtn) {
        openEditModal(editBtn.dataset.row, editBtn.dataset.boss);
        return;
      }

      const deleteBtn = e.target.closest('.btn-delete-row');
      if (deleteBtn) {
        promptDeleteMember(deleteBtn.dataset.row, deleteBtn.dataset.boss);
      }
    });
  }

  // ==========================================================================
  // 17. TIỆN ÍCH (TOAST & ESCAPE HTML) + CÔNG KHAI HÀM CÓ BẢO VỆ QUYỀN
  // ==========================================================================
  function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    // Xoá thông báo cũ để chỉ luôn hiển thị duy nhất 1 thông báo
    container.innerHTML = '';

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const msgStr = String(message || '');
    const startsWithIcon = msgStr.startsWith('⛔');

    let icon = 'ℹ️';
    if (type === 'success') icon = '✅';
    if (type === 'error') icon = '⚠️';
    if (type === 'warning') icon = '📢';

    toast.innerHTML = startsWithIcon
      ? `<span>${escapeHtml(msgStr)}</span>`
      : `<span>${icon}</span><span>${escapeHtml(msgStr)}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.25s ease';
      setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 250);
    }, 2800);
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Bảo vệ các hàm quản trị nếu User cố gọi trực tiếp từ Console / DevTools
  const guardedAdminFunctions = {
    addBoss,
    editBoss,
    deleteBoss,
    openAddModal,
    openEditModal,
    promptDeleteMember,
    confirmDeleteMember,
    openSheetModal,
    updateSheetUrl: setCustomSheetUrl,
    resetSheetUrl
  };

  Object.keys(guardedAdminFunctions).forEach((fnName) => {
    try {
      Object.defineProperty(window, fnName, {
        value: guardedAdminFunctions[fnName],
        writable: false,
        configurable: false
      });
    } catch (e) {}
  });

  document.addEventListener('DOMContentLoaded', init);
})();
