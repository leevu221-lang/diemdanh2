/**
 * BỘ CHỤP ẢNH BẢNG ĐIỂM DANH ĐỘ NÉT CAO (2x RETINA PNG)
 * Render trực tiếp bằng HTML5 Canvas — không phụ thuộc thư viện ngoài,
 * không cắt mất dòng khi danh sách dài, tương thích Safari iOS / Android / Zalo / Desktop.
 */
(function (global) {
  'use strict';

  const FONT_FAMILY = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function truncateText(ctx, text, maxWidth) {
    const str = String(text || '');
    if (ctx.measureText(str).width <= maxWidth) return str;
    let res = str;
    while (res.length > 1 && ctx.measureText(res + '…').width > maxWidth) {
      res = res.slice(0, -1);
    }
    return res + '…';
  }

  function slugifyFilePart(str) {
    return String(str || 'bang-chinh')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'bang_chinh';
  }

  function formatNowVN() {
    const now = new Date();
    const weekdays = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
    const dd = String(now.getDate()).padStart(2, '0');
    const mo = String(now.getMonth() + 1).padStart(2, '0');
    const yy = now.getFullYear();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    return {
      badge: `${weekdays[now.getDay()]}, ${dd}/${mo}/${yy} · ${hh}:${mm}`,
      footer: `${hh}:${mm}:${ss} · ${dd}/${mo}/${yy}`,
      fileStamp: `${yy}-${mo}-${dd}_${hh}${mm}`
    };
  }

  async function waitForFontsReady() {
    if (!document.fonts || !document.fonts.ready) return;
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 600))
      ]);
    } catch (e) {}
  }

  async function renderAttendanceTableToPng(options) {
    const items = Array.isArray(options && options.items) ? options.items : [];
    if (items.length === 0) {
      throw new Error('Không có dữ liệu trong bảng để chụp ảnh.');
    }

    await waitForFontsReady();

    const title = (options && options.title) || 'BẢNG ĐIỂM DANH BOSS';
    const subtitleBase = (options && options.subtitle) || 'Bảng Chính (Mặc định)';
    const filterKeyword = (options && options.filterKeyword) ? String(options.filterKeyword).trim() : '';
    const subtitle = filterKeyword ? `${subtitleBase}  ·  Lọc: "${filterKeyword}"` : subtitleBase;
    const nameColumnLabel = (options && options.nameColumnLabel) || 'BOSS';
    const roomSlug = slugifyFilePart((options && options.roomSlug) || subtitleBase);
    const footerLabel = (options && options.footerLabel) || 'Hệ thống Điểm Danh BOSS · Đồng bộ thời gian thực';
    const formatTimeFn = (options && typeof options.formatTime === 'function')
      ? options.formatTime
      : (t) => String(t || '').trim();

    const nowInfo = formatNowVN();
    const totalCount = items.length;
    const checkedCount = items.filter((item) => Boolean(item.isChecked)).length;
    const uncheckedCount = totalCount - checkedCount;
    const ratePct = totalCount > 0 ? Math.round((checkedCount / totalCount) * 100) : 0;

    // Bố cục kích thước chuẩn đọc nét trên Zalo / Mobile / Desktop
    const PADDING = 28;
    const CARD_W = 860;
    const WIDTH = CARD_W + PADDING * 2;
    const CARD_X = PADDING;

    const HEADER_H = 96;
    const STATS_H = 54;
    const THEAD_H = 44;
    const ROW_H = 50;
    const FOOTER_H = 40;

    const CARD_H = HEADER_H + STATS_H + THEAD_H + items.length * ROW_H;
    const HEIGHT = PADDING + CARD_H + FOOTER_H + 10;

    // Tự động điều chỉnh DPR nếu danh sách quá dài để không vượt giới hạn Canvas của Safari iOS (~16.7M px)
    const MAX_PIXELS = 15000000;
    const MAX_DIM = 15500;
    let scale = 2;
    if (WIDTH * HEIGHT * scale * scale > MAX_PIXELS) {
      scale = Math.sqrt(MAX_PIXELS / (WIDTH * HEIGHT));
    }
    if (HEIGHT * scale > MAX_DIM) {
      scale = Math.min(scale, MAX_DIM / HEIGHT);
    }
    scale = Math.max(1, Math.min(2, scale));

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(WIDTH * scale);
    canvas.height = Math.round(HEIGHT * scale);

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Trình duyệt không hỗ trợ tạo ảnh Canvas.');
    }

    ctx.scale(scale, scale);

    // 0. Nền tổng thể
    ctx.fillStyle = '#F3F6FB';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Khung thẻ bảng có bóng đổ nhẹ
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.08)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    drawRoundedRect(ctx, CARD_X, PADDING, CARD_W, CARD_H, 16);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();

    drawRoundedRect(ctx, CARD_X, PADDING, CARD_W, CARD_H, 16);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Clip nội dung bên trong bo góc thẻ
    ctx.save();
    drawRoundedRect(ctx, CARD_X, PADDING, CARD_W, CARD_H, 16);
    ctx.clip();

    // 1. HEADER XANH DƯƠNG #0756D9
    ctx.fillStyle = '#0756D9';
    ctx.fillRect(CARD_X, PADDING, CARD_W, HEADER_H);

    // Logo dấu check bên trái
    const logoX = CARD_X + 24;
    const logoY = PADDING + (HEADER_H - 44) / 2;
    drawRoundedRect(ctx, logoX, logoY, 44, 44, 12);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    ctx.strokeStyle = '#0756D9';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(logoX + 13, logoY + 23);
    ctx.lineTo(logoX + 19.5, logoY + 29.5);
    ctx.lineTo(logoX + 31.5, logoY + 15.5);
    ctx.stroke();

    // Badge ngày giờ góc phải Header
    ctx.font = `600 13px ${FONT_FAMILY}`;
    const badgeW = Math.min(290, ctx.measureText(nowInfo.badge).width + 28);
    const badgeH = 34;
    const badgeX = CARD_X + CARD_W - badgeW - 22;
    const badgeY = PADDING + (HEADER_H - badgeH) / 2;

    drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 17);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(nowInfo.badge, badgeX + badgeW / 2, badgeY + badgeH / 2 + 0.5);

    // Tiêu đề & phụ đề Header
    const titleX = logoX + 58;
    const maxTitleW = Math.max(200, badgeX - titleX - 16);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 20px ${FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateText(ctx, title, maxTitleW), titleX, PADDING + 35);

    ctx.fillStyle = '#DBEAFE';
    ctx.font = `500 13.5px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, subtitle, maxTitleW), titleX, PADDING + 64);

    // 2. THANH TÓM TẮT THỐNG KÊ NHANH (TỔNG / ĐÃ CHECK / CHƯA CHECK / TỶ LỆ)
    const statsY = PADDING + HEADER_H;
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(CARD_X, statsY, CARD_W, STATS_H);

    ctx.strokeStyle = '#E5E7EB';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(CARD_X, statsY + STATS_H);
    ctx.lineTo(CARD_X + CARD_W, statsY + STATS_H);
    ctx.stroke();

    const pills = [
      {
        label: `Tổng: ${totalCount}`,
        bg: '#E2E8F0',
        fg: '#1E293B'
      },
      {
        label: `Đã Check: ${checkedCount}`,
        bg: '#DCFCE7',
        fg: '#15803D'
      },
      {
        label: `Chưa Check: ${uncheckedCount}`,
        bg: uncheckedCount > 0 ? '#FEF3C7' : '#F1F5F9',
        fg: uncheckedCount > 0 ? '#B45309' : '#64748B'
      }
    ];

    let pillX = CARD_X + 24;
    const pillH = 30;
    const pillY = statsY + (STATS_H - pillH) / 2;
    ctx.font = `700 13px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';

    pills.forEach((p) => {
      const pw = ctx.measureText(p.label).width + 24;
      drawRoundedRect(ctx, pillX, pillY, pw, pillH, 15);
      ctx.fillStyle = p.bg;
      ctx.fill();

      ctx.fillStyle = p.fg;
      ctx.textAlign = 'center';
      ctx.fillText(p.label, pillX + pw / 2, pillY + pillH / 2 + 0.5);
      pillX += pw + 10;
    });

    // Tỷ lệ hoàn thành bên phải
    ctx.font = `700 13.5px ${FONT_FAMILY}`;
    ctx.fillStyle = ratePct === 100 ? '#15803D' : '#0756D9';
    ctx.textAlign = 'right';
    ctx.fillText(`Tiến độ: ${ratePct}%`, CARD_X + CARD_W - 24, statsY + STATS_H / 2 + 0.5);

    // 3. TIÊU ĐỀ CỘT BẢNG (STT | BOSS | TRẠNG THÁI | GIỜ CHECK)
    const theadY = statsY + STATS_H;
    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(CARD_X, theadY, CARD_W, THEAD_H);

    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(CARD_X, theadY + THEAD_H);
    ctx.lineTo(CARD_X + CARD_W, theadY + THEAD_H);
    ctx.stroke();

    const COL_STT_W = 68;
    const COL_STATUS_W = 166;
    const COL_TIME_W = 240;
    const COL_NAME_W = CARD_W - COL_STT_W - COL_STATUS_W - COL_TIME_W - 28;

    const sttCenterX = CARD_X + 14 + COL_STT_W / 2;
    const nameLeftX = CARD_X + 14 + COL_STT_W + 6;
    const statusCenterX = nameLeftX + COL_NAME_W + COL_STATUS_W / 2;
    const timeRightX = CARD_X + CARD_W - 24;

    const theadMidY = theadY + THEAD_H / 2 + 0.5;
    ctx.fillStyle = '#475569';
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';

    ctx.textAlign = 'center';
    ctx.fillText('STT', sttCenterX, theadMidY);

    ctx.textAlign = 'left';
    ctx.fillText(nameColumnLabel.toUpperCase(), nameLeftX, theadMidY);

    ctx.textAlign = 'center';
    ctx.fillText('TRẠNG THÁI', statusCenterX, theadMidY);

    ctx.textAlign = 'right';
    ctx.fillText('GIỜ CHECK', timeRightX, theadMidY);

    // 4. CÁC DÒNG DỮ LIỆU
    let currentY = theadY + THEAD_H;
    items.forEach((item, idx) => {
      const isChecked = Boolean(item.isChecked);
      const midY = currentY + ROW_H / 2 + 0.5;

      if (isChecked) {
        ctx.fillStyle = '#F0FDF4';
      } else {
        ctx.fillStyle = idx % 2 === 1 ? '#FAFBFD' : '#FFFFFF';
      }
      ctx.fillRect(CARD_X, currentY, CARD_W, ROW_H);

      // STT
      ctx.fillStyle = isChecked ? '#15803D' : '#64748B';
      ctx.font = `700 14px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), sttCenterX, midY);

      // Tên BOSS / Nhân Viên
      ctx.fillStyle = '#111827';
      ctx.font = `700 14.5px ${FONT_FAMILY}`;
      ctx.textAlign = 'left';
      ctx.fillText(truncateText(ctx, item.name || '', COL_NAME_W - 14), nameLeftX, midY);

      // Pill Trạng Thái
      const pillW = 122;
      const sPillH = 30;
      const sPillX = statusCenterX - pillW / 2;
      const sPillY = currentY + (ROW_H - sPillH) / 2;

      drawRoundedRect(ctx, sPillX, sPillY, pillW, sPillH, 15);
      if (isChecked) {
        ctx.fillStyle = '#DCFCE7';
        ctx.fill();
        ctx.strokeStyle = '#86EFAC';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Icon dấu check nhỏ trong pill
        ctx.strokeStyle = '#15803D';
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(sPillX + 16, midY);
        ctx.lineTo(sPillX + 20, midY + 4);
        ctx.lineTo(sPillX + 27, midY - 4);
        ctx.stroke();

        ctx.fillStyle = '#15803D';
        ctx.font = `700 12.5px ${FONT_FAMILY}`;
        ctx.textAlign = 'left';
        ctx.fillText('Đã Check', sPillX + 34, midY);
      } else {
        ctx.fillStyle = '#F1F5F9';
        ctx.fill();
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#64748B';
        ctx.font = `600 12.5px ${FONT_FAMILY}`;
        ctx.textAlign = 'center';
        ctx.fillText('Chưa Check', statusCenterX, midY);
      }

      // Giờ Check
      const formattedTime = isChecked && item.checkTime ? formatTimeFn(item.checkTime) : '';
      ctx.textAlign = 'right';
      if (formattedTime) {
        const parts = formattedTime.split('||');
        if (parts.length >= 2) {
          const hm = parts[0].trim();
          const dt = ' || ' + parts.slice(1).join('||').trim();

          ctx.font = `500 13px ${FONT_FAMILY}`;
          const dtW = ctx.measureText(dt).width;
          ctx.fillStyle = '#64748B';
          ctx.fillText(dt, timeRightX, midY);

          ctx.font = `700 13.5px ${FONT_FAMILY}`;
          ctx.fillStyle = '#0F172A';
          ctx.fillText(hm, timeRightX - dtW, midY);
        } else {
          ctx.font = `700 13.5px ${FONT_FAMILY}`;
          ctx.fillStyle = '#0F172A';
          ctx.fillText(truncateText(ctx, formattedTime, COL_TIME_W - 12), timeRightX, midY);
        }
      } else {
        ctx.font = `500 13px ${FONT_FAMILY}`;
        ctx.fillStyle = '#94A3B8';
        ctx.fillText('--:--:--', timeRightX, midY);
      }

      // Đường kẻ ngang phân dòng
      if (idx < items.length - 1) {
        ctx.strokeStyle = '#E5E7EB';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(CARD_X, currentY + ROW_H);
        ctx.lineTo(CARD_X + CARD_W, currentY + ROW_H);
        ctx.stroke();
      }

      currentY += ROW_H;
    });

    ctx.restore();

    // 5. FOOTER GHI CHÚ THỜI ĐIỂM CHỤP
    const footerY = PADDING + CARD_H + 22;
    ctx.fillStyle = '#64748B';
    ctx.font = `500 12px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(footerLabel, CARD_X + 4, footerY);

    ctx.textAlign = 'right';
    ctx.fillText(`Chụp ảnh lúc ${nowInfo.footer}`, CARD_X + CARD_W - 4, footerY);

    const dataUrl = canvas.toDataURL('image/png');
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('Không thể tạo file ảnh PNG.'));
      }, 'image/png');
    });

    const fileName = `diem_danh_${roomSlug}_${nowInfo.fileStamp}.png`;
    return { blob, dataUrl, fileName };
  }

  // Controller dùng chung cho modal xem trước & thao tác ảnh chụp
  let currentSnapshot = null;
  let isCapturing = false;

  function closeSnapshotModal() {
    const modal = document.getElementById('snapshot-modal');
    if (modal) modal.classList.remove('open');
  }

  function downloadCurrentSnapshot(notify) {
    if (!currentSnapshot) return;
    const link = document.createElement('a');
    link.href = currentSnapshot.dataUrl;
    link.download = currentSnapshot.fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    if (typeof notify === 'function') {
      notify(`Đã tải ảnh ${currentSnapshot.fileName}`, 'success');
    }
  }

  async function copyCurrentSnapshot(notify) {
    if (!currentSnapshot) return;
    const btn = document.getElementById('btn-copy-snapshot');
    const origText = btn ? btn.textContent : '';
    try {
      if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
        throw new Error('Trình duyệt không hỗ trợ sao chép ảnh trực tiếp.');
      }
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': currentSnapshot.blob })
      ]);
      if (btn) {
        btn.textContent = '✓ Đã Sao Chép';
        setTimeout(() => { btn.textContent = origText; }, 2200);
      }
      if (typeof notify === 'function') {
        notify('Đã sao chép ảnh! Dán trực tiếp vào Zalo (Ctrl+V / Cmd+V).', 'success');
      }
    } catch (err) {
      if (typeof notify === 'function') {
        notify('Trình duyệt không hỗ trợ copy ảnh trực tiếp. Hãy nhấn "Tải Ảnh PNG" hoặc nhấn giữ vào ảnh.', 'info');
      }
    }
  }

  async function shareCurrentSnapshot(notify) {
    if (!currentSnapshot) return;
    try {
      const file = new File([currentSnapshot.blob], currentSnapshot.fileName, { type: 'image/png' });
      if (typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({
          files: [file],
          title: 'Ảnh chụp Bảng Điểm Danh'
        });
        return;
      }
      downloadCurrentSnapshot(notify);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      downloadCurrentSnapshot(notify);
    }
  }

  async function captureAndPreview(options, notify) {
    if (isCapturing) return;
    const captureBtn = document.getElementById('btn-capture-snapshot');
    isCapturing = true;
    if (captureBtn) captureBtn.disabled = true;

    try {
      const snapshot = await renderAttendanceTableToPng(options);
      currentSnapshot = snapshot;

      const modal = document.getElementById('snapshot-modal');
      const img = document.getElementById('snapshot-preview-img');
      const shareBtn = document.getElementById('btn-share-snapshot');

      if (modal && img) {
        img.src = snapshot.dataUrl;
        if (shareBtn) {
          const canShareFiles = typeof navigator.share === 'function';
          shareBtn.style.display = canShareFiles ? '' : 'none';
        }
        modal.classList.add('open');
      } else {
        downloadCurrentSnapshot(notify);
      }
    } catch (err) {
      if (typeof notify === 'function') {
        notify((err && err.message) || 'Không thể chụp ảnh bảng điểm danh.', 'warning');
      }
    } finally {
      isCapturing = false;
      if (captureBtn) captureBtn.disabled = false;
    }
  }

  function bindModalEvents(notify) {
    const on = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', fn);
    };
    on('btn-close-snapshot-modal', closeSnapshotModal);
    on('btn-close-snapshot-modal-btn', closeSnapshotModal);
    on('btn-download-snapshot', () => downloadCurrentSnapshot(notify));
    on('btn-copy-snapshot', () => copyCurrentSnapshot(notify));
    on('btn-share-snapshot', () => shareCurrentSnapshot(notify));
  }

  global.AttendanceSnapshot = {
    renderAttendanceTableToPng,
    captureAndPreview,
    closeSnapshotModal,
    bindModalEvents
  };
})(window);
