/* Kalasin Hospital LINE OA Bot Admin Console v2 */
(() => {
  const state = {
    overview: null,
    clinics: [],
    holidays: [],
    overrides: [],
    announcements: [],
    faqs: [],
    unanswered: [],
    settings: {},
    editingClinicId: null,
    liveSessions: [],
    selectedUserId: null,
    lastKnownUserMsgId: null,
    soundEnabled: true,
    lcFilter: 'all',
    lcSearch: '',
    lcRenderedMsgSig: '',
    staffTemplates: [],
    dashClinicFilter: 'open',
    clinicSearch: '',
    clinicCat: 'all',
    faqSearch: '',
    faqCat: 'all',
  };

  const BASE_TITLE = 'ระบบจัดการแชทบอท LINE OA • โรงพยาบาลกาฬสินธุ์';

  const DAY_NAMES = [
    'อาทิตย์ (0)',
    'จันทร์ (1)',
    'อังคาร (2)',
    'พุธ (3)',
    'พฤหัสบดี (4)',
    'ศุกร์ (5)',
    'เสาร์ (6)',
    'วันหยุดพิเศษ (7)',
  ];

  const SHORT_DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'หยุดพิเศษ'];

  function playNotificationChime(urgent = false) {
    if (!state.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const notes = urgent ? [880, 1174.66, 1318.5] : [783.99, 1046.5];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.14, ctx.currentTime + i * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.12 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.12);
        osc.stop(ctx.currentTime + i * 0.12 + 0.3);
      });
    } catch {
      // ignore autoplay block
    }
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.onclick = null;
    el.style.cursor = '';
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function showClickableNotify(msg, userId) {
    const el = document.getElementById('toast');
    el.innerHTML = `${escapeHtml(msg)} <span style="text-decoration:underline;margin-left:0.5rem;cursor:pointer;">เปิดดูแชท →</span>`;
    el.style.cursor = 'pointer';
    el.onclick = () => {
      el.classList.add('hidden');
      switchTab('livechat');
      if (userId) {
        loadSessionMessages(userId, false).then(() => loadLiveSessions(true));
      }
    };
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      el.classList.add('hidden');
      el.onclick = null;
      el.style.cursor = '';
    }, 6500);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function api(url, options = {}) {
    const opts = {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    };
    const res = await fetch(url, opts);
    if (res.status === 401 && !url.includes('/login')) {
      showLogin();
      throw new Error('Unauthorized');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        typeof data.error === 'string'
          ? data.error
          : data.error
            ? JSON.stringify(data.error)
            : `HTTP ${res.status}`,
      );
    }
    return data;
  }

  function statusBadgeHtml(status, label) {
    if (status === 'OPEN_24H' || status === 'OPEN' || status === 'OPEN_ON_DATE') {
      return `<span class="badge badge-open">${escapeHtml(label)}</span>`;
    }
    if (status === 'REGISTRATION_CLOSED') {
      return `<span class="badge badge-warn">${escapeHtml(label)}</span>`;
    }
    return `<span class="badge badge-closed">${escapeHtml(label)}</span>`;
  }

  function summarizeSchedulesShort(clinic) {
    if (clinic.is_24h) return '🏥 เปิดตลอด 24 ชม. ทุกวัน';
    if (!clinic.schedules || clinic.schedules.length === 0) return 'ไม่มีรอบเวลา';
    const bySig = new Map();
    for (const s of clinic.schedules) {
      if (s.is_closed) continue;
      const sig = `${s.open_time}–${s.close_time}` + (s.last_reg_time ? ` (บัตร ${s.last_reg_time})` : '');
      const days = bySig.get(sig) || [];
      days.push(s.day_of_week);
      bySig.set(sig, days);
    }
    const parts = [];
    for (const [sig, days] of bySig.entries()) {
      const sorted = [...new Set(days)].sort((a, b) => a - b);
      const key = sorted.join(',');
      const dayLabel =
        key === '1,2,3,4,5'
          ? 'จ.–ศ.'
          : key === '0,6'
            ? 'ส.–อา.'
            : sorted.map((d) => SHORT_DOW[d] || '').join(',');
      parts.push(`${dayLabel} ${sig}`);
    }
    return parts.join(' | ');
  }

  function updateBangkokClock() {
    const el = document.getElementById('live-bkk-clock');
    if (!el) return;
    el.textContent = new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date());
  }

  function switchTab(tab) {
    document.querySelectorAll('.nav-item').forEach((n) => {
      n.classList.toggle('active', n.dataset.tab === tab);
    });
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    const target = document.getElementById(`tab-${tab}`);
    if (target) target.classList.add('active');
    if (window.location.hash !== `#${tab}`) {
      history.replaceState(null, '', `#${tab}`);
    }
    closeMobileSidebar();
  }

  function closeMobileSidebar() {
    document.getElementById('sidebar')?.classList.remove('open');
    document.getElementById('sidebar-backdrop')?.classList.add('hidden');
  }

  // Mobile sidebar drawer
  document.getElementById('mobile-menu-btn')?.addEventListener('click', () => {
    document.getElementById('sidebar')?.classList.toggle('open');
    document.getElementById('sidebar-backdrop')?.classList.toggle('hidden');
  });
  document.getElementById('sidebar-backdrop')?.addEventListener('click', closeMobileSidebar);

  // Jump buttons & keyboard shortcuts
  document.addEventListener('click', (e) => {
    const jump = e.target.closest('[data-jump-tab]');
    if (jump) {
      switchTab(jump.dataset.jumpTab);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal:not(.hidden)').forEach((m) => m.classList.add('hidden'));
      closeMobileSidebar();
    }
    if (e.altKey) {
      if (e.key === '1') { e.preventDefault(); switchTab('dashboard'); }
      if (e.key === '2') { e.preventDefault(); switchTab('livechat'); }
      if (e.key === '3') { e.preventDefault(); switchTab('clinics'); }
      if (e.key === '4') { e.preventDefault(); switchTab('simulator'); }
    }
  });

  // --- Auth ---
  function showLogin() {
    document.getElementById('login-screen').classList.remove('hidden');
    document.getElementById('app-shell').classList.add('hidden');
  }

  function showApp() {
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('app-shell').classList.remove('hidden');
  }

  async function initAuth() {
    updateBangkokClock();
    setInterval(updateBangkokClock, 15000);
    const me = await api('/admin/api/me');
    if (me.authenticated) {
      showApp();
      await loadAllData();
    } else {
      showLogin();
    }
  }

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    errEl.classList.add('hidden');
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    try {
      await api('/admin/api/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      showApp();
      await loadAllData();
    } catch (err) {
      errEl.textContent = err.message || 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';
      errEl.classList.remove('hidden');
    }
  });

  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/admin/api/logout', { method: 'POST', body: '{}' });
    showLogin();
  });

  document.getElementById('nav-list').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (!btn) return;
    switchTab(btn.dataset.tab);
  });

  document.getElementById('sound-toggle-btn')?.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    document.getElementById('sound-toggle-btn').textContent = state.soundEnabled
      ? '🔔 เสียง: เปิด'
      : '🔕 เสียง: ปิด';
    if (state.soundEnabled) playNotificationChime(false);
  });

  document.querySelectorAll('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target === el || el.tagName === 'BUTTON') {
        document.getElementById(el.dataset.closeModal).classList.add('hidden');
      }
    });
  });

  // --- Data Loaders ---
  async function loadAllData() {
    await Promise.all([
      loadOverview(),
      loadLiveSessions(),
      loadStaffTemplates(),
      loadClinics(),
      loadHolidaysAndOverrides(),
      loadAnnouncements(),
      loadFaqs(),
      loadUnanswered(),
      loadSettings(),
    ]);
    const hashTab = window.location.hash.replace('#', '');
    if (hashTab && document.getElementById(`tab-${hashTab}`)) {
      switchTab(hashTab);
    }
    if (!loadAllData._poll) {
      loadAllData._poll = setInterval(() => {
        if (!document.getElementById('app-shell').classList.contains('hidden')) {
          loadLiveSessions(true).catch(() => {});
        }
      }, 3000);
    }
  }

  function renderRuntimePanels(rt, lineConfigured) {
    const pill = document.getElementById('topbar-runtime-pill');
    const pillText = document.getElementById('topbar-runtime-text');
    if (pill && pillText) {
      if (rt && rt.supervisorActive && rt.webhookVerified) {
        pill.className = 'status-pill status-pill-ok';
        pillText.textContent = 'รัน 24 ชม. ออนไลน์ (Webhook ซิงค์แล้ว)';
      } else if (lineConfigured) {
        pill.className = 'status-pill status-pill-ok';
        pillText.textContent = 'เซิร์ฟเวอร์ออนไลน์';
      } else {
        pill.className = 'status-pill status-pill-warn';
        pillText.textContent = 'โหมดทดสอบในเครื่อง';
      }
    }

    const strip = document.getElementById('runtime-banner-card');
    if (strip) {
      const wh = rt?.webhookUrl || '(ทำงานผ่าน Local / Tunnel)';
      const autoBadge = rt?.autostartInstalled
        ? '✅ ตั้งเปิดอัตโนมัติพร้อม Windows แล้ว'
        : 'ℹ️ รันคำสั่ง npm run service:install เพื่อเปิดพร้อมเครื่อง';
      strip.innerHTML = `
        <div>
          <div style="font-weight:700;font-size:0.98rem;">
            ${rt?.supervisorActive ? '🟢 ระบบดูแลอัตโนมัติ 24 ชม. (Self-Healing Supervisor) กำลังทำงาน' : '🟢 เซิร์ฟเวอร์แชทบอทออนไลน์พร้อมให้บริการ'}
          </div>
          <div style="font-size:0.83rem;opacity:0.92;margin-top:0.2rem;">
            LINE Webhook: <code>${escapeHtml(wh)}</code> • ${escapeHtml(autoBadge)}
          </div>
        </div>
        <div class="runtime-actions">
          ${rt?.webhookUrl ? `<button class="btn btn-sm btn-outline" id="btn-copy-webhook">📋 คัดลอก URL</button>` : ''}
          <button class="btn btn-sm btn-outline" id="btn-resync-webhook">🔄 ซิงค์ &amp; Verify LINE ทันที</button>
        </div>
      `;

      document.getElementById('btn-copy-webhook')?.addEventListener('click', () => {
        navigator.clipboard?.writeText(rt.webhookUrl);
        showToast('คัดลอก Webhook URL แล้ว');
      });

      document.getElementById('btn-resync-webhook')?.addEventListener('click', async () => {
        try {
          showToast('กำลังซิงค์และ Verify กับเซิร์ฟเวอร์ LINE...');
          const res = await api('/admin/api/runtime/sync-webhook', {
            method: 'POST',
            body: JSON.stringify({}),
          });
          showToast(
            res.ok
              ? `✅ ซิงค์และ Verify สำเร็จ (200 OK): ${res.endpoint}`
              : 'ซิงค์แล้ว แต่ LINE Verify ยังไม่ผ่าน',
          );
          await loadOverview();
        } catch (err) {
          showToast('ซิงค์ไม่สำเร็จ: ' + err.message);
        }
      });
    }

    const detail = document.getElementById('settings-runtime-detail');
    if (detail) {
      detail.innerHTML = `
        <div class="clinic-row-item">
          <div class="clinic-row-top">
            <span><strong>โหมดรัน 24 ชม.:</strong> ${rt?.supervisorActive ? '<span class="badge badge-open">🟢 Self-Healing Supervisor ทำงานอยู่</span>' : '<span class="badge badge-neutral">รันโหมดปกติ</span>'}</span>
            <span><strong>เปิดพร้อม Windows:</strong> ${rt?.autostartInstalled ? '<span class="badge badge-open">✅ ติดตั้งแล้ว</span>' : '<span class="badge badge-warn">ยังไม่ติดตั้ง</span>'}</span>
          </div>
          <div style="margin-top:0.4rem;font-size:0.86rem;">
            <div><strong>Public HTTPS URL:</strong> <code>${escapeHtml(rt?.publicUrl || 'http://localhost:3000')}</code></div>
            <div style="margin-top:0.2rem;"><strong>LINE Webhook URL:</strong> <code>${escapeHtml(rt?.webhookUrl || '-')}</code> ${rt?.webhookVerified ? '<span class="badge badge-open">Verified 200 OK</span>' : ''}</div>
            <div class="muted" style="margin-top:0.25rem;">ซิงค์ล่าสุด: ${rt?.lastWebhookSyncAt ? escapeHtml(new Date(rt.lastWebhookSyncAt).toLocaleString('th-TH')) : '-'} • รีสตาร์ทอัตโนมัติ: บอท ${rt?.botRestarts || 0} ครั้ง / อุโมงค์ ${rt?.tunnelRestarts || 0} ครั้ง</div>
          </div>
        </div>
      `;
    }
  }

  function renderDashboardClinics() {
    const box = document.getElementById('dashboard-live-clinics');
    if (!box || !state.overview) return;
    const all = state.overview.liveSnapshot.results || [];
    const list =
      state.dashClinicFilter === 'open'
        ? all.filter((r) => r.status !== 'CLOSED')
        : all;

    if (list.length === 0) {
      box.innerHTML =
        '<div class="muted" style="padding:0.75rem;">ขณะนี้ไม่มีคลินิกทั่วไปเปิดทำการ (กด "ดูทั้งหมด" เพื่อดูรอบเปิดถัดไปของทุกแผนก)</div>';
      return;
    }

    box.innerHTML = list
      .map(
        (r) => `
      <div class="clinic-row-item">
        <div class="clinic-row-top">
          <strong>${escapeHtml(r.clinic.short_name_th)}</strong>
          ${statusBadgeHtml(r.status, r.statusBadgeTh)}
        </div>
        <div class="muted">${escapeHtml(r.reasonTh)}${r.nextOpen ? ` • ถัดไป: ${escapeHtml(r.nextOpen.dateLabelTh)} ${escapeHtml(r.nextOpen.open_time)} น.` : ''}</div>
      </div>
    `,
      )
      .join('');
  }

  document.getElementById('dash-clinic-filter')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-dash-filter]');
    if (!btn) return;
    state.dashClinicFilter = btn.dataset.dashFilter;
    document.querySelectorAll('#dash-clinic-filter .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    renderDashboardClinics();
  });

  async function loadOverview() {
    const data = await api('/admin/api/overview');
    state.overview = data;

    document.getElementById('topbar-open-count').textContent = String(data.counts.openNowCount);
    renderRuntimePanels(data.runtimeStatus, data.status.lineConfigured);

    const banner = document.getElementById('unverified-banner');
    if (data.counts.clinicsUnverified > 0 || data.counts.faqsUnverified > 0) {
      banner.innerHTML = `
        <div>⚠️ <strong>ข้อมูลตั้งต้นรอการยืนยัน:</strong> คลินิก ${data.counts.clinicsUnverified} แห่ง และ FAQ ${data.counts.faqsUnverified} รายการ</div>
        <button class="btn btn-sm btn-primary" id="btn-banner-verify-all">✅ ยืนยันข้อมูลทั้งหมดในคลิกเดียว</button>
      `;
      banner.classList.remove('hidden');
      document.getElementById('btn-banner-verify-all')?.addEventListener('click', async () => {
        await Promise.all([
          api('/admin/api/clinics/verify-all', { method: 'POST', body: '{}' }),
          api('/admin/api/faqs/verify-all', { method: 'POST', body: '{}' }),
        ]);
        showToast('✅ ยืนยันข้อมูลคลินิกและ FAQ ทั้งหมดเรียบร้อยแล้ว');
        await Promise.all([loadOverview(), loadClinics(), loadFaqs()]);
      });
    } else {
      banner.classList.add('hidden');
    }

    const totalFeedback = data.analytics.helpful_yes + data.analytics.helpful_no;
    const helpfulPct =
      totalFeedback > 0 ? `${Math.round((data.analytics.helpful_yes / totalFeedback) * 100)}%` : '100%';

    document.getElementById('stats-grid').innerHTML = `
      <div class="stat-card">
        <div class="stat-label">คลินิกเปิดให้บริการขณะนี้</div>
        <div class="stat-value">${data.counts.openNowCount} <span class="muted">/ ${data.counts.clinicsTotal}</span></div>
      </div>
      <div class="stat-card">
        <div class="stat-label">คำถามสะสม (24 ชม. ล่าสุด)</div>
        <div class="stat-value">${data.analytics.total_interactions} <span class="muted">(${data.analytics.last_24h_interactions})</span></div>
      </div>
      <div class="stat-card">
        <div class="stat-label">ความเร็วตอบเฉลี่ย</div>
        <div class="stat-value">${data.analytics.avg_latency_ms} <span class="muted">ms</span></div>
      </div>
      <div class="stat-card">
        <div class="stat-label">ความพึงพอใจผู้ใช้งาน</div>
        <div class="stat-value">${helpfulPct}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">คำถามรอนำเข้า FAQ</div>
        <div class="stat-value">${data.analytics.unanswered_pending}</div>
      </div>
    `;

    const badge = document.getElementById('inbox-badge');
    if (data.analytics.unanswered_pending > 0) {
      badge.textContent = String(data.analytics.unanswered_pending);
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }

    updateUnreadBadges(Math.max(data.counts.waitingHumanCount || 0, data.counts.totalUnreadCount || 0));
    renderDashboardClinics();

    document.getElementById('system-health-box').innerHTML = `
      <div class="clinic-row-item" style="display:flex;gap:0.6rem;flex-wrap:wrap;align-items:center;">
        <span>LINE OA: ${data.status.lineConfigured ? '<span class="badge badge-open">✅ เชื่อมต่อแล้ว</span>' : '<span class="badge badge-warn">ยังไม่ใส่ Token</span>'}</span>
        <span>โหมด AI: ${data.status.aiConfigured ? '<span class="badge badge-open">Gemini Hybrid</span>' : '<span class="badge badge-open">Deterministic 100% (ฟรี 0 บาท)</span>'}</span>
        <span>ฐานข้อมูล: <span class="badge badge-open">SQLite WAL ปกติ</span></span>
      </div>
    `;

    const stages = Object.entries(data.analytics.by_stage || {});
    const maxCnt = Math.max(1, ...stages.map(([, c]) => Number(c)));
    document.getElementById('stage-breakdown-box').innerHTML =
      stages.length === 0
        ? '<p class="muted">ยังไม่มีประวัติการใช้งาน</p>'
        : stages
            .map(([stage, cnt]) => {
              const pct = Math.round((Number(cnt) / maxCnt) * 100);
              return `
                <div class="stage-bar-row">
                  <div class="clinic-row-top" style="font-size:0.82rem;">
                    <span>${escapeHtml(stage)}</span>
                    <strong>${cnt} ครั้ง</strong>
                  </div>
                  <div class="stage-bar-track"><div class="stage-bar-fill" style="width:${pct}%"></div></div>
                </div>
              `;
            })
            .join('');

    document.getElementById('recent-logs-tbody').innerHTML =
      data.recentLogs.length === 0
        ? '<tr><td colspan="6" class="muted">ยังไม่มีประวัติคำถาม</td></tr>'
        : data.recentLogs
            .map(
              (l) => `
          <tr>
            <td>${escapeHtml(new Date(l.created_at).toLocaleTimeString('th-TH'))}</td>
            <td><span class="badge ${l.channel === 'line' ? 'badge-open' : 'badge-neutral'}">${escapeHtml(l.channel)}</span></td>
            <td><strong>${escapeHtml(l.query_text)}</strong></td>
            <td><span class="badge badge-neutral">${escapeHtml(l.stage_used)}</span></td>
            <td>${l.latency_ms} ms</td>
            <td>${l.helpful === null ? '-' : l.helpful ? '👍' : '👎'}</td>
          </tr>
        `,
            )
            .join('');
  }

  function updateUnreadBadges(totalBadgeCount) {
    const lcBadge = document.getElementById('livechat-badge');
    const topChip = document.getElementById('topbar-unread-chip');
    for (const el of [lcBadge, topChip]) {
      if (!el) continue;
      if (totalBadgeCount > 0) {
        el.textContent = String(totalBadgeCount);
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    }
    document.title = totalBadgeCount > 0 ? `(${totalBadgeCount}) ${BASE_TITLE}` : BASE_TITLE;
  }

  document.getElementById('btn-refresh-overview').addEventListener('click', () => {
    loadOverview().then(() => showToast('รีเฟรชข้อมูลล่าสุดแล้ว'));
  });

  // --- Simulator ---
  const simMessages = document.getElementById('sim-messages');
  const simQuickReplies = document.getElementById('sim-quick-replies');
  const simTimeInput = document.getElementById('sim-time-input');
  const simActiveClock = document.getElementById('sim-active-clock');

  function updateSimClockBadge() {
    simActiveClock.textContent = simTimeInput.value
      ? `จำลอง: ${simTimeInput.value.replace('T', ' ')}`
      : 'เวลาจริงตอนนี้';
  }

  simTimeInput.addEventListener('change', updateSimClockBadge);
  document.getElementById('sim-time-now').addEventListener('click', () => {
    simTimeInput.value = '';
    updateSimClockBadge();
  });

  document.querySelectorAll('.preset-chips .chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      simTimeInput.value = btn.dataset.preset;
      updateSimClockBadge();
      showToast(`ตั้งเวลาจำลองเป็น ${btn.textContent}`);
    });
  });

  document.getElementById('btn-sim-clear').addEventListener('click', () => {
    simMessages.innerHTML = '';
    simQuickReplies.innerHTML = '';
  });

  async function sendSimulation({ message, postbackData, userLabel }) {
    const userBubble = document.createElement('div');
    userBubble.className = 'msg-user';
    userBubble.textContent = userLabel || message || postbackData;
    simMessages.appendChild(userBubble);
    simMessages.scrollTop = simMessages.scrollHeight;

    try {
      const res = await api('/admin/api/simulate', {
        method: 'POST',
        body: JSON.stringify({
          message,
          postbackData,
          simulatedTime: simTimeInput.value || undefined,
        }),
      });

      const botCard = document.createElement('div');
      botCard.className = 'msg-bot-card';
      const isEmergency = res.plan.kind === 'EMERGENCY';
      const annText =
        res.plan.announcements && res.plan.announcements.length > 0
          ? '\n\n' +
            res.plan.announcements
              .map((a) => `📢 [ประกาศ] ${a.title_th}: ${a.body_th}`)
              .join('\n')
          : '';

      botCard.innerHTML = `
        <div class="msg-bot-header ${isEmergency ? 'emergency' : ''}">
          ${isEmergency ? '🚨 แจ้งเตือนฉุกเฉิน 1669' : `🏥 โรงพยาบาลกาฬสินธุ์ (${escapeHtml(res.plan.kind)})`}
        </div>
        <div class="msg-bot-body">${escapeHtml(res.plan.plainText + annText)}</div>
        <div class="msg-bot-meta">
          <span>${escapeHtml(res.stage)} • ${res.latencyMs}ms</span>
          <span>Conf: ${Math.round(res.confidence * 100)}%</span>
        </div>
      `;
      simMessages.appendChild(botCard);
      simMessages.scrollTop = simMessages.scrollHeight;

      simQuickReplies.innerHTML = '';
      for (const qr of res.plan.quickReplies || []) {
        const chip = document.createElement('button');
        chip.className = 'qr-btn';
        chip.textContent = qr.label;
        chip.addEventListener('click', () => {
          if (qr.type === 'postback') {
            sendSimulation({ postbackData: qr.data, userLabel: qr.label });
          } else {
            sendSimulation({ message: qr.text, userLabel: qr.text });
          }
        });
        simQuickReplies.appendChild(chip);
      }

      document.getElementById('sim-debug-meta').innerHTML = `
        <div><strong>Stage:</strong> ${escapeHtml(res.stage)} &nbsp;|&nbsp; <strong>Intent:</strong> ${escapeHtml(res.intent)}</div>
        <div><strong>Confidence:</strong> ${res.confidence} &nbsp;|&nbsp; <strong>Latency:</strong> ${res.latencyMs} ms</div>
        <div><strong>เวลาที่ใช้คำนวณ:</strong> ${escapeHtml(res.simulatedBangkokNow.iso)}</div>
        <div><strong>ส่งเข้าคิวคำถามใหม่:</strong> ${res.isUnanswered ? 'ใช่' : 'ไม่'}</div>
      `;
      document.getElementById('sim-debug-json').textContent = JSON.stringify(
        res.lineMessages,
        null,
        2,
      );
      loadOverview();
      loadUnanswered();
    } catch (err) {
      showToast('เกิดข้อผิดพลาดในการจำลอง: ' + err.message);
    }
  }

  document.getElementById('sim-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('sim-input');
    const msg = input.value.trim();
    if (!msg) return;
    input.value = '';
    sendSimulation({ message: msg });
  });

  document.querySelectorAll('.rich-menu-grid button').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendSimulation({ postbackData: btn.dataset.postback, userLabel: btn.textContent });
    });
  });

  document.querySelectorAll('.sample-q').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendSimulation({ message: btn.textContent });
    });
  });

  // --- Clinics & Schedules (With Fast Search, Filter & 1-Click Verify) ---
  function populateClinicSelects() {
    const selects = [
      { el: document.getElementById('ov-clinic'), emptyLabel: 'ทั้งโรงพยาบาล (ยกเว้น ER 24 ชม.)' },
      { el: document.getElementById('ann-clinic'), emptyLabel: 'ทุกแผนก (ทั้งโรงพยาบาล)' },
      { el: document.getElementById('ff-clinic'), emptyLabel: 'ไม่ระบุ' },
      {
        el: document.getElementById('lc-clinic-select'),
        emptyLabel: '🏥 ส่งการ์ดเวลาทำการคลินิกแบบสด (1 คลิก)...',
      },
    ];
    for (const s of selects) {
      if (!s.el) continue;
      const current = s.el.value;
      s.el.innerHTML =
        `<option value="">${s.emptyLabel}</option>` +
        state.clinics
          .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name_th)}</option>`)
          .join('');
      s.el.value = current;
    }
  }

  function renderClinicsTable() {
    const q = state.clinicSearch.trim().toLowerCase();
    const filtered = state.clinics.filter((c) => {
      if (state.clinicCat === 'general_smc' && !['general', 'smc', 'emergency'].includes(c.category)) {
        return false;
      }
      if (state.clinicCat === 'specialty' && c.category !== 'specialty') return false;
      if (state.clinicCat === 'support' && c.category !== 'support') return false;
      if (state.clinicCat === 'unverified' && c.verified) return false;
      if (q) {
        const hay = `${c.name_th} ${c.short_name_th} ${c.id} ${c.code} ${c.building} ${(c.aliases || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const policyLabel = {
      closed: 'ปิดวันหยุดราชการ',
      weekend_hours: 'เปิดตามเวลา ส.–อา.',
      open_24h: 'เปิด 24 ชม.',
      custom: 'รอบพิเศษวันหยุด',
    };

    document.getElementById('clinics-tbody').innerHTML =
      filtered.length === 0
        ? '<tr><td colspan="6" class="muted" style="text-align:center;padding:1.5rem;">ไม่พบคลินิกที่ค้นหา</td></tr>'
        : filtered
            .map(
              (c) => `
      <tr>
        <td>
          <strong>${escapeHtml(c.name_th)}</strong>
          <div class="muted"><code>${escapeHtml(c.id)}</code> • คำพ้อง: ${escapeHtml((c.aliases || []).slice(0, 4).join(', ') || '-')}</div>
        </td>
        <td style="font-size:0.83rem;">${escapeHtml(summarizeSchedulesShort(c))}</td>
        <td><span class="badge badge-neutral">${escapeHtml(policyLabel[c.holiday_policy] || c.holiday_policy)}</span></td>
        <td>
          <div>${escapeHtml(c.building || '-')}</div>
          <div class="muted">${escapeHtml(c.direct_phone || (c.phone_ext ? 'ต่อ ' + c.phone_ext : '-'))}</div>
        </td>
        <td>
          <button class="btn btn-sm ${c.verified ? 'btn-outline' : 'btn-primary'}" data-toggle-verify-clinic="${escapeHtml(c.id)}" title="คลิกเพื่อสลับสถานะยืนยัน">
            ${c.verified ? '✅ ยืนยันแล้ว' : '⏳ กดยืนยัน'}
          </button>
        </td>
        <td style="text-align:right;">
          <button class="btn btn-sm btn-outline" data-edit-clinic="${escapeHtml(c.id)}">✏️ แก้ไข</button>
        </td>
      </tr>
    `,
            )
            .join('');
  }

  async function loadClinics() {
    state.clinics = await api('/admin/api/clinics');
    populateClinicSelects();
    renderClinicsTable();
  }

  document.getElementById('clinic-search-input')?.addEventListener('input', (e) => {
    state.clinicSearch = e.target.value || '';
    renderClinicsTable();
  });

  document.getElementById('clinic-cat-pills')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    state.clinicCat = btn.dataset.cat;
    document.querySelectorAll('#clinic-cat-pills .pill-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    renderClinicsTable();
  });

  document.getElementById('btn-verify-all-clinics')?.addEventListener('click', async () => {
    const res = await api('/admin/api/clinics/verify-all', { method: 'POST', body: '{}' });
    showToast(`✅ ยืนยันคลินิกทั้งหมดแล้ว (${res.updatedCount} รายการ)`);
    await Promise.all([loadClinics(), loadOverview()]);
  });

  function addSlotRow(slot = { day_of_week: 1, session_label: 'ในเวลาราชการ', open_time: '08:00', close_time: '16:00', last_reg_time: '15:30' }) {
    const container = document.getElementById('cf-slots-container');
    const row = document.createElement('div');
    row.className = 'slot-row';
    row.innerHTML = `
      <select class="slot-day">
        ${DAY_NAMES.map((n, i) => `<option value="${i}" ${Number(slot.day_of_week) === i ? 'selected' : ''}>${n}</option>`).join('')}
      </select>
      <input type="text" class="slot-label" value="${escapeHtml(slot.session_label || '')}" placeholder="ชื่อรอบ" />
      <input type="time" class="slot-open" value="${escapeHtml(slot.open_time || '08:00')}" required />
      <input type="time" class="slot-close" value="${escapeHtml(slot.close_time || '16:00')}" required />
      <input type="time" class="slot-lastreg" value="${escapeHtml(slot.last_reg_time || '')}" title="เวลาปิดรับบัตรคิว" />
      <button type="button" class="btn-icon slot-remove" title="ลบ">🗑️</button>
    `;
    row.querySelector('.slot-remove').addEventListener('click', () => row.remove());
    container.appendChild(row);
  }

  document.getElementById('btn-preset-weekday')?.addEventListener('click', () => {
    const el = document.getElementById('cf-slots-container');
    el.innerHTML = '';
    [1, 2, 3, 4, 5].forEach((d) =>
      addSlotRow({
        day_of_week: d,
        session_label: 'ในเวลาราชการ',
        open_time: '08:00',
        close_time: '16:00',
        last_reg_time: '15:30',
      }),
    );
  });

  document.getElementById('btn-preset-split')?.addEventListener('click', () => {
    const el = document.getElementById('cf-slots-container');
    el.innerHTML = '';
    [1, 2, 3, 4, 5].forEach((d) => {
      addSlotRow({
        day_of_week: d,
        session_label: 'ช่วงเช้า',
        open_time: '08:00',
        close_time: '12:00',
        last_reg_time: '11:00',
      });
      addSlotRow({
        day_of_week: d,
        session_label: 'ช่วงบ่าย',
        open_time: '13:00',
        close_time: '16:00',
        last_reg_time: '15:00',
      });
    });
  });

  document.getElementById('btn-clear-slots')?.addEventListener('click', () => {
    document.getElementById('cf-slots-container').innerHTML = '';
  });

  function openClinicModal(clinic = null) {
    state.editingClinicId = clinic ? clinic.id : null;
    document.getElementById('clinic-modal-title').textContent = clinic
      ? `แก้ไข: ${clinic.name_th}`
      : 'เพิ่มคลินิกใหม่';

    const idEl = document.getElementById('cf-id');
    idEl.value = clinic ? clinic.id : '';
    idEl.disabled = Boolean(clinic);
    document.getElementById('cf-code').value = clinic ? clinic.code : '';
    document.getElementById('cf-name').value = clinic ? clinic.name_th : '';
    document.getElementById('cf-short').value = clinic ? clinic.short_name_th : '';
    document.getElementById('cf-category').value = clinic ? clinic.category : 'specialty';
    document.getElementById('cf-holiday-policy').value = clinic ? clinic.holiday_policy : 'closed';
    document.getElementById('cf-building').value = clinic ? clinic.building : '';
    document.getElementById('cf-ext').value = clinic ? clinic.phone_ext : '';
    document.getElementById('cf-phone').value = clinic ? clinic.direct_phone : '';
    document.getElementById('cf-aliases').value = clinic ? (clinic.aliases || []).join(', ') : '';
    document.getElementById('cf-notes').value = clinic ? clinic.notes_th : '';
    document.getElementById('cf-is24h').checked = clinic ? clinic.is_24h : false;
    document.getElementById('cf-verified').checked = clinic ? clinic.verified : true;
    document.getElementById('cf-active').checked = clinic ? clinic.is_active : true;

    const slotsEl = document.getElementById('cf-slots-container');
    slotsEl.innerHTML = '';
    if (clinic && clinic.schedules) {
      clinic.schedules.forEach(addSlotRow);
    }

    document.getElementById('clinic-modal').classList.remove('hidden');
  }

  document.getElementById('btn-new-clinic').addEventListener('click', () => openClinicModal(null));
  document.getElementById('btn-add-slot').addEventListener('click', () => addSlotRow());

  document.getElementById('clinics-tbody').addEventListener('click', async (e) => {
    const verifyBtn = e.target.closest('[data-toggle-verify-clinic]');
    if (verifyBtn) {
      const id = verifyBtn.dataset.toggleVerifyClinic;
      await api(`/admin/api/clinics/${encodeURIComponent(id)}/verify`, {
        method: 'PATCH',
        body: '{}',
      });
      showToast('อัปเดตสถานะการยืนยันคลินิกแล้ว');
      await Promise.all([loadClinics(), loadOverview()]);
      return;
    }

    const btn = e.target.closest('[data-edit-clinic]');
    if (!btn) return;
    const clinic = state.clinics.find((c) => c.id === btn.dataset.editClinic);
    if (clinic) openClinicModal(clinic);
  });

  document.getElementById('clinic-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('cf-id').value.trim().toLowerCase();
    const existing = state.clinics.find((c) => c.id === id);
    const payload = {
      id,
      code: document.getElementById('cf-code').value.trim(),
      name_th: document.getElementById('cf-name').value.trim(),
      short_name_th: document.getElementById('cf-short').value.trim(),
      category: document.getElementById('cf-category').value,
      holiday_policy: document.getElementById('cf-holiday-policy').value,
      building: document.getElementById('cf-building').value.trim(),
      phone_ext: document.getElementById('cf-ext').value.trim(),
      direct_phone: document.getElementById('cf-phone').value.trim(),
      aliases: document
        .getElementById('cf-aliases')
        .value.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      notes_th: document.getElementById('cf-notes').value.trim(),
      is_24h: document.getElementById('cf-is24h').checked,
      verified: document.getElementById('cf-verified').checked,
      is_active: document.getElementById('cf-active').checked,
      sort_order: existing ? existing.sort_order : 100,
    };

    const schedules = [...document.querySelectorAll('#cf-slots-container .slot-row')].map((row) => ({
      day_of_week: Number(row.querySelector('.slot-day').value),
      session_label: row.querySelector('.slot-label').value.trim(),
      open_time: row.querySelector('.slot-open').value,
      close_time: row.querySelector('.slot-close').value,
      last_reg_time: row.querySelector('.slot-lastreg').value || null,
      is_closed: false,
    }));

    try {
      if (state.editingClinicId) {
        await api(`/admin/api/clinics/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await api('/admin/api/clinics', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      await api(`/admin/api/clinics/${encodeURIComponent(id)}/schedules`, {
        method: 'PUT',
        body: JSON.stringify({ schedules }),
      });

      document.getElementById('clinic-modal').classList.add('hidden');
      showToast('บันทึกข้อมูลคลินิกและเวลาทำการเรียบร้อยแล้ว');
      await Promise.all([loadClinics(), loadOverview()]);
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + err.message);
    }
  });

  // --- Holidays & Overrides ---
  document.getElementById('ov-is-closed').addEventListener('change', (e) => {
    document
      .getElementById('ov-custom-hours')
      .classList.toggle('hidden', e.target.value === 'true');
  });

  async function loadHolidaysAndOverrides() {
    const [holidays, overrides] = await Promise.all([
      api('/admin/api/holidays'),
      api('/admin/api/overrides'),
    ]);
    state.holidays = holidays;
    state.overrides = overrides;

    document.getElementById('holidays-tbody').innerHTML = holidays
      .map(
        (h) => `
      <tr>
        <td><code>${escapeHtml(h.date)}</code></td>
        <td>${escapeHtml(h.name_th)}</td>
        <td style="text-align:right;"><button class="btn-icon" data-del-holiday="${escapeHtml(h.date)}">🗑️</button></td>
      </tr>
    `,
      )
      .join('');

    document.getElementById('overrides-tbody').innerHTML =
      overrides.length === 0
        ? '<tr><td colspan="4" class="muted">ยังไม่มีประกาศข้อยกเว้นเฉพาะวัน</td></tr>'
        : overrides
            .map(
              (o) => `
        <tr>
          <td><code>${escapeHtml(o.date)}</code></td>
          <td>${escapeHtml(o.clinic_id || 'ทั้งโรงพยาบาล')}</td>
          <td>
            ${o.is_closed ? '<span class="badge badge-closed">ปิดพิเศษ</span>' : `<span class="badge badge-open">เปิด ${escapeHtml(o.open_time)}–${escapeHtml(o.close_time)}</span>`}
            <div>${escapeHtml(o.reason_th)}</div>
          </td>
          <td style="text-align:right;"><button class="btn-icon" data-del-override="${o.id}">🗑️</button></td>
        </tr>
      `,
            )
            .join('');
  }

  document.getElementById('holiday-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/admin/api/holidays', {
        method: 'POST',
        body: JSON.stringify({
          date: document.getElementById('hol-date').value,
          name_th: document.getElementById('hol-name').value.trim(),
        }),
      });
      e.target.reset();
      showToast('บันทึกวันหยุดราชการแล้ว');
      await loadHolidaysAndOverrides();
    } catch (err) {
      showToast('ผิดพลาด: ' + err.message);
    }
  });

  document.getElementById('holidays-tbody').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del-holiday]');
    if (!btn) return;
    await api(`/admin/api/holidays/${encodeURIComponent(btn.dataset.delHoliday)}`, {
      method: 'DELETE',
    });
    showToast('ลบวันหยุดแล้ว');
    await loadHolidaysAndOverrides();
  });

  document.getElementById('override-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const isClosed = document.getElementById('ov-is-closed').value === 'true';
    try {
      await api('/admin/api/overrides', {
        method: 'POST',
        body: JSON.stringify({
          date: document.getElementById('ov-date').value,
          clinic_id: document.getElementById('ov-clinic').value || null,
          is_closed: isClosed,
          open_time: isClosed ? null : document.getElementById('ov-open').value,
          close_time: isClosed ? null : document.getElementById('ov-close').value,
          last_reg_time: isClosed ? null : document.getElementById('ov-lastreg').value || null,
          reason_th: document.getElementById('ov-reason').value.trim(),
        }),
      });
      e.target.reset();
      document.getElementById('ov-custom-hours').classList.add('hidden');
      showToast('บันทึกข้อยกเว้นเฉพาะวันแล้ว — มีผลทันที');
      await loadHolidaysAndOverrides();
    } catch (err) {
      showToast('ผิดพลาด: ' + err.message);
    }
  });

  document.getElementById('overrides-tbody').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del-override]');
    if (!btn) return;
    await api(`/admin/api/overrides/${btn.dataset.delOverride}`, { method: 'DELETE' });
    showToast('ลบข้อยกเว้นแล้ว');
    await loadHolidaysAndOverrides();
  });

  // --- Announcements ---
  async function loadAnnouncements() {
    state.announcements = await api('/admin/api/announcements');
    const container = document.getElementById('announcements-list');
    container.innerHTML =
      state.announcements.length === 0
        ? '<p class="muted">ยังไม่มีประกาศแจ้งเตือน</p>'
        : state.announcements
            .map(
              (a) => `
        <div class="stack-item">
          <div class="clinic-row-top">
            <strong>${escapeHtml(a.title_th)}</strong>
            <div>
              <span class="badge ${a.severity === 'urgent' ? 'badge-closed' : a.severity === 'warning' ? 'badge-warn' : 'badge-neutral'}">${escapeHtml(a.severity)}</span>
              <button class="btn-icon" data-del-ann="${a.id}">🗑️</button>
            </div>
          </div>
          <div style="margin:0.35rem 0;">${escapeHtml(a.body_th)}</div>
          <div class="muted">มีผล: ${escapeHtml(a.start_date)} ถึง ${escapeHtml(a.end_date)} • คลินิก: ${escapeHtml(a.clinic_id || 'ทุกแผนก')}</div>
        </div>
      `,
            )
            .join('');
  }

  document.getElementById('announcement-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/admin/api/announcements', {
        method: 'POST',
        body: JSON.stringify({
          title_th: document.getElementById('ann-title').value.trim(),
          body_th: document.getElementById('ann-body').value.trim(),
          severity: document.getElementById('ann-severity').value,
          clinic_id: document.getElementById('ann-clinic').value || null,
          start_date: document.getElementById('ann-start').value,
          end_date: document.getElementById('ann-end').value,
          is_active: true,
        }),
      });
      e.target.reset();
      showToast('เผยแพร่ประกาศแจ้งเตือนแล้ว');
      await loadAnnouncements();
    } catch (err) {
      showToast('ผิดพลาด: ' + err.message);
    }
  });

  document.getElementById('announcements-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del-ann]');
    if (!btn) return;
    await api(`/admin/api/announcements/${btn.dataset.delAnn}`, { method: 'DELETE' });
    showToast('ลบประกาศแล้ว');
    await loadAnnouncements();
  });

  // --- FAQs (With Fast Search, Filter & 1-Click Verify) ---
  function renderFaqsList() {
    const q = state.faqSearch.trim().toLowerCase();
    const filtered = state.faqs.filter((f) => {
      if (state.faqCat === 'hours' && f.category !== 'hours') return false;
      if (state.faqCat === 'visiting' && f.category !== 'visiting') return false;
      if (state.faqCat === 'rights' && !['rights', 'documents'].includes(f.category)) return false;
      if (state.faqCat === 'general' && !['general', 'location', 'contact'].includes(f.category)) return false;
      if (q) {
        const hay = `${f.question_th} ${f.answer_th} ${(f.keywords || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    document.getElementById('faqs-list').innerHTML =
      filtered.length === 0
        ? '<p class="muted" style="text-align:center;padding:1.2rem;">ไม่พบรายการคำถามที่ค้นหา</p>'
        : filtered
            .map(
              (f) => `
      <div class="stack-item">
        <div class="clinic-row-top">
          <strong>${escapeHtml(f.question_th)}</strong>
          <div style="display:flex;gap:0.35rem;align-items:center;flex-shrink:0;">
            <button class="btn btn-sm ${f.verified ? 'btn-outline' : 'btn-primary'}" data-toggle-verify-faq="${f.id}">
              ${f.verified ? '✅ ยืนยันแล้ว' : '⏳ กดยืนยัน'}
            </button>
            <button class="btn btn-sm btn-outline" data-edit-faq="${f.id}">✏️ แก้ไข</button>
            <button class="btn-icon" data-del-faq="${f.id}">🗑️</button>
          </div>
        </div>
        <div style="white-space:pre-wrap;margin:0.45rem 0;font-size:0.88rem;">${escapeHtml(f.answer_th)}</div>
        <div class="muted">หมวด: <code>${escapeHtml(f.category)}</code> • คำค้น: ${escapeHtml((f.keywords || []).join(', ') || '-')}</div>
      </div>
    `,
            )
            .join('');
  }

  async function loadFaqs() {
    state.faqs = await api('/admin/api/faqs');
    renderFaqsList();
  }

  document.getElementById('faq-search-input')?.addEventListener('input', (e) => {
    state.faqSearch = e.target.value || '';
    renderFaqsList();
  });

  document.getElementById('faq-cat-pills')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-fcat]');
    if (!btn) return;
    state.faqCat = btn.dataset.fcat;
    document.querySelectorAll('#faq-cat-pills .pill-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    renderFaqsList();
  });

  document.getElementById('btn-verify-all-faqs')?.addEventListener('click', async () => {
    const res = await api('/admin/api/faqs/verify-all', { method: 'POST', body: '{}' });
    showToast(`✅ ยืนยัน FAQ ทั้งหมดแล้ว (${res.updatedCount} รายการ)`);
    await Promise.all([loadFaqs(), loadOverview()]);
  });

  function openFaqModal(faq = null, fromUnanswered = null) {
    document.getElementById('faq-modal-title').textContent = fromUnanswered
      ? 'แปลงคำถามจากผู้ใช้เป็น FAQ'
      : faq
        ? 'แก้ไข FAQ'
        : 'เพิ่ม FAQ ใหม่';
    document.getElementById('ff-id').value = faq ? String(faq.id) : '';
    document.getElementById('ff-unanswered-id').value = fromUnanswered
      ? String(fromUnanswered.id)
      : '';
    document.getElementById('ff-category').value = faq ? faq.category : 'general';
    document.getElementById('ff-clinic').value = faq?.related_clinic_id || '';
    document.getElementById('ff-question').value = faq
      ? faq.question_th
      : fromUnanswered
        ? fromUnanswered.query_text
        : '';
    document.getElementById('ff-keywords').value = faq ? (faq.keywords || []).join(', ') : '';
    document.getElementById('ff-answer').value = faq ? faq.answer_th : '';
    document.getElementById('ff-verified').checked = faq ? faq.verified : true;
    document.getElementById('ff-active').checked = faq ? faq.is_active : true;
    document.getElementById('faq-modal').classList.remove('hidden');
  }

  document.getElementById('btn-new-faq').addEventListener('click', () => openFaqModal(null));

  document.getElementById('faqs-list').addEventListener('click', async (e) => {
    const verBtn = e.target.closest('[data-toggle-verify-faq]');
    if (verBtn) {
      await api(`/admin/api/faqs/${verBtn.dataset.toggleVerifyFaq}/verify`, {
        method: 'PATCH',
        body: '{}',
      });
      showToast('อัปเดตสถานะยืนยัน FAQ แล้ว');
      await Promise.all([loadFaqs(), loadOverview()]);
      return;
    }
    const editBtn = e.target.closest('[data-edit-faq]');
    if (editBtn) {
      const faq = state.faqs.find((f) => f.id === Number(editBtn.dataset.editFaq));
      if (faq) openFaqModal(faq);
      return;
    }
    const delBtn = e.target.closest('[data-del-faq]');
    if (delBtn) {
      await api(`/admin/api/faqs/${delBtn.dataset.delFaq}`, { method: 'DELETE' });
      showToast('ลบ FAQ แล้ว');
      await Promise.all([loadFaqs(), loadOverview()]);
    }
  });

  document.getElementById('faq-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const faqId = document.getElementById('ff-id').value;
    const unansweredId = document.getElementById('ff-unanswered-id').value;
    const payload = {
      category: document.getElementById('ff-category').value,
      related_clinic_id: document.getElementById('ff-clinic').value || null,
      question_th: document.getElementById('ff-question').value.trim(),
      keywords: document
        .getElementById('ff-keywords')
        .value.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      answer_th: document.getElementById('ff-answer').value.trim(),
      verified: document.getElementById('ff-verified').checked,
      is_active: document.getElementById('ff-active').checked,
    };

    try {
      if (unansweredId) {
        await api(`/admin/api/unanswered/${unansweredId}/convert-faq`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      } else if (faqId) {
        await api(`/admin/api/faqs/${faqId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await api('/admin/api/faqs', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      document.getElementById('faq-modal').classList.add('hidden');
      showToast('บันทึก FAQ และอัปเดตดัชนีค้นหาเรียบร้อยแล้ว');
      await Promise.all([loadFaqs(), loadUnanswered(), loadOverview()]);
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + err.message);
    }
  });

  // --- Unanswered Inbox ---
  async function loadUnanswered() {
    state.unanswered = await api('/admin/api/unanswered');
    document.getElementById('inbox-tbody').innerHTML =
      state.unanswered.length === 0
        ? '<tr><td colspan="4" class="muted" style="text-align:center;padding:1.5rem;">🎉 ไม่มีคำถามค้างตรวจสอบ</td></tr>'
        : state.unanswered
            .map(
              (item) => `
        <tr>
          <td>${escapeHtml(new Date(item.created_at).toLocaleString('th-TH'))}</td>
          <td><strong>${escapeHtml(item.query_text)}</strong></td>
          <td><span class="badge badge-neutral">${escapeHtml(item.channel)}</span></td>
          <td style="text-align:right;">
            <button class="btn btn-sm btn-primary" data-convert-unanswered="${item.id}">+ แปลงเป็น FAQ</button>
            <button class="btn btn-sm btn-outline" data-dismiss-unanswered="${item.id}">ปิดเรื่อง</button>
          </td>
        </tr>
      `,
            )
            .join('');
  }

  document.getElementById('inbox-tbody').addEventListener('click', async (e) => {
    const convBtn = e.target.closest('[data-convert-unanswered]');
    if (convBtn) {
      const item = state.unanswered.find((u) => u.id === Number(convBtn.dataset.convertUnanswered));
      if (item) openFaqModal(null, item);
      return;
    }
    const disBtn = e.target.closest('[data-dismiss-unanswered]');
    if (disBtn) {
      await api(`/admin/api/unanswered/${disBtn.dataset.dismissUnanswered}`, {
        method: 'DELETE',
      });
      showToast('ปิดรายการแล้ว');
      await Promise.all([loadUnanswered(), loadOverview()]);
    }
  });

  // --- Settings & Backup ---
  async function loadSettings() {
    state.settings = await api('/admin/api/settings');
    const form = document.getElementById('settings-form');
    for (const el of form.elements) {
      if (el.name && state.settings[el.name] !== undefined) {
        el.value = state.settings[el.name];
      }
    }
  }

  document.getElementById('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {};
    for (const el of e.target.elements) {
      if (el.name) payload[el.name] = el.value.trim();
    }
    try {
      await api('/admin/api/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      showToast('บันทึกข้อมูลโรงพยาบาลเรียบร้อยแล้ว');
      await loadOverview();
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + err.message);
    }
  });

  document.getElementById('btn-restore-backup').addEventListener('click', async () => {
    const fileInput = document.getElementById('restore-file');
    const file = fileInput.files?.[0];
    if (!file) {
      showToast('กรุณาเลือกไฟล์ .json ก่อน');
      return;
    }
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      await api('/admin/api/restore', {
        method: 'POST',
        body: JSON.stringify(json),
      });
      fileInput.value = '';
      showToast('กู้คืนฐานข้อมูลสำเร็จแล้ว');
      await loadAllData();
    } catch (err) {
      showToast('กู้คืนไม่สำเร็จ: ' + err.message);
    }
  });

  // --- Live Staff Chat (Fast Helpdesk Console) ---
  function formatRelativeTime(iso) {
    if (!iso) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
    if (diffSec < 60) return 'เมื่อสักครู่';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)} น. ที่แล้ว`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} ชม. ที่แล้ว`;
    return new Date(iso).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
  }

  function formatRemainingExpiry(iso) {
    if (!iso) return '';
    const mins = Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60000));
    if (mins <= 0) return '';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h > 0 ? `คืนบอทอัตโนมัติใน ${h} ชม. ${m} น.` : `คืนบอทอัตโนมัติใน ${m} น.`;
  }

  function renderAvatarHtml(pictureUrl) {
    return pictureUrl
      ? `<img src="${escapeHtml(pictureUrl)}" alt="" loading="lazy" />`
      : '👤';
  }

  function renderLiveSessionsList() {
    const listEl = document.getElementById('livechat-sessions-list');
    if (!listEl) return;

    const q = state.lcSearch.trim().toLowerCase();
    const filtered = state.liveSessions.filter((s) => {
      if (state.lcFilter === 'human' && s.mode !== 'HUMAN') return false;
      if (state.lcFilter === 'unread' && !(s.unread_count > 0)) return false;
      if (q) {
        const hay = `${s.display_name} ${s.last_message} ${s.user_id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML =
        '<p class="muted" style="text-align:center;padding:1rem;">ไม่พบห้องแชทในตัวกรองนี้</p>';
      return;
    }

    listEl.innerHTML = filtered
      .map((s) => {
        const isSelected = s.user_id === state.selectedUserId;
        const isHuman = s.mode === 'HUMAN';
        const title = s.display_name || `ผู้ใช้ ${s.user_id.slice(0, 10)}…`;
        return `
          <div class="lc-session-item ${isSelected ? 'selected' : ''} ${isHuman ? 'human-waiting' : ''}" data-select-user="${escapeHtml(s.user_id)}">
            <div class="lc-avatar">${renderAvatarHtml(s.picture_url)}</div>
            <div class="lc-session-body">
              <div class="clinic-row-top">
                <strong style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(title)}</strong>
                <span class="muted" style="font-size:0.72rem;flex-shrink:0;">${escapeHtml(formatRelativeTime(s.last_message_at))}</span>
              </div>
              <div style="display:flex;gap:0.3rem;margin-top:0.2rem;flex-wrap:wrap;">
                ${s.unread_count > 0 ? `<span class="badge badge-closed">${s.unread_count} ใหม่</span>` : ''}
                ${isHuman ? '<span class="badge badge-warn">👩‍⚕️ โหมดพนักงาน</span>' : '<span class="badge badge-open">🤖 บอทดูแล</span>'}
              </div>
              <div class="muted" style="margin-top:0.25rem;font-size:0.82rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(s.last_message || '-')}</div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function loadLiveSessions(silent = false) {
    const data = await api('/admin/api/handover/sessions');
    state.liveSessions = data.sessions || [];
    const totalBadgeCount = Math.max(data.waitingCount || 0, data.totalUnread || 0);
    updateUnreadBadges(totalBadgeCount);

    const latestId = data.latestUserMsgId || 0;
    if (state.lastKnownUserMsgId !== null && latestId > state.lastKnownUserMsgId) {
      const newest = state.liveSessions.find((s) => s.unread_count > 0) || state.liveSessions[0];
      const who = (newest && newest.display_name) || 'ผู้ใช้งาน LINE';
      const preview = (newest && newest.last_message) || 'ส่งข้อความใหม่เข้ามา';
      const isHumanUrgent = newest && newest.mode === 'HUMAN';
      playNotificationChime(Boolean(isHumanUrgent));
      showClickableNotify(
        isHumanUrgent
          ? `🚨 ขอคุยกับเจ้าหน้าที่ — ${who}: ${preview}`
          : `💬 ข้อความใหม่จาก ${who}: ${preview}`,
        newest ? newest.user_id : null,
      );
      loadOverview().catch(() => {});
    }
    state.lastKnownUserMsgId = latestId;

    renderLiveSessionsList();

    if (
      state.selectedUserId &&
      (!silent || document.getElementById('tab-livechat').classList.contains('active'))
    ) {
      await loadSessionMessages(state.selectedUserId, silent);
    }
  }

  async function loadSessionMessages(userId, silent = false) {
    const switchingUser = state.selectedUserId !== userId;
    state.selectedUserId = userId;
    const shouldMarkRead =
      !silent || (document.visibilityState === 'visible' && document.hasFocus());
    const qs = shouldMarkRead ? '?markRead=1' : '?markRead=0';
    const data = await api(
      `/admin/api/handover/sessions/${encodeURIComponent(userId)}/messages${qs}`,
    );
    document.getElementById('livechat-empty').classList.add('hidden');
    document.getElementById('livechat-active').classList.remove('hidden');

    const s = data.session;
    document.getElementById('lc-user-avatar').innerHTML = renderAvatarHtml(s?.picture_url);
    document.getElementById('lc-user-name').textContent =
      (s && s.display_name) || `ผู้ใช้ ${userId.slice(0, 12)}…`;

    const remaining = s?.mode === 'HUMAN' ? formatRemainingExpiry(s.expires_at) : '';
    document.getElementById('lc-user-meta').innerHTML =
      s && s.mode === 'HUMAN'
        ? `<span class="badge badge-warn">👩‍⚕️ โหมดเจ้าหน้าที่ (บอทพักชั่วคราว)</span> ${remaining ? `<span style="margin-left:0.4rem;font-size:0.78rem;">${escapeHtml(remaining)}</span>` : ''}`
        : '<span class="badge badge-open">🤖 โหมดบอทอัตโนมัติ (พิมพ์ตอบได้เลย ระบบจะพักบอทให้อัตโนมัติ)</span>';

    const msgs = data.messages || [];
    const lastId = msgs.length > 0 ? msgs[msgs.length - 1].id : 0;
    const sig = `${userId}:${msgs.length}:${lastId}`;

    if (!switchingUser && sig === state.lcRenderedMsgSig) return;
    state.lcRenderedMsgSig = sig;

    const box = document.getElementById('lc-messages');
    const wasNearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;

    box.innerHTML = msgs
      .map((m) => {
        const cls =
          m.sender === 'staff'
            ? 'lc-msg-staff'
            : m.sender === 'bot'
              ? 'lc-msg-bot'
              : 'lc-msg-user';
        const label =
          m.sender === 'staff' ? '👩‍⚕️ เจ้าหน้าที่' : m.sender === 'bot' ? '🤖 บอท' : '👤 ผู้ป่วย';
        const timeStr = new Date(m.created_at).toLocaleTimeString('th-TH', {
          hour: '2-digit',
          minute: '2-digit',
        });
        return `
          <div class="lc-msg ${cls}">
            <div>${escapeHtml(m.message_text)}</div>
            <div class="lc-msg-meta">${label} • ${escapeHtml(timeStr)}</div>
          </div>
        `;
      })
      .join('');

    if (switchingUser || !silent || wasNearBottom) {
      box.scrollTop = box.scrollHeight;
    }
    if (switchingUser) {
      document.getElementById('lc-reply-input')?.focus();
    }
  }

  async function loadStaffTemplates() {
    const data = await api('/admin/api/handover/templates');
    state.staffTemplates = data.templates || [];
    renderStaffTemplates();
  }

  function renderStaffTemplates() {
    const bar = document.getElementById('lc-templates-bar');
    if (!bar) return;
    bar.innerHTML = state.staffTemplates
      .map(
        (t) => `
      <span class="lc-tpl-chip" data-use-tpl="${escapeHtml(t.id)}" title="${escapeHtml(t.text)}">
        <span>${escapeHtml(t.label)}</span>
        <span class="lc-tpl-del" data-del-tpl="${escapeHtml(t.id)}" title="ลบข้อความด่วน">✕</span>
      </span>
    `,
      )
      .join('');
  }

  async function sendLiveStaffReply({ text, clinicId, closeAndReturnToBot = false }) {
    if (!state.selectedUserId) return;
    const sendBtn = document.getElementById('lc-btn-send');
    if (sendBtn) sendBtn.disabled = true;
    try {
      await api(
        `/admin/api/handover/sessions/${encodeURIComponent(state.selectedUserId)}/reply`,
        {
          method: 'POST',
          body: JSON.stringify({ text, clinicId, closeAndReturnToBot }),
        },
      );
      showToast(
        closeAndReturnToBot
          ? '✅ ส่งข้อความและคืนให้บอทดูแลต่อเรียบร้อยแล้ว'
          : clinicId
            ? '📤 ส่งการ์ดข้อมูลคลินิกเข้า LINE เรียบร้อยแล้ว'
            : 'ส่งข้อความถึงผู้ป่วยบน LINE เรียบร้อยแล้ว',
      );
      state.lcRenderedMsgSig = '';
      await loadSessionMessages(state.selectedUserId, false);
      await loadLiveSessions(true);
    } catch (err) {
      showToast('ส่งไม่สำเร็จ: ' + err.message);
    } finally {
      if (sendBtn) sendBtn.disabled = false;
      document.getElementById('lc-reply-input')?.focus();
    }
  }

  document.getElementById('lc-search-input')?.addEventListener('input', (e) => {
    state.lcSearch = e.target.value || '';
    renderLiveSessionsList();
  });

  document.getElementById('lc-filter-row')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    state.lcFilter = btn.dataset.filter;
    document.querySelectorAll('.lc-filter-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    renderLiveSessionsList();
  });

  document.getElementById('lc-templates-bar')?.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-del-tpl]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.dataset.delTpl;
      const updated = state.staffTemplates.filter((t) => t.id !== id);
      await api('/admin/api/handover/templates', {
        method: 'PUT',
        body: JSON.stringify({ templates: updated }),
      });
      state.staffTemplates = updated;
      renderStaffTemplates();
      showToast('ลบข้อความด่วนแล้ว');
      return;
    }

    const chip = e.target.closest('[data-use-tpl]');
    if (!chip) return;
    const tpl = state.staffTemplates.find((t) => t.id === chip.dataset.useTpl);
    if (!tpl) return;

    const instant = document.getElementById('lc-instant-send')?.checked;
    if (instant) {
      await sendLiveStaffReply({ text: tpl.text });
    } else {
      const input = document.getElementById('lc-reply-input');
      input.value = tpl.text;
      input.focus();
    }
  });

  document.getElementById('btn-manage-templates')?.addEventListener('click', () => {
    document.getElementById('template-form').reset();
    document.getElementById('template-modal').classList.remove('hidden');
  });

  document.getElementById('template-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const label = document.getElementById('tf-label').value.trim();
    const text = document.getElementById('tf-text').value.trim();
    if (!label || !text) return;
    const updated = [
      ...state.staffTemplates,
      { id: 'tpl-' + Date.now().toString(36), label, text },
    ];
    try {
      await api('/admin/api/handover/templates', {
        method: 'PUT',
        body: JSON.stringify({ templates: updated }),
      });
      state.staffTemplates = updated;
      renderStaffTemplates();
      document.getElementById('template-modal').classList.add('hidden');
      showToast('เพิ่มข้อความตอบด่วนแล้ว');
    } catch (err) {
      showToast('บันทึกไม่สำเร็จ: ' + err.message);
    }
  });

  document.getElementById('lc-btn-send-clinic')?.addEventListener('click', async () => {
    const sel = document.getElementById('lc-clinic-select');
    const clinicId = sel.value;
    if (!clinicId) {
      showToast('กรุณาเลือกคลินิกก่อนกดส่งการ์ดครับ');
      return;
    }
    await sendLiveStaffReply({ clinicId });
    sel.value = '';
  });

  document.getElementById('btn-refresh-livechat')?.addEventListener('click', () => {
    state.lcRenderedMsgSig = '';
    loadLiveSessions().then(() => showToast('รีเฟรชคิวแชทแล้ว'));
  });

  document.getElementById('livechat-sessions-list')?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-select-user]');
    if (!item) return;
    loadSessionMessages(item.dataset.selectUser, false).then(() => loadLiveSessions(true));
  });

  document.getElementById('lc-reply-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      document.getElementById('lc-reply-form').requestSubmit();
    }
  });

  document.getElementById('lc-reply-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('lc-reply-input');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    await sendLiveStaffReply({ text, closeAndReturnToBot: false });
  });

  document.getElementById('lc-btn-send-close')?.addEventListener('click', async () => {
    const input = document.getElementById('lc-reply-input');
    const text =
      input.value.trim() ||
      'ยินดีให้บริการครับ หากมีข้อสงสัยเพิ่มเติมสามารถทักมาสอบถามได้ตลอด 24 ชม. ครับ';
    input.value = '';
    await sendLiveStaffReply({ text, closeAndReturnToBot: true });
  });

  document.getElementById('lc-btn-takeover')?.addEventListener('click', async () => {
    if (!state.selectedUserId) return;
    try {
      await api(`/admin/api/handover/sessions/${encodeURIComponent(state.selectedUserId)}/mode`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'HUMAN', notifyUser: true }),
      });
      showToast('พักบอทแล้ว — เจ้าหน้าที่สามารถพิมพ์ตอบได้โดยไม่โดนบอทแทรก');
      state.lcRenderedMsgSig = '';
      await loadSessionMessages(state.selectedUserId, false);
      await loadLiveSessions(true);
    } catch (err) {
      showToast('ผิดพลาด: ' + err.message);
    }
  });

  document.getElementById('lc-btn-return-bot')?.addEventListener('click', async () => {
    if (!state.selectedUserId) return;
    try {
      await api(`/admin/api/handover/sessions/${encodeURIComponent(state.selectedUserId)}/mode`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'BOT', notifyUser: true }),
      });
      showToast('ปิดเคสเรียบร้อย — คืนให้บอทดูแลต่อแล้ว');
      state.lcRenderedMsgSig = '';
      await loadSessionMessages(state.selectedUserId, false);
      await loadLiveSessions(true);
    } catch (err) {
      showToast('ผิดพลาด: ' + err.message);
    }
  });

  initAuth();
})();
