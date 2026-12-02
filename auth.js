/**
 * ============================================================================
 * HỆ THỐNG PHÂN QUYỀN TẬP TRUNG ADMIN / USER (auth.js)
 * - Quản lý 2 cấp độ quyền: USER (mặc định) và ADMIN.
 * - Xác thực bằng mã băm SHA-256 (không lưu mật khẩu plaintext).
 * - Duy trì phiên đăng nhập có thời hạn (TTL) & chữ ký kiểm tra toàn vẹn.
 * - Tự động đăng xuất khi hết hạn & đồng bộ trạng thái giữa các tab.
 * ============================================================================
 */

(function () {
  'use strict';

  const ROLES = Object.freeze({
    USER: 'USER',
    ADMIN: 'ADMIN'
  });

  const SESSION_STORAGE_KEY = 'DD2_ADMIN_SESSION_V1';
  const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // Phiên Admin có hiệu lực 4 giờ
  const SESSION_CHECK_INTERVAL_MS = 15000;   // Kiểm tra hết hạn mỗi 15 giây

  const CRED_SALT = 'DD2_BOSS_AUTH_2026_V1';
  const EXPECTED_CRED_HASH = '69bc139cf8292c12b5b6265e219da13b6a9378eeb21cccee7b60052bad08de2f';
  const SESSION_SIGN_SECRET = 'DD2_SESSION_INTEGRITY_2026_V1';
  const DENIED_MESSAGE = '⛔ Bạn không có quyền thực hiện thao tác này!';

  let currentRole = ROLES.USER;
  let currentSession = null;
  const listeners = new Set();

  // ==========================================================================
  // 1. PURE-JS SHA-256 (HOẠT ĐỘNG MỌI MÔI TRƯỜNG: HTTPS / HTTP / LOCAL)
  // ==========================================================================
  function sha256(input) {
    const utf8 = unescape(encodeURIComponent(String(input)));
    const words = [];
    const bitLen = utf8.length * 8;

    for (let i = 0; i < utf8.length; i++) {
      words[i >> 2] |= (utf8.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
    }
    words[bitLen >> 5] |= 0x80 << (24 - (bitLen % 32));
    words[(((bitLen + 64) >> 9) << 4) + 15] = bitLen;

    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];

    const H = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];

    const W = new Array(64);

    function rightRotate(val, amount) {
      return (val >>> amount) | (val << (32 - amount));
    }

    for (let i = 0; i < words.length; i += 16) {
      for (let t = 0; t < 16; t++) {
        W[t] = words[i + t] | 0;
      }
      for (let t = 16; t < 64; t++) {
        const s0 = rightRotate(W[t - 15], 7) ^ rightRotate(W[t - 15], 18) ^ (W[t - 15] >>> 3);
        const s1 = rightRotate(W[t - 2], 17) ^ rightRotate(W[t - 2], 19) ^ (W[t - 2] >>> 10);
        W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
      }

      let a = H[0], b = H[1], c = H[2], d = H[3];
      let e = H[4], f = H[5], g = H[6], h = H[7];

      for (let t = 0; t < 64; t++) {
        const S1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[t] + W[t]) | 0;
        const S0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) | 0;

        h = g;
        g = f;
        f = e;
        e = (d + temp1) | 0;
        d = c;
        c = b;
        b = a;
        a = (temp1 + temp2) | 0;
      }

      H[0] = (H[0] + a) | 0;
      H[1] = (H[1] + b) | 0;
      H[2] = (H[2] + c) | 0;
      H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0;
      H[5] = (H[5] + f) | 0;
      H[6] = (H[6] + g) | 0;
      H[7] = (H[7] + h) | 0;
    }

    return H.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
  }

  function generateNonce() {
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      const arr = new Uint8Array(12);
      window.crypto.getRandomValues(arr);
      return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
    }
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function signSessionPayload(payload) {
    const raw = `${payload.username}|${payload.role}|${payload.issuedAt}|${payload.expiresAt}|${payload.nonce}|${SESSION_SIGN_SECRET}`;
    return sha256(raw);
  }

  // ==========================================================================
  // 2. QUẢN LÝ SESSION (CÓ CHỮ KÝ & HẾT HẠN TỰ ĐỘNG)
  // ==========================================================================
  function isValidSessionObject(obj) {
    if (!obj || typeof obj !== 'object') return false;
    if (obj.role !== ROLES.ADMIN || typeof obj.username !== 'string') return false;
    if (typeof obj.issuedAt !== 'number' || typeof obj.expiresAt !== 'number') return false;
    if (typeof obj.nonce !== 'string' || typeof obj.sig !== 'string') return false;
    if (obj.expiresAt <= obj.issuedAt) return false;
    if (obj.expiresAt - obj.issuedAt > SESSION_TTL_MS + 60000) return false;
    if (Date.now() >= obj.expiresAt) return false;

    const expectedSig = signSessionPayload(obj);
    return obj.sig === expectedSig;
  }

  function clearStoredSession() {
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch (e) {}
  }

  function saveStoredSession(sessionObj) {
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(sessionObj));
    } catch (e) {}
  }

  function restoreSessionFromStorage() {
    try {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) {
        currentRole = ROLES.USER;
        currentSession = null;
        return false;
      }
      const parsed = JSON.parse(raw);
      if (isValidSessionObject(parsed)) {
        currentRole = ROLES.ADMIN;
        currentSession = parsed;
        return true;
      } else {
        clearStoredSession();
        currentRole = ROLES.USER;
        currentSession = null;
        return false;
      }
    } catch (e) {
      clearStoredSession();
      currentRole = ROLES.USER;
      currentSession = null;
      return false;
    }
  }

  function notifyListeners(reason) {
    listeners.forEach(fn => {
      try {
        fn(currentRole, reason);
      } catch (err) {
        console.warn('Lỗi callback phân quyền:', err);
      }
    });
  }

  function showDeniedToast() {
    const container = document.getElementById('toast-container');
    if (!container) return;

    container.innerHTML = '';
    const toast = document.createElement('div');
    toast.className = 'toast error';
    toast.innerHTML = `<span>${DENIED_MESSAGE}</span>`;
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

  function checkSessionExpiry() {
    if (currentRole !== ROLES.ADMIN) return;
    if (!currentSession || !isValidSessionObject(currentSession)) {
      clearStoredSession();
      currentRole = ROLES.USER;
      currentSession = null;
      notifyListeners('expired');
    }
  }

  // ==========================================================================
  // 3. CÁC HÀM PHÂN QUYỀN CÔNG KHAI (TRUNG TÂM)
  // ==========================================================================
  function getRole() {
    checkSessionExpiry();
    return currentRole;
  }

  function isAdmin() {
    checkSessionExpiry();
    return currentRole === ROLES.ADMIN && isValidSessionObject(currentSession);
  }

  function requireAdmin() {
    if (isAdmin()) {
      return true;
    }
    showDeniedToast();
    return false;
  }

  function login(username, password) {
    const cleanUser = String(username || '').trim();
    const rawPass = String(password || '');

    if (!cleanUser || !rawPass) {
      return { ok: false, message: 'Sai tài khoản hoặc mật khẩu' };
    }

    const computedHash = sha256(`${cleanUser}:${rawPass}:${CRED_SALT}`);
    if (computedHash !== EXPECTED_CRED_HASH) {
      return { ok: false, message: 'Sai tài khoản hoặc mật khẩu' };
    }

    const now = Date.now();
    const sessionObj = {
      role: ROLES.ADMIN,
      username: cleanUser,
      issuedAt: now,
      expiresAt: now + SESSION_TTL_MS,
      nonce: generateNonce()
    };
    sessionObj.sig = signSessionPayload(sessionObj);

    currentRole = ROLES.ADMIN;
    currentSession = sessionObj;
    saveStoredSession(sessionObj);
    notifyListeners('login');

    return { ok: true, role: ROLES.ADMIN, username: cleanUser };
  }

  function logout(reason = 'manual') {
    const wasAdmin = currentRole === ROLES.ADMIN;
    clearStoredSession();
    currentRole = ROLES.USER;
    currentSession = null;
    if (wasAdmin || reason === 'manual') {
      notifyListeners(reason);
    }
  }

  function getSessionInfo() {
    if (!isAdmin() || !currentSession) {
      return Object.freeze({
        role: ROLES.USER,
        username: null,
        expiresAt: null,
        remainingMs: 0
      });
    }
    return Object.freeze({
      role: ROLES.ADMIN,
      username: currentSession.username,
      expiresAt: currentSession.expiresAt,
      remainingMs: Math.max(0, currentSession.expiresAt - Date.now())
    });
  }

  function onChange(callback) {
    if (typeof callback === 'function') {
      listeners.add(callback);
    }
    return () => listeners.delete(callback);
  }

  // Khôi phục session ngay khi tải script
  restoreSessionFromStorage();

  // Tự động kiểm tra hết hạn định kỳ
  setInterval(checkSessionExpiry, SESSION_CHECK_INTERVAL_MS);

  // Đồng bộ trạng thái đăng nhập / đăng xuất giữa các tab
  window.addEventListener('storage', (e) => {
    if (e.key === SESSION_STORAGE_KEY) {
      const prevRole = currentRole;
      restoreSessionFromStorage();
      if (prevRole !== currentRole) {
        notifyListeners(currentRole === ROLES.ADMIN ? 'sync-login' : 'sync-logout');
      }
    }
  });

  // Đóng băng API và khóa thuộc tính toàn cục chống ghi đè từ Console/DevTools
  const AdminAuth = Object.freeze({
    ROLES,
    getRole,
    isAdmin,
    requireAdmin,
    login,
    logout,
    getSessionInfo,
    onChange
  });

  Object.defineProperty(window, 'AdminAuth', {
    value: AdminAuth,
    writable: false,
    configurable: false
  });

  Object.defineProperty(window, 'isAdmin', {
    value: isAdmin,
    writable: false,
    configurable: false
  });

  Object.defineProperty(window, 'requireAdmin', {
    value: requireAdmin,
    writable: false,
    configurable: false
  });
})();

