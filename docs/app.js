(function () {
  'use strict';

  const STORAGE_KEYS = Object.freeze({
    CREDS: 'odekake_pwa_creds_v1',
    CACHE: 'odekake_pwa_cache_v1',
    INSTALL_DISMISSED: 'odekake_pwa_install_dismissed_v1',
  });

  const THEME_META_COLORS = Object.freeze({
    warm: '#faf6f0',
    glass: '#ffffff',
    sheet: '#0ea5e9',
  });

  const TAB_KEYS = ['unjudged', 'this_weekend', 'next_weekend', 'long_term', 'permanent', 'considering'];

  const THEME_OPTIONS = [
    {
      id: 'warm',
      title: '案A：ウォーム・Bento',
      desc: '目に優しいクリーム背景＋大きめ角丸カード＋親指で押せる下部ナビバー（おすすめ）',
      swatches: ['#faf6f0', '#e05a3a', '#15803d'],
    },
    {
      id: 'glass',
      title: '案B：クリーン・グラス',
      desc: '白基調のミニマル高視認性＋すりガラス半透明バー（Apple/Airbnb風）',
      swatches: ['#f5f5f7', '#111827', '#db2777'],
    },
    {
      id: 'sheet',
      title: '案C：ネイティブ風シート',
      desc: '爽やかグラデーション＋超スリム一覧、タップで下から詳細シートがスライド表示',
      swatches: ['#0ea5e9', '#0d9488', '#f0f6fa'],
    },
  ];

  const AUTH = {
    userId: '',
    token: '',
    apiUrl: '',
    userLabel: '',
    partnerLabel: '',
    isPapa: false,
  };

  const STATE = {
    activeTab: 'unjudged',
    uiTheme: 'warm',
    today: '',
    childAge: '',
    periods: null,
    events: [],
    admin: null,
    busyEventIds: new Set(),
    expandedIds: new Set(),
    expandAll: false,
    sheetEventId: '',
    deferredInstallPrompt: null,
    filters: {
      rank: '',
      sort: 'rank',
      query: '',
      genre: '',
      partner: '',
      scope: '',
      hideNotInterested: true,
    },
    toastTimer: null,
  };

  // ============================================================
  // 初期化・Service Worker・認証ブートストラップ
  // ============================================================
  document.addEventListener('DOMContentLoaded', () => {
    registerServiceWorker();
    bindSetupEvents();
    bindInstallPromptEvents();
    bindStaticEvents();

    const ok = bootstrapAuthFromUrlOrStorage();
    if (!ok) {
      showSetupScreen('LINEで届いた個人専用リンクをタップすると、自動でアプリが接続されます。');
      return;
    }

    startAppShell();
  });

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  function isValidApiUrl(url) {
    const s = String(url || '').trim();
    return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/i.test(s);
  }

  function parseConnectionParams(searchOrUrl) {
    try {
      const u = String(searchOrUrl || '').trim();
      const params = /^https?:\/\//i.test(u)
        ? new URL(u).searchParams
        : new URLSearchParams(u);
      const userId = String(params.get('u') || '').trim();
      const token = String(params.get('token') || '').trim();
      const apiUrl = String(params.get('api') || '').trim();
      return { userId, token, apiUrl };
    } catch (e) {
      return { userId: '', token: '', apiUrl: '' };
    }
  }

  function loadStoredCreds() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CREDS);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || (obj.userId !== 'papa' && obj.userId !== 'mama') || !obj.token || !isValidApiUrl(obj.apiUrl)) {
        return null;
      }
      return obj;
    } catch (e) {
      return null;
    }
  }

  function saveStoredCreds(userId, token, apiUrl) {
    try {
      localStorage.setItem(STORAGE_KEYS.CREDS, JSON.stringify({ userId, token, apiUrl }));
    } catch (e) {
      // プライベートブラウジング等で保存不可でもメモリ上で動作を継続
    }
  }

  function clearStoredCredsAndCache() {
    try {
      localStorage.removeItem(STORAGE_KEYS.CREDS);
      localStorage.removeItem(STORAGE_KEYS.CACHE);
    } catch (e) {}
  }

  function applyAuthIdentity(userId, token, apiUrl) {
    AUTH.userId = userId;
    AUTH.token = token;
    AUTH.apiUrl = apiUrl;
    AUTH.isPapa = userId === 'papa';
    AUTH.userLabel = AUTH.isPapa ? 'トト' : 'カカ';
    AUTH.partnerLabel = AUTH.isPapa ? 'カカ' : 'トト';
    syncRoleUi();
  }

  function syncRoleUi() {
    const pill = document.getElementById('user-pill');
    if (pill) {
      pill.textContent = AUTH.userLabel;
      pill.className = 'user-pill ' + (AUTH.isPapa ? 'user-pill-papa' : 'user-pill-mama');
    }
    const adminTab = document.getElementById('tab-btn-admin');
    if (adminTab) adminTab.classList.toggle('hidden', !AUTH.isPapa);

    const bnavAdmin = document.getElementById('bnav-admin');
    const bnavPerm = document.getElementById('bnav-permanent');
    if (bnavAdmin) bnavAdmin.classList.toggle('hidden', !AUTH.isPapa);
    if (bnavPerm) bnavPerm.classList.toggle('hidden', AUTH.isPapa);
  }

  function bootstrapAuthFromUrlOrStorage() {
    const existing = loadStoredCreds();
    const fromUrl = parseConnectionParams(window.location.search);

    if ((fromUrl.userId === 'papa' || fromUrl.userId === 'mama') && fromUrl.token) {
      const apiUrl = isValidApiUrl(fromUrl.apiUrl)
        ? fromUrl.apiUrl
        : (existing ? existing.apiUrl : '');

      // URLバー・ブラウザ履歴からトークンを即座に消去する
      try {
        window.history.replaceState({}, document.title, window.location.pathname);
      } catch (e) {}

      if (apiUrl) {
        // ユーザーが切り替わった場合は古いキャッシュを破棄
        if (existing && existing.userId !== fromUrl.userId) {
          try { localStorage.removeItem(STORAGE_KEYS.CACHE); } catch (e) {}
        }
        saveStoredCreds(fromUrl.userId, fromUrl.token, apiUrl);
        applyAuthIdentity(fromUrl.userId, fromUrl.token, apiUrl);
        return true;
      }
    }

    if (existing) {
      applyAuthIdentity(existing.userId, existing.token, existing.apiUrl);
      return true;
    }
    return false;
  }

  function showSetupScreen(message) {
    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('setup-screen').classList.remove('hidden');
    const msgEl = document.getElementById('setup-message');
    if (msgEl && message) msgEl.textContent = message;
  }

  function startAppShell() {
    document.getElementById('setup-screen').classList.add('hidden');
    document.getElementById('app-shell').classList.remove('hidden');
    applyTheme(STATE.uiTheme);

    // 前回キャッシュがあれば即座に表示（体感0.1秒起動）しつつ裏で最新取得
    const cached = loadCachedAppData();
    if (cached) {
      hydrateAppData(cached, true);
    }
    loadAppData();
  }

  function bindSetupEvents() {
    const btn = document.getElementById('btn-setup-connect');
    const input = document.getElementById('setup-url-input');
    if (!btn || !input) return;

    btn.addEventListener('click', () => {
      const parsed = parseConnectionParams(input.value);
      if ((parsed.userId !== 'papa' && parsed.userId !== 'mama') || !parsed.token || !isValidApiUrl(parsed.apiUrl)) {
        showToast('URLの形式が正しくありません。LINEで届いた専用リンクをそのまま貼り付けてください。', 'error');
        return;
      }
      saveStoredCreds(parsed.userId, parsed.token, parsed.apiUrl);
      applyAuthIdentity(parsed.userId, parsed.token, parsed.apiUrl);
      input.value = '';
      startAppShell();
    });
  }

  function bindInstallPromptEvents() {
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    const banner = document.getElementById('install-banner');
    const btnInstall = document.getElementById('btn-pwa-install');
    const btnDismiss = document.getElementById('btn-pwa-dismiss');

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      STATE.deferredInstallPrompt = e;
      const dismissed = sessionStorage.getItem(STORAGE_KEYS.INSTALL_DISMISSED) === '1';
      if (!isStandalone && !dismissed && banner) {
        banner.classList.remove('hidden');
      }
    });

    window.addEventListener('appinstalled', () => {
      STATE.deferredInstallPrompt = null;
      if (banner) banner.classList.add('hidden');
      showToast('ホーム画面へアプリを追加しました！', 'success');
    });

    if (btnInstall) {
      btnInstall.addEventListener('click', () => {
        const promptEvt = STATE.deferredInstallPrompt;
        if (!promptEvt) return;
        promptEvt.prompt();
        promptEvt.userChoice.finally(() => {
          STATE.deferredInstallPrompt = null;
          if (banner) banner.classList.add('hidden');
        });
      });
    }

    if (btnDismiss) {
      btnDismiss.addEventListener('click', () => {
        try { sessionStorage.setItem(STORAGE_KEYS.INSTALL_DISMISSED, '1'); } catch (e) {}
        if (banner) banner.classList.add('hidden');
      });
    }
  }

  function applyTheme(theme) {
    const valid = ['warm', 'glass', 'sheet'].indexOf(theme) >= 0 ? theme : 'warm';
    STATE.uiTheme = valid;
    document.body.setAttribute('data-theme', valid);
    const metaTheme = document.getElementById('meta-theme-color');
    if (metaTheme) metaTheme.setAttribute('content', THEME_META_COLORS[valid] || '#faf6f0');
    if (valid !== 'sheet') closeDetailSheet();
  }

  function loadCachedAppData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CACHE);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || obj.userId !== AUTH.userId || !obj.data) return null;
      return obj.data;
    } catch (e) {
      return null;
    }
  }

  function saveCachedAppData(data) {
    try {
      localStorage.setItem(STORAGE_KEYS.CACHE, JSON.stringify({
        userId: AUTH.userId,
        savedAt: Date.now(),
        data,
      }));
    } catch (e) {}
  }

  function bindStaticEvents() {
    document.getElementById('btn-refresh').addEventListener('click', () => loadAppData());

    document.getElementById('tab-nav').addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (!btn) return;
      switchTab(btn.getAttribute('data-tab'));
    });

    const bnav = document.getElementById('bottom-nav');
    if (bnav) {
      bnav.addEventListener('click', (e) => {
        const btn = e.target.closest('.bnav-btn');
        if (!btn) return;
        switchTab(btn.getAttribute('data-tab'));
      });
    }

    const sheetBackdrop = document.getElementById('detail-sheet-backdrop');
    document.getElementById('btn-close-sheet').addEventListener('click', closeDetailSheet);
    sheetBackdrop.addEventListener('click', (e) => {
      if (e.target === sheetBackdrop) closeDetailSheet();
    });
    document.getElementById('detail-sheet-body').addEventListener('click', onEventListClick);

    document.getElementById('rank-pills').addEventListener('click', (e) => {
      const btn = e.target.closest('.pill-btn');
      if (!btn) return;
      STATE.filters.rank = btn.getAttribute('data-rank') || '';
      document.querySelectorAll('#rank-pills .pill-btn').forEach((b) => {
        b.classList.toggle('active', (b.getAttribute('data-rank') || '') === STATE.filters.rank);
      });
      renderEventList();
    });

    document.getElementById('sort-select').addEventListener('change', (e) => {
      STATE.filters.sort = e.target.value || 'rank';
      renderEventList();
    });

    document.getElementById('btn-toggle-advanced').addEventListener('click', () => {
      const panel = document.getElementById('filter-advanced');
      const btn = document.getElementById('btn-toggle-advanced');
      const opening = panel.classList.contains('hidden');
      panel.classList.toggle('hidden', !opening);
      btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
    });

    document.getElementById('filter-query').addEventListener('input', (e) => {
      STATE.filters.query = e.target.value || '';
      renderEventList();
    });
    document.getElementById('filter-genre').addEventListener('change', (e) => {
      STATE.filters.genre = e.target.value || '';
      renderEventList();
    });
    document.getElementById('filter-partner').addEventListener('change', (e) => {
      STATE.filters.partner = e.target.value || '';
      renderEventList();
    });
    document.getElementById('filter-scope').addEventListener('change', (e) => {
      STATE.filters.scope = e.target.value || '';
      renderEventList();
    });
    document.getElementById('chk-hide-no').addEventListener('change', (e) => {
      STATE.filters.hideNotInterested = !!e.target.checked;
      renderEventList();
    });

    document.getElementById('btn-toggle-expand-all').addEventListener('click', () => {
      STATE.expandAll = !STATE.expandAll;
      if (!STATE.expandAll) STATE.expandedIds.clear();
      document.getElementById('btn-toggle-expand-all').textContent = STATE.expandAll ? 'コンパクト表示' : '詳細全開';
      renderEventList();
    });

    document.getElementById('btn-reset-filters').addEventListener('click', resetFilters);

    const topBtn = document.getElementById('btn-scroll-top');
    window.addEventListener('scroll', () => {
      topBtn.classList.toggle('hidden', window.scrollY < 320);
    }, { passive: true });
    topBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

    document.getElementById('event-list').addEventListener('click', onEventListClick);

    const adminEl = document.getElementById('admin-panel');
    if (adminEl) {
      adminEl.addEventListener('click', onAdminClick);
      adminEl.addEventListener('submit', onAdminSubmit);
    }
  }

  function resetFilters() {
    STATE.filters.rank = '';
    STATE.filters.query = '';
    STATE.filters.genre = '';
    STATE.filters.partner = '';
    STATE.filters.scope = '';
    STATE.filters.hideNotInterested = true;

    document.querySelectorAll('#rank-pills .pill-btn').forEach((b) => {
      b.classList.toggle('active', (b.getAttribute('data-rank') || '') === '');
    });
    document.getElementById('filter-query').value = '';
    document.getElementById('filter-genre').value = '';
    document.getElementById('filter-partner').value = '';
    document.getElementById('filter-scope').value = '';
    document.getElementById('chk-hide-no').checked = true;
    renderEventList();
  }

  // ============================================================
  // GAS JSON API 通信ラッパー（CORS プリフライト回避の text/plain POST）
  // ============================================================
  function callServer(fnName, args) {
    if (!AUTH.apiUrl || !AUTH.userId || !AUTH.token) {
      return Promise.reject(new Error('接続情報が未設定です。'));
    }
    return fetch(AUTH.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      credentials: 'omit',
      redirect: 'follow',
      body: JSON.stringify({
        action: fnName,
        userId: AUTH.userId,
        token: AUTH.token,
        args: args || [],
      }),
    })
      .then((res) => {
        const ct = res.headers.get('content-type') || 'unknown';
        return res.text().then((text) => ({ ok: res.ok, status: res.status, ct, text }));
      })
      .then(({ ok, status, ct, text }) => {
        if (!ok) throw new Error(`サーバー応答エラー (HTTP ${status})`);
        let json;
        try {
          json = JSON.parse(text);
        } catch (e) {
          const preview = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80);
          throw new Error(`サーバー応答の解析に失敗しました [${ct}]: ${preview || '(空)'}`);
        }
        if (!json || json.ok !== true) {
          const err = new Error((json && json.error) || '通信エラーが発生しました。');
          err.authError = !!(json && json.authError);
          throw err;
        }
        return json.data;
      });
  }

  function hydrateAppData(data, fromCache) {
    if (!data) return;
    STATE.today = data.today || '';
    STATE.childAge = data.childAge;
    STATE.periods = data.periods || null;
    STATE.events = Array.isArray(data.events) ? data.events : [];
    STATE.admin = data.admin || null;
    if (data.userLabel) AUTH.userLabel = data.userLabel;
    if (data.partnerLabel) AUTH.partnerLabel = data.partnerLabel;
    if (typeof data.isPapa === 'boolean') AUTH.isPapa = data.isPapa;
    syncRoleUi();
    if (data.uiTheme) applyTheme(data.uiTheme);

    document.getElementById('loading-box').classList.add('hidden');
    renderPeriodBar();
    populateGenreOptions();
    updateTabCounts();
    renderActiveView();
    if (STATE.sheetEventId) renderDetailSheet(STATE.sheetEventId);

    if (!fromCache && data.recoveredCount > 0) {
      showToast(`処理中だったカレンダー状態 ${data.recoveredCount} 件を自動復旧しました`, 'success');
    }
  }

  function loadAppData() {
    const btnRefresh = document.getElementById('btn-refresh');
    const refreshIcon = document.getElementById('refresh-icon');
    const loadingBox = document.getElementById('loading-box');
    const errorBox = document.getElementById('error-box');
    const eventList = document.getElementById('event-list');
    const filterBar = document.getElementById('filter-bar');
    const adminPanel = document.getElementById('admin-panel');

    btnRefresh.disabled = true;
    if (refreshIcon) refreshIcon.classList.add('spinning');
    errorBox.classList.add('hidden');
    if (!STATE.events.length) {
      loadingBox.classList.remove('hidden');
      eventList.classList.add('hidden');
      filterBar.classList.add('hidden');
      if (adminPanel) adminPanel.classList.add('hidden');
    }

    callServer('apiGetAppData', [])
      .then((data) => {
        saveCachedAppData(data);
        hydrateAppData(data, false);
      })
      .catch((err) => {
        loadingBox.classList.add('hidden');
        if (err && err.authError) {
          clearStoredCredsAndCache();
          showSetupScreen('認証に失敗しました。トークンが更新されている可能性があるため、LINEで届いた最新の専用リンクから開き直してください。');
          return;
        }
        if (STATE.events.length) {
          showToast(`最新データの取得に失敗しました：${err.message}`, 'error');
        } else {
          errorBox.textContent = `読み込みに失敗しました：${err.message}`;
          errorBox.classList.remove('hidden');
        }
      })
      .finally(() => {
        btnRefresh.disabled = false;
        if (refreshIcon) refreshIcon.classList.remove('spinning');
      });
  }

  function populateGenreOptions() {
    const select = document.getElementById('filter-genre');
    const current = STATE.filters.genre;
    const genreCounts = {};
    STATE.events.forEach((ev) => {
      const g = (ev.genre || '').trim();
      if (g) genreCounts[g] = (genreCounts[g] || 0) + 1;
    });
    const genres = Object.keys(genreCounts).sort((a, b) => genreCounts[b] - genreCounts[a]);
    select.innerHTML = '<option value="">すべてのジャンル</option>'
      + genres.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)} (${genreCounts[g]})</option>`).join('');
    if (current && genreCounts[current]) select.value = current;
    else STATE.filters.genre = '';
  }

  // ============================================================
  // タブ切替・件数・再分類
  // ============================================================
  function switchTab(tabKey) {
    if (!tabKey) return;
    if (tabKey === 'admin' && !AUTH.isPapa) return;
    STATE.activeTab = tabKey;

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      const active = btn.getAttribute('data-tab') === tabKey;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('.bnav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tabKey);
    });

    closeDetailSheet();
    renderActiveView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderPeriodBar() {
    const el = document.getElementById('period-bar');
    if (!STATE.periods) {
      el.textContent = '';
      return;
    }
    const p = STATE.periods;
    el.textContent = `今週末: ${shortDate(p.thisWeekendStart)}〜${shortDate(p.thisWeekendEnd)} ／ 翌週末: ${shortDate(p.nextWeekendStart)}〜${shortDate(p.nextWeekendEnd)}`;
  }

  function updateTabCounts() {
    const counts = { unjudged: 0, this_weekend: 0, next_weekend: 0, long_term: 0, permanent: 0, considering: 0 };
    STATE.events.forEach((ev) => {
      (ev.tabs || []).forEach((t) => {
        if (counts[t] !== undefined) counts[t]++;
      });
    });
    TAB_KEYS.forEach((k) => {
      const el = document.querySelector(`.tab-count[data-count="${k}"]`);
      if (el) el.textContent = String(counts[k]);
      const bel = document.querySelector(`.bnav-badge[data-bcount="${k}"]`);
      if (bel) {
        bel.textContent = counts[k] > 99 ? '99+' : String(counts[k]);
        bel.classList.toggle('is-zero', counts[k] === 0);
      }
    });
  }

  function renderActiveView() {
    const eventList = document.getElementById('event-list');
    const filterBar = document.getElementById('filter-bar');
    const adminPanel = document.getElementById('admin-panel');

    if (STATE.activeTab === 'admin' && AUTH.isPapa) {
      eventList.classList.add('hidden');
      filterBar.classList.add('hidden');
      if (adminPanel) {
        adminPanel.classList.remove('hidden');
        renderAdminPanel();
      }
      return;
    }

    if (adminPanel) adminPanel.classList.add('hidden');
    filterBar.classList.remove('hidden');
    document.getElementById('wrap-hide-no').classList.toggle('hidden', STATE.activeTab === 'unjudged');
    eventList.classList.remove('hidden');
    renderEventList();
  }

  function isLongTermClient(startDate, endDate) {
    if (!startDate || !endDate || endDate <= startDate) return false;
    const ms = new Date(`${endDate}T00:00:00+09:00`).getTime() - new Date(`${startDate}T00:00:00+09:00`).getTime();
    return Math.round(ms / (24 * 60 * 60 * 1000)) + 1 >= 7;
  }

  function mergeUpdatedEvent(rawEv) {
    if (!rawEv || !rawEv.event_id) return;
    const idx = STATE.events.findIndex((e) => e.event_id === rawEv.event_id);
    if (idx < 0) return;

    const myStatusKey = AUTH.isPapa ? 'status_papa' : 'status_mama';
    const partnerStatusKey = AUTH.isPapa ? 'status_mama' : 'status_papa';
    const myStatus = rawEv[myStatusKey] || '未判定';
    const partnerStatus = rawEv[partnerStatusKey] || '未判定';
    const isPermanent = (rawEv.event_kind || 'イベント') === '常設';
    const isCalRegistered = rawEv.cal_status_papa === '登録済み';
    const hasAlert = String(rawEv.change_alert || '').toUpperCase() === 'TRUE';

    const p = STATE.periods || {};
    const startDate = rawEv.date_start || '';
    const endDate = rawEv.date_end || startDate;
    const isLongTerm = !isPermanent && isLongTermClient(startDate, endDate);

    const inThis = !isPermanent && !isLongTerm && rangesOverlap(startDate, endDate, p.thisWeekendStart, p.thisWeekendEnd);
    const inNext = !isPermanent && !isLongTerm && rangesOverlap(startDate, endDate, p.nextWeekendStart, p.nextWeekendEnd);
    const inLongTerm = !isPermanent && (isLongTerm || (p.nextWeekendEnd && (startDate > p.nextWeekendEnd || (!inThis && !inNext && endDate > p.nextWeekendEnd))));

    const tabs = [];
    if (myStatus === '未判定') tabs.push('unjudged');
    if (inThis) tabs.push('this_weekend');
    if (inNext) tabs.push('next_weekend');
    if (inLongTerm) tabs.push('long_term');
    if (isPermanent) tabs.push('permanent');
    if (myStatus === '行く' || myStatus === '興味ある' || isCalRegistered) tabs.push('considering');

    STATE.events[idx] = Object.assign({}, STATE.events[idx], rawEv, {
      is_long_term: isLongTerm,
      change_alert_bool: hasAlert,
      both_go: myStatus === '行く' && partnerStatus === '行く',
      tabs,
    });

    // キャッシュも最新化
    saveCachedAppData({
      today: STATE.today,
      childAge: STATE.childAge,
      uiTheme: STATE.uiTheme,
      userLabel: AUTH.userLabel,
      partnerLabel: AUTH.partnerLabel,
      isPapa: AUTH.isPapa,
      periods: STATE.periods,
      events: STATE.events,
      admin: STATE.admin,
    });

    updateTabCounts();
    renderActiveView();
    if (STATE.sheetEventId === rawEv.event_id) {
      renderDetailSheet(rawEv.event_id);
    }
  }

  function rangesOverlap(aStart, aEnd, bStart, bEnd) {
    if (!aStart || !bStart) return false;
    return aStart <= bEnd && bStart <= (aEnd || aStart);
  }

  // ============================================================
  // 絞り込み・並び替え ＆ イベントカード描画
  // ============================================================
  function getFilteredAndSortedEvents() {
    const tabEvents = STATE.events.filter((ev) => (ev.tabs || []).indexOf(STATE.activeTab) >= 0);
    const f = STATE.filters;
    const q = f.query.trim().toLowerCase();
    const myStatusKey = AUTH.isPapa ? 'status_papa' : 'status_mama';
    const partnerStatusKey = AUTH.isPapa ? 'status_mama' : 'status_papa';

    const filtered = tabEvents.filter((ev) => {
      if (f.rank && String(ev.rank || '').toUpperCase() !== f.rank) return false;
      if (f.genre && (ev.genre || '') !== f.genre) return false;

      if (STATE.activeTab !== 'unjudged' && f.hideNotInterested) {
        if ((ev[myStatusKey] || '未判定') === '興味なし' && ev.cal_status_papa !== '登録済み') return false;
      }

      if (f.partner === 'both_go' && !ev.both_go) return false;
      if (f.partner === 'positive') {
        const ps = ev[partnerStatusKey] || '未判定';
        if (ps !== '行く' && ps !== '興味ある') return false;
      }

      if (f.scope === 'short' && (ev.event_kind === '常設' || ev.is_long_term)) return false;
      if (f.scope === 'long' && !ev.is_long_term) return false;
      if (f.scope === 'perm' && ev.event_kind !== '常設') return false;

      if (q) {
        const hay = [
          ev.event_name, ev.venue_name, ev.address, ev.area_travel_note,
          ev.genre, ev.kid_appeal, ev.notes, ev.comment_papa, ev.comment_mama,
        ].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    const rankOrder = { S: 1, A: 2, B: 3 };
    const confOrder = { '確定': 1, '告知あり': 2, '要確認': 3 };
    const matchScore = (ev) => {
      let sc = 0;
      if (ev.cal_status_papa === '登録済み') sc += 100;
      if (ev.both_go) sc += 50;
      const ms = ev[myStatusKey] || '未判定';
      const ps = ev[partnerStatusKey] || '未判定';
      if (ms === '行く') sc += 20;
      else if (ms === '興味ある') sc += 10;
      if (ps === '行く') sc += 15;
      else if (ps === '興味ある') sc += 8;
      return sc;
    };

    filtered.sort((a, b) => {
      if (AUTH.isPapa && a.change_alert_bool !== b.change_alert_bool) {
        return a.change_alert_bool ? -1 : 1;
      }
      if (f.sort === 'match') {
        const diff = matchScore(b) - matchScore(a);
        if (diff !== 0) return diff;
      }
      if (f.sort === 'date') {
        const aPerm = a.event_kind === '常設';
        const bPerm = b.event_kind === '常設';
        if (aPerm !== bPerm) return aPerm ? 1 : -1;
        if (!aPerm && a.date_start !== b.date_start) return a.date_start < b.date_start ? -1 : 1;
        const ra = rankOrder[a.rank] || 9;
        const rb = rankOrder[b.rank] || 9;
        if (ra !== rb) return ra - rb;
        return String(a.event_name || '').localeCompare(String(b.event_name || ''), 'ja');
      }
      const ra = rankOrder[a.rank] || 9;
      const rb = rankOrder[b.rank] || 9;
      if (ra !== rb) return ra - rb;
      const aPerm = a.event_kind === '常設';
      const bPerm = b.event_kind === '常設';
      if (aPerm !== bPerm) return aPerm ? 1 : -1;
      if (!aPerm && a.date_start !== b.date_start) return a.date_start < b.date_start ? -1 : 1;
      const ca = confOrder[a.confidence] || 9;
      const cb = confOrder[b.confidence] || 9;
      if (ca !== cb) return ca - cb;
      return String(a.event_name || '').localeCompare(String(b.event_name || ''), 'ja');
    });

    return { totalInTab: tabEvents.length, items: filtered };
  }

  function updateFilterIndicators(totalInTab, shownCount) {
    const f = STATE.filters;
    const hasAdv = !!(f.query.trim() || f.genre || f.partner || f.scope);
    const hasAny = hasAdv || !!f.rank || (STATE.activeTab !== 'unjudged' && !f.hideNotInterested);

    document.getElementById('active-filter-badge').classList.toggle('hidden', !hasAdv);
    document.getElementById('btn-reset-filters').classList.toggle('hidden', !hasAny);
    document.getElementById('filter-count-label').textContent = totalInTab === shownCount
      ? `${shownCount}件表示`
      : `${totalInTab}件中 ${shownCount}件表示`;
  }

  function renderEventList() {
    const container = document.getElementById('event-list');
    const { totalInTab, items } = getFilteredAndSortedEvents();
    updateFilterIndicators(totalInTab, items.length);

    if (!items.length) {
      const msg = totalInTab > 0
        ? '絞り込み条件に一致するイベントがありません（「クリア」で全件表示）'
        : emptyMessageForTab(STATE.activeTab);
      container.innerHTML = `<div class="empty-box">${escapeHtml(msg)}</div>`;
      return;
    }

    container.innerHTML = items.map(renderEventCardHtml).join('');
  }

  function emptyMessageForTab(tab) {
    const map = {
      unjudged: '未判定のイベントはありません 🎉',
      this_weekend: '今週末の単発イベントはありません',
      next_weekend: '翌週末の単発イベントはありません',
      long_term: '長期開催・先の日程のイベントはありません',
      permanent: '常設スポットの候補はありません',
      considering: '検討中または登録済みのイベントはまだありません',
    };
    return map[tab] || '表示できるイベントがありません';
  }

  function renderEventCardHtml(ev) {
    const id = ev.event_id;
    const busy = STATE.busyEventIds.has(id);
    const disabledAttr = busy ? ' disabled' : '';
    const isPerm = ev.event_kind === '常設';
    const isSheetMode = STATE.uiTheme === 'sheet';
    const myStatus = AUTH.isPapa ? (ev.status_papa || '未判定') : (ev.status_mama || '未判定');
    const myComment = AUTH.isPapa ? (ev.comment_papa || '') : (ev.comment_mama || '');
    const partnerStatus = AUTH.isPapa ? (ev.status_mama || '未判定') : (ev.status_papa || '未判定');
    const partnerComment = AUTH.isPapa ? (ev.comment_mama || '') : (ev.comment_papa || '');
    const calStatus = ev.cal_status_papa || '未登録';
    const isCalRegistered = calStatus === '登録済み';
    const isCalProcessing = calStatus === '登録処理中' || calStatus === '取消処理中';

    const isExpanded = !isSheetMode && (STATE.expandAll || STATE.expandedIds.has(id) || ev.change_alert_bool);
    const showCalInline = AUTH.isPapa && !isSheetMode && (
      isExpanded || STATE.activeTab === 'considering' || isCalRegistered || isCalProcessing || myStatus === '行く'
    );

    const cardClasses = ['event-card'];
    if (ev.rank) cardClasses.push(`rank-border-${escapeHtml(ev.rank)}`);
    if (ev.both_go) cardClasses.push('card-both-go');
    if (ev.event_status === '中止') cardClasses.push('card-cancelled');

    const alertHtml = renderAlertBannerHtml(ev, disabledAttr);
    const badgesHtml = renderBadgesHtml(ev, isPerm, isCalRegistered, isCalProcessing, calStatus);

    const dateDisplay = formatEventDateTime(ev);
    const shortVenue = [ev.venue_name, ev.area_travel_note].filter((v) => v).join('（') + (ev.venue_name && ev.area_travel_note ? '）' : '');
    const feeShort = ev.fee || '料金要確認';

    const hasPartnerInfo = partnerStatus !== '未判定' || !!partnerComment;
    const partnerCompactHtml = hasPartnerInfo
      ? `<div class="partner-inline">
           <span>${escapeHtml(AUTH.partnerLabel)}:</span>
           ${renderJudgeChip(partnerStatus)}
           ${partnerComment ? `<span class="partner-inline-memo">「${escapeHtml(partnerComment)}」</span>` : ''}
         </div>`
      : '';

    const safeUrl = sanitizeDisplayUrl(ev.source_url);

    const headActionAttr = isSheetMode ? ` data-action="open-sheet" data-id="${escapeHtml(id)}"` : '';
    const detailAction = isSheetMode ? 'open-sheet' : 'toggle-detail';
    const detailBtnLabel = isSheetMode
      ? (myComment ? '詳細・メモあり ›' : '詳細を見る ›')
      : (isExpanded ? '詳細を閉じる ▲' : myComment ? '詳細・メモあり ▾' : '詳細・メモ・URL ▾');

    const inlineDetailsHtml = isSheetMode ? '' : renderDetailsBodyHtml(ev, myComment, partnerStatus, partnerComment, disabledAttr, isExpanded);
    const calHtml = showCalInline ? renderPapaCalendarSection(ev, busy, isCalRegistered, isCalProcessing) : '';

    return `
      <article class="${cardClasses.join(' ')}" data-event-id="${escapeHtml(id)}">
        ${alertHtml}
        <div class="card-tappable-head"${headActionAttr}>
          <div class="badge-row">${badgesHtml}</div>
          <h2 class="event-title">${escapeHtml(ev.event_name)}</h2>

          <div class="summary-lines">
            <div class="summary-line">
              <span>📅 ${escapeHtml(dateDisplay)}</span>
              <span>💰 ${escapeHtml(feeShort)}</span>
            </div>
            <div class="summary-line">
              <span>📍 ${escapeHtml(shortVenue || ev.address || '会場未定')}</span>
            </div>
          </div>

          ${ev.kid_appeal ? `<div class="summary-appeal">${escapeHtml(ev.kid_appeal)}</div>` : ''}
          ${partnerCompactHtml}
        </div>

        <div class="judge-buttons">
          <button type="button" class="judge-btn ${myStatus === '行く' ? 'selected-go' : ''}" data-action="judge" data-id="${escapeHtml(id)}" data-value="行く"${disabledAttr}>行く</button>
          <button type="button" class="judge-btn ${myStatus === '興味ある' ? 'selected-interested' : ''}" data-action="judge" data-id="${escapeHtml(id)}" data-value="興味ある"${disabledAttr}>興味ある</button>
          <button type="button" class="judge-btn ${myStatus === '興味なし' ? 'selected-no' : ''}" data-action="judge" data-id="${escapeHtml(id)}" data-value="興味なし"${disabledAttr}>興味なし</button>
        </div>

        <div class="card-footer-bar">
          <button type="button" class="detail-toggle-btn ${myComment ? 'has-memo' : ''}" data-action="${detailAction}" data-id="${escapeHtml(id)}">
            ${detailBtnLabel}
          </button>
          ${safeUrl && !isExpanded ? `<a class="source-link" style="font-size:12px;" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">公式（別タブ）↗</a>` : ''}
        </div>

        ${inlineDetailsHtml}
        ${calHtml}
      </article>`;
  }

  function renderAlertBannerHtml(ev, disabledAttr) {
    if (!ev.change_alert_bool) return '';
    const ackBtn = AUTH.isPapa
      ? `<button type="button" class="btn btn-warn" data-action="ack-alert" data-id="${escapeHtml(ev.event_id)}"${disabledAttr}>内容を確認済みにする</button>`
      : '';
    return `
      <div class="alert-banner">
        <div class="alert-banner-text">⚠️ 登録済みイベントが「${escapeHtml(ev.event_status)}」に変更されました（カレンダー予定は自動変更されません）。</div>
        ${ackBtn}
      </div>`;
  }

  function renderBadgesHtml(ev, isPerm, isCalRegistered, isCalProcessing, calStatus) {
    const badges = [];
    if (ev.rank) badges.push(`<span class="badge badge-rank-${escapeHtml(ev.rank)}">ランク${escapeHtml(ev.rank)}</span>`);
    if (ev.genre) badges.push(`<span class="badge badge-genre">${escapeHtml(ev.genre)}</span>`);
    if (isPerm) badges.push('<span class="badge badge-perm">常設</span>');
    else if (ev.is_long_term) badges.push('<span class="badge badge-long">長期開催</span>');
    if (ev.event_status && ev.event_status !== '開催予定') badges.push(renderEventStatusBadge(ev.event_status));
    if (ev.confidence) badges.push(renderConfidenceBadge(ev.confidence));
    if (ev.both_go) badges.push('<span class="badge badge-both-go">★ 両者一致</span>');
    if (isCalRegistered) badges.push('<span class="badge badge-cal-registered">📅 トト登録済</span>');
    else if (isCalProcessing) badges.push(`<span class="badge badge-cal-progress">📅 ${escapeHtml(calStatus)}</span>`);
    else if (calStatus === '登録失敗') badges.push('<span class="badge badge-cal-failed">📅 登録失敗</span>');
    return badges.join('');
  }

  function renderDetailsBodyHtml(ev, myComment, partnerStatus, partnerComment, disabledAttr, isVisible) {
    const id = ev.event_id;
    const safeUrl = sanitizeDisplayUrl(ev.source_url);
    const linkHtml = safeUrl
      ? `<span class="source-link-group">
           <a class="source-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">公式ページを別タブで開く ↗</a>
           <button type="button" class="copy-url-btn" data-action="copy-url" data-url="${escapeHtml(safeUrl)}">URLコピー</button>
         </span>`
      : '<span>公式URLなし</span>';
    const checkedHtml = ev.last_checked_at ? `<span>確認: ${escapeHtml(ev.last_checked_at)}</span>` : '';

    return `
      <div class="card-details ${isVisible ? '' : 'hidden'}">
        <div class="meta-list">
          ${ev.address ? `<div class="meta-item"><span class="meta-label">住所</span><span class="meta-value">${escapeHtml(ev.address)}</span></div>` : ''}
          <div class="meta-item"><span class="meta-label">予約・整理券</span><span class="meta-value">${escapeHtml(ev.reservation || '要確認')}</span></div>
          <div class="meta-item"><span class="meta-label">開催状態</span><span class="meta-value">${escapeHtml(ev.event_status || '開催予定')}</span></div>
          <div class="meta-item"><span class="meta-label">${escapeHtml(AUTH.partnerLabel)}の判定</span><span class="meta-value">${renderJudgeChip(partnerStatus)}${partnerComment ? ` ${escapeHtml(partnerComment)}` : ''}</span></div>
        </div>

        ${ev.notes ? `<div class="notes-box"><strong>注意事項：</strong>${escapeHtml(ev.notes)}</div>` : ''}

        <div class="source-row">
          ${linkHtml}
          ${checkedHtml}
        </div>

        <div class="memo-row">
          <input type="text" class="memo-input" data-memo-for="${escapeHtml(id)}" value="${escapeHtml(myComment)}" placeholder="${escapeHtml(AUTH.userLabel)}のメモ（任意）" maxlength="500"${disabledAttr}>
          <button type="button" class="memo-save-btn" data-action="save-memo" data-id="${escapeHtml(id)}"${disabledAttr}>メモ保存</button>
        </div>
      </div>`;
  }

  // ============================================================
  // 案C：ボトムシート表示・操作
  // ============================================================
  function openDetailSheet(eventId) {
    STATE.sheetEventId = eventId;
    renderDetailSheet(eventId);
    document.getElementById('detail-sheet-backdrop').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeDetailSheet() {
    STATE.sheetEventId = '';
    const backdrop = document.getElementById('detail-sheet-backdrop');
    if (backdrop) backdrop.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function renderDetailSheet(eventId) {
    const body = document.getElementById('detail-sheet-body');
    const ev = STATE.events.find((x) => x.event_id === eventId);
    if (!ev || !body) {
      closeDetailSheet();
      return;
    }

    const busy = STATE.busyEventIds.has(eventId);
    const disabledAttr = busy ? ' disabled' : '';
    const isPerm = ev.event_kind === '常設';
    const myStatus = AUTH.isPapa ? (ev.status_papa || '未判定') : (ev.status_mama || '未判定');
    const myComment = AUTH.isPapa ? (ev.comment_papa || '') : (ev.comment_mama || '');
    const partnerStatus = AUTH.isPapa ? (ev.status_mama || '未判定') : (ev.status_papa || '未判定');
    const partnerComment = AUTH.isPapa ? (ev.comment_mama || '') : (ev.comment_papa || '');
    const calStatus = ev.cal_status_papa || '未登録';
    const isCalRegistered = calStatus === '登録済み';
    const isCalProcessing = calStatus === '登録処理中' || calStatus === '取消処理中';
    const dateDisplay = formatEventDateTime(ev);
    const shortVenue = [ev.venue_name, ev.area_travel_note].filter((v) => v).join('（') + (ev.venue_name && ev.area_travel_note ? '）' : '');

    body.innerHTML = `
      <div data-event-id="${escapeHtml(eventId)}">
        ${renderAlertBannerHtml(ev, disabledAttr)}
        <div class="badge-row">${renderBadgesHtml(ev, isPerm, isCalRegistered, isCalProcessing, calStatus)}</div>
        <h2 class="event-title" style="font-size:17px;">${escapeHtml(ev.event_name)}</h2>

        <div class="summary-lines">
          <div class="summary-line"><span>📅 ${escapeHtml(dateDisplay)}</span><span>💰 ${escapeHtml(ev.fee || '料金要確認')}</span></div>
          <div class="summary-line"><span>📍 ${escapeHtml(shortVenue || ev.address || '会場未定')}</span></div>
        </div>
        ${ev.kid_appeal ? `<div class="summary-appeal">${escapeHtml(ev.kid_appeal)}</div>` : ''}

        <div class="judge-buttons" style="margin-bottom:10px;">
          <button type="button" class="judge-btn ${myStatus === '行く' ? 'selected-go' : ''}" data-action="judge" data-id="${escapeHtml(eventId)}" data-value="行く"${disabledAttr}>行く</button>
          <button type="button" class="judge-btn ${myStatus === '興味ある' ? 'selected-interested' : ''}" data-action="judge" data-id="${escapeHtml(eventId)}" data-value="興味ある"${disabledAttr}>興味ある</button>
          <button type="button" class="judge-btn ${myStatus === '興味なし' ? 'selected-no' : ''}" data-action="judge" data-id="${escapeHtml(eventId)}" data-value="興味なし"${disabledAttr}>興味なし</button>
        </div>

        ${renderDetailsBodyHtml(ev, myComment, partnerStatus, partnerComment, disabledAttr, true)}
        ${AUTH.isPapa ? renderPapaCalendarSection(ev, busy, isCalRegistered, isCalProcessing) : ''}
      </div>`;
  }

  function renderPapaCalendarSection(ev, busy, isCalRegistered, isCalProcessing) {
    const id = ev.event_id;
    const dis = (busy || isCalProcessing) ? ' disabled' : '';

    if (isCalRegistered) {
      return `
        <div class="cal-section">
          <div class="cal-reg-info">📅 トトのカレンダーに登録済み${ev.cal_reg_at_papa ? `（${escapeHtml(ev.cal_reg_at_papa)}）` : ''}</div>
          <div class="cal-controls">
            <button type="button" class="btn btn-danger-outline btn-sm" data-action="cal-cancel" data-id="${escapeHtml(id)}"${dis}>
              カレンダーから取消
            </button>
          </div>
        </div>`;
    }

    if (isCalProcessing) {
      return `
        <div class="cal-section">
          <div class="cal-controls">
            <button type="button" class="btn btn-secondary btn-sm" disabled>${escapeHtml(ev.cal_status_papa)}...</button>
          </div>
        </div>`;
    }

    const isPerm = ev.event_kind === '常設';
    const defaultDate = (STATE.periods && STATE.periods.thisWeekendStart) || STATE.today || '';
    const datePickerHtml = isPerm
      ? `<label class="cal-date-wrap">訪問日: <input type="date" class="cal-date-input" data-visit-date-for="${escapeHtml(id)}" value="${escapeHtml(defaultDate)}"${dis}></label>`
      : '';

    return `
      <div class="cal-section">
        <div class="cal-controls">
          ${datePickerHtml}
          <button type="button" class="btn btn-cal btn-sm" data-action="cal-register" data-id="${escapeHtml(id)}"${dis}>
            📅 トトのカレンダーに登録
          </button>
        </div>
      </div>`;
  }

  function renderEventStatusBadge(st) {
    const cls = st === '内容変更'
      ? 'badge-status-changed'
      : st === '中止'
        ? 'badge-status-cancelled'
        : st === '確認待ち'
          ? 'badge-status-pending'
          : 'badge-status-ok';
    return `<span class="badge ${cls}">${escapeHtml(st || '開催予定')}</span>`;
  }

  function renderConfidenceBadge(conf) {
    const cls = conf === '確定'
      ? 'badge-conf-ok'
      : conf === '告知あり'
        ? 'badge-conf-mid'
        : 'badge-conf-low';
    return `<span class="badge ${cls}">${escapeHtml(conf)}</span>`;
  }

  function renderJudgeChip(status) {
    const cls = status === '行く'
      ? 'judge-chip-go'
      : status === '興味ある'
        ? 'judge-chip-interested'
        : status === '興味なし'
          ? 'judge-chip-no'
          : 'judge-chip-none';
    return `<span class="judge-chip ${cls}">${escapeHtml(status || '未判定')}</span>`;
  }

  function formatEventDateTime(ev) {
    if (ev.event_kind === '常設') {
      return ev.time_text ? `常設（${ev.time_text}）` : '常設';
    }
    const start = formatJpDate(ev.date_start);
    const end = ev.date_end && ev.date_end !== ev.date_start ? `〜${formatJpDate(ev.date_end)}` : '';
    const timePart = ev.time_text
      ? ` ${ev.time_text}`
      : ev.time_type === '終日'
        ? '（終日）'
        : ev.time_type === '未定'
          ? '（時間未確認）'
          : '';
    return `${start}${end}${timePart}`;
  }

  // ============================================================
  // イベントカード・シート操作ハンドラ
  // ============================================================
  function onEventListClick(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn || btn.disabled) return;

    const action = btn.getAttribute('data-action');
    if (action === 'copy-url') {
      copyTextToClipboard(btn.getAttribute('data-url') || '');
      return;
    }

    const eventId = btn.getAttribute('data-id');
    if (!eventId) return;

    if (action === 'open-sheet') {
      openDetailSheet(eventId);
      return;
    }

    if (action === 'toggle-detail') {
      if (STATE.expandedIds.has(eventId)) STATE.expandedIds.delete(eventId);
      else STATE.expandedIds.add(eventId);
      renderEventList();
      return;
    }

    if (STATE.busyEventIds.has(eventId)) return;

    const scopeRoot = btn.closest('#detail-sheet-body') || btn.closest('.event-card') || document;
    if (action === 'judge') {
      const value = btn.getAttribute('data-value');
      const memoEl = scopeRoot.querySelector(`.memo-input[data-memo-for="${cssEscape(eventId)}"]`);
      const ev = STATE.events.find((x) => x.event_id === eventId);
      const fallbackComment = ev ? (AUTH.isPapa ? ev.comment_papa : ev.comment_mama) : '';
      const comment = memoEl ? memoEl.value : (fallbackComment || '');
      handleSaveJudgement(eventId, value, comment);
    } else if (action === 'save-memo') {
      const ev = STATE.events.find((x) => x.event_id === eventId);
      const curJudge = ev ? (AUTH.isPapa ? ev.status_papa : ev.status_mama) : '未判定';
      const memoEl = scopeRoot.querySelector(`.memo-input[data-memo-for="${cssEscape(eventId)}"]`);
      const comment = memoEl ? memoEl.value : '';
      handleSaveJudgement(eventId, curJudge || '未判定', comment);
    } else if (action === 'cal-register' && AUTH.isPapa) {
      handleCalendarRegister(eventId, scopeRoot);
    } else if (action === 'cal-cancel' && AUTH.isPapa) {
      handleCalendarCancel(eventId);
    } else if (action === 'ack-alert' && AUTH.isPapa) {
      handleAckAlert(eventId);
    }
  }

  function setEventBusy(eventId, busy) {
    if (busy) STATE.busyEventIds.add(eventId);
    else STATE.busyEventIds.delete(eventId);
    document.querySelectorAll(`[data-event-id="${cssEscape(eventId)}"]`).forEach((wrap) => {
      wrap.querySelectorAll('button, input').forEach((el) => {
        const act = el.getAttribute('data-action');
        if (act !== 'toggle-detail' && act !== 'open-sheet' && act !== 'copy-url') el.disabled = busy;
      });
    });
  }

  function handleSaveJudgement(eventId, judgement, comment) {
    setEventBusy(eventId, true);
    callServer('apiSaveJudgement', [eventId, judgement, comment])
      .then((res) => {
        STATE.busyEventIds.delete(eventId);
        if (res && res.event) mergeUpdatedEvent(res.event);
        showToast(`「${judgement}」で保存しました`, 'success');
      })
      .catch((err) => {
        setEventBusy(eventId, false);
        showToast(`保存に失敗しました：${err.message}`, 'error');
      });
  }

  function handleCalendarRegister(eventId, scopeRoot) {
    const ev = STATE.events.find((x) => x.event_id === eventId);
    if (!ev) return;

    let visitDate = '';
    if (ev.event_kind === '常設') {
      const dateInput = (scopeRoot || document).querySelector(`.cal-date-input[data-visit-date-for="${cssEscape(eventId)}"]`);
      visitDate = dateInput ? dateInput.value : '';
      if (!visitDate) {
        showToast('常設スポットは訪問予定日を選択してください', 'error');
        return;
      }
    }

    setEventBusy(eventId, true);
    callServer('apiRegisterCalendar', [eventId, visitDate])
      .then((res) => {
        STATE.busyEventIds.delete(eventId);
        if (res && res.event) mergeUpdatedEvent(res.event);
        showToast('トトのGoogleカレンダーへ登録しました', 'success');
      })
      .catch((err) => {
        setEventBusy(eventId, false);
        showToast(`カレンダー登録失敗：${err.message}`, 'error');
      });
  }

  function handleCalendarCancel(eventId) {
    const ev = STATE.events.find((x) => x.event_id === eventId);
    const name = ev ? ev.event_name : 'このイベント';
    openConfirmModal(
      'カレンダー登録の取消',
      `「${name}」をトトのGoogleカレンダーから削除します。よろしいですか？`,
      '取消を実行',
    ).then((ok) => {
      if (!ok) return;
      setEventBusy(eventId, true);
      callServer('apiCancelCalendar', [eventId])
        .then((res) => {
          STATE.busyEventIds.delete(eventId);
          if (res && res.event) mergeUpdatedEvent(res.event);
          showToast('カレンダー予定を取り消しました', 'success');
        })
        .catch((err) => {
          setEventBusy(eventId, false);
          showToast(`カレンダー取消失敗：${err.message}`, 'error');
        });
    });
  }

  function handleAckAlert(eventId) {
    setEventBusy(eventId, true);
    callServer('apiAcknowledgeChangeAlert', [eventId])
      .then((res) => {
        STATE.busyEventIds.delete(eventId);
        if (res && res.event) mergeUpdatedEvent(res.event);
        showToast('変更警告を確認済みにしました', 'success');
      })
      .catch((err) => {
        setEventBusy(eventId, false);
        showToast(`更新に失敗しました：${err.message}`, 'error');
      });
  }

  // ============================================================
  // 管理者タブ（トトのみ）
  // ============================================================
  function renderAdminPanel() {
    const el = document.getElementById('admin-panel');
    if (!el || !AUTH.isPapa) return;
    const admin = STATE.admin;
    if (!admin) {
      el.innerHTML = '<div class="empty-box">管理データを読み込み中です...</div>';
      return;
    }

    const pendingProposals = (admin.proposals || []).filter((p) => !p.approval_status || p.approval_status === '未決定');

    el.innerHTML = `
      <div class="admin-card">
        <h2>🎨 デザインテーマ切替（トト・カカ共通反映）</h2>
        <p class="admin-note">タップするだけで画面全体のデザイン・操作スタイルを即座に切り替えられます。</p>
        <div class="theme-grid">
          ${THEME_OPTIONS.map((t) => `
            <button type="button" class="theme-choice ${STATE.uiTheme === t.id ? 'is-active' : ''}" data-admin-action="set-theme" data-theme-id="${t.id}">
              <div class="theme-swatches">${t.swatches.map((c) => `<span class="swatch" style="background:${c};"></span>`).join('')}</div>
              <div class="theme-title">${escapeHtml(t.title)}</div>
              <div class="theme-desc">${escapeHtml(t.desc)}</div>
              ${STATE.uiTheme === t.id ? '<span class="theme-active-tag">適用中</span>' : ''}
            </button>`).join('')}
        </div>
      </div>

      <div class="admin-card">
        <h2>イベント手動収集・データ整理</h2>
        <p class="admin-note">
          定期実行（毎週水曜20時台）を待たずに収集を実行したり、既存データの重複・対象外（年齢外・16時以降）を一括整理できます。
        </p>
        <div class="admin-btn-group">
          <button type="button" class="btn btn-primary btn-sm" data-admin-action="manual-collect">手動再収集を実行</button>
          <button type="button" class="btn btn-secondary btn-sm" data-admin-action="dedup-events">重複イベントを整理</button>
          <button type="button" class="btn btn-secondary btn-sm" data-admin-action="cleanup-filtered">年齢外・16時以降を整理</button>
        </div>
      </div>

      <div class="admin-card">
        <h2>月次AI改定案（未決定: ${pendingProposals.length}件）</h2>
        <p class="admin-note">毎月1日の分析結果を確認し、承認した項目のみルール・情報源へ反映します。</p>
        ${renderProposalsHtml(admin.proposals || [])}
      </div>

      <div class="admin-card">
        <h2>最新の収集実行履歴（Run_Logs）</h2>
        ${renderRunLogsHtml(admin.runLogs || [])}
      </div>

      <div class="admin-card">
        <h2>現在の好みプロファイル（Preference_Profile）</h2>
        <pre class="profile-pre">${escapeHtml((admin.profile && admin.profile.active_rules_text) || '未設定')}</pre>
      </div>

      <div class="admin-card">
        <h2>固定巡回ソース（Sources）</h2>
        <form id="add-source-form" class="source-form">
          <input type="text" name="source_name" class="form-input" placeholder="ソース名（例：〇〇市イベント）" required maxlength="100">
          <input type="text" name="url_or_domain" class="form-input" placeholder="URL または ドメイン（例：example.jp）" required maxlength="500">
          <select name="fetch_mode" class="form-select">
            <option value="AI_SITE_SEARCH">AI_SITE_SEARCH（ドメイン指定AI検索）</option>
            <option value="DIRECT_HTML">DIRECT_HTML（HTML直接取得）</option>
          </select>
          <input type="text" name="target_genre" class="form-input" placeholder="対象ジャンル（任意）" maxlength="100">
          <button type="submit" class="btn btn-primary btn-sm">ソースを追加</button>
        </form>
        <div class="admin-list">
          ${(admin.sources || []).map((s) => `
            <div class="admin-row">
              <div class="admin-row-main">
                <div class="admin-row-title">${escapeHtml(s.source_name)}</div>
                <div class="admin-row-sub">${escapeHtml(s.fetch_mode)} ／ ${escapeHtml(s.url_or_domain)}${s.target_genre ? ` ／ ${escapeHtml(s.target_genre)}` : ''}</div>
              </div>
              <button type="button" class="btn btn-sm ${s.enabled_bool ? 'btn-primary' : 'btn-secondary'}"
                data-admin-action="toggle-master" data-sheet="sources" data-row="${s.row}" data-next="${s.enabled_bool ? '0' : '1'}">
                ${s.enabled_bool ? '有効' : '無効'}
              </button>
            </div>`).join('') || '<p class="admin-note">ソースがありません</p>'}
        </div>
      </div>

      <div class="admin-card">
        <h2>検索興味カテゴリ（Interests）</h2>
        <div class="admin-list">
          ${(admin.interests || []).map((it) => `
            <div class="admin-row">
              <div class="admin-row-main">
                <div class="admin-row-title">[${escapeHtml(it.rank)}] ${escapeHtml(it.category)}</div>
                <div class="admin-row-sub">${escapeHtml(it.keywords)}</div>
              </div>
              <button type="button" class="btn btn-sm ${it.enabled_bool ? 'btn-primary' : 'btn-secondary'}"
                data-admin-action="toggle-master" data-sheet="interests" data-row="${it.row}" data-next="${it.enabled_bool ? '0' : '1'}">
                ${it.enabled_bool ? '有効' : '無効'}
              </button>
            </div>`).join('') || '<p class="admin-note">カテゴリがありません</p>'}
        </div>
      </div>

      <div class="admin-card">
        <h2>地域別ローカル検索エリア（Areas）</h2>
        <form id="add-area-form" class="source-form">
          <input type="text" name="area_name" class="form-input" placeholder="エリア名（例：阿蘇・南阿蘇エリア）" required maxlength="100">
          <input type="text" name="keywords" class="form-input" placeholder="地名・拠点キーワード（カンマ区切り）" required maxlength="500">
          <button type="submit" class="btn btn-primary btn-sm">エリアを追加</button>
        </form>
        <div class="admin-list">
          ${(admin.areas || []).map((ar) => `
            <div class="admin-row">
              <div class="admin-row-main">
                <div class="admin-row-title">${escapeHtml(ar.area_name)}</div>
                <div class="admin-row-sub">${escapeHtml(ar.keywords)}</div>
              </div>
              <button type="button" class="btn btn-sm ${ar.enabled_bool ? 'btn-primary' : 'btn-secondary'}"
                data-admin-action="toggle-master" data-sheet="areas" data-row="${ar.row}" data-next="${ar.enabled_bool ? '0' : '1'}">
                ${ar.enabled_bool ? '有効' : '無効'}
              </button>
            </div>`).join('') || '<p class="admin-note">エリアがありません</p>'}
        </div>
      </div>

      <div class="admin-card">
        <h2>認証トークン再発行・端末設定</h2>
        <p class="admin-note">URLが漏れた場合などにトークンを再発行します。セキュリティ上、新しいURLは画面に表示せずGASエディタの実行ログに出力します。</p>
        <div class="admin-btn-group">
          <button type="button" class="btn btn-danger-outline btn-sm" data-admin-action="regen-token" data-target="mama">カカのみ再発行</button>
          <button type="button" class="btn btn-danger-outline btn-sm" data-admin-action="regen-token" data-target="papa">トトのみ再発行</button>
          <button type="button" class="btn btn-danger btn-sm" data-admin-action="regen-token" data-target="both">両方再発行</button>
          <button type="button" class="btn btn-secondary btn-sm" data-admin-action="reset-device">この端末の接続を解除</button>
        </div>
      </div>
    `;
  }

  function renderRunLogsHtml(logs) {
    if (!logs.length) return '<p class="admin-note">実行履歴はまだありません。</p>';
    return `<div class="admin-list">${logs.map((l) => `
      <div class="admin-row">
        <div class="admin-row-main">
          <div class="admin-row-title">${escapeHtml(l.run_at)} ［${escapeHtml(l.status)}］</div>
          <div class="admin-row-sub">対象: ${escapeHtml(l.target_start || '-')}〜${escapeHtml(l.target_end || '-')} ／ 新規:${escapeHtml(l.fetched_count || '0')} 更新:${escapeHtml(l.updated_count || '0')}</div>
          ${l.api_usage ? `<div class="admin-row-sub">${escapeHtml(l.api_usage)}</div>` : ''}
          ${l.error_log ? `<div class="admin-row-sub" style="color:#b91c1c;">エラー: ${escapeHtml(l.error_log)}</div>` : ''}
        </div>
      </div>`).join('')}</div>`;
  }

  function renderProposalsHtml(proposals) {
    if (!proposals.length) return '<p class="admin-note">改定案はまだありません。</p>';
    const curRules = (STATE.admin && STATE.admin.profile && STATE.admin.profile.active_rules_text) || '';
    return proposals.map((p) => {
      const isPending = !p.approval_status || p.approval_status === '未決定';
      let sources = [];
      try {
        const parsed = p.proposed_sources_json ? JSON.parse(p.proposed_sources_json) : [];
        if (Array.isArray(parsed)) sources = parsed;
      } catch (e) {
        sources = [];
      }

      const sourcesHtml = sources.length
        ? `<div class="admin-row-sub" style="margin:8px 0 4px;font-weight:700;">追加ソース候補（${sources.length}件）：</div>
           <div class="admin-list" style="margin-bottom:8px;">
             ${sources.map((s) => `
               <div class="admin-row" style="padding:8px;">
                 <div class="admin-row-main">
                   <div class="admin-row-title">${escapeHtml(s.source_name || '')}</div>
                   <div class="admin-row-sub">${escapeHtml(s.fetch_mode || 'AI_SITE_SEARCH')} ／ ${escapeHtml(s.url_or_domain || '')}${s.target_genre ? ` ／ ${escapeHtml(s.target_genre)}` : ''}</div>
                   ${s.reason ? `<div class="admin-row-sub">理由：${escapeHtml(s.reason)}</div>` : ''}
                 </div>
               </div>`).join('')}
           </div>`
        : '';

      const diffCompareHtml = isPending && p.proposed_rules_text && curRules
        ? `<details style="margin:8px 0;">
             <summary style="font-size:12px;color:var(--text-sub);cursor:pointer;">現行ルールと比較する</summary>
             <pre class="profile-pre" style="margin-top:6px;">${escapeHtml(curRules)}</pre>
           </details>`
        : '';

      const actions = isPending
        ? `<div class="admin-btn-group" style="margin-top:10px;">
             <button type="button" class="btn btn-primary btn-sm" data-admin-action="decide-proposal" data-id="${escapeHtml(p.proposal_id)}" data-decision="承認">承認して反映</button>
             <button type="button" class="btn btn-secondary btn-sm" data-admin-action="decide-proposal" data-id="${escapeHtml(p.proposal_id)}" data-decision="却下">却下</button>
           </div>`
        : `<div class="admin-row-sub" style="margin-top:6px;">状態：${escapeHtml(p.approval_status)}（${escapeHtml(p.decided_at || '')}）</div>`;

      return `
        <div class="proposal-box">
          <div class="admin-row-title">${escapeHtml(p.created_at)}</div>
          <div class="admin-row-sub" style="margin:6px 0;white-space:pre-wrap;">${escapeHtml(p.analysis_summary || '')}</div>
          ${p.proposed_rules_text ? `<div class="admin-row-sub" style="margin:6px 0 4px;font-weight:700;">改定案ルール：</div><pre class="profile-pre">${escapeHtml(p.proposed_rules_text)}</pre>` : ''}
          ${diffCompareHtml}
          ${sourcesHtml}
          ${actions}
        </div>`;
    }).join('');
  }

  function onAdminClick(e) {
    const btn = e.target.closest('[data-admin-action]');
    if (!btn || btn.disabled || !AUTH.isPapa) return;
    const action = btn.getAttribute('data-admin-action');

    if (action === 'set-theme') {
      const nextTheme = btn.getAttribute('data-theme-id');
      if (!nextTheme || nextTheme === STATE.uiTheme) return;
      const prevTheme = STATE.uiTheme;
      applyTheme(nextTheme);
      renderAdminPanel();
      callServer('apiSetUiTheme', [nextTheme])
        .then(() => {
          const found = THEME_OPTIONS.find((t) => t.id === nextTheme);
          showToast(`デザインを「${found ? found.title : nextTheme}」に切り替えました`, 'success');
        })
        .catch((err) => {
          applyTheme(prevTheme);
          renderAdminPanel();
          showToast(`テーマ変更に失敗しました：${err.message}`, 'error');
        });
    } else if (action === 'manual-collect') {
      openConfirmModal('手動再収集の実行', 'イベント収集を手動で開始しますか？', '開始する').then((ok) => {
        if (!ok) return;
        btn.disabled = true;
        callServer('apiTriggerManualCollection', [])
          .then((res) => {
            showToast(res.message || '実行しました', res.ok ? 'success' : '');
            if (res.ok) loadAppData();
          })
          .catch((err) => showToast(err.message, 'error'))
          .finally(() => { btn.disabled = false; });
      });
    } else if (action === 'dedup-events') {
      btn.disabled = true;
      callServer('apiDeduplicateEvents', [])
        .then((res) => {
          showToast((res && res.message) || '整理しました', 'success');
          if (res && res.removedCount > 0) loadAppData();
        })
        .catch((err) => showToast(err.message, 'error'))
        .finally(() => { btn.disabled = false; });
    } else if (action === 'cleanup-filtered') {
      openConfirmModal(
        '対象外イベントの整理',
        '未判定・未登録のイベントから、年齢対象外（小学生以上限定等）および16:00以降開始のイベントを削除します。よろしいですか？',
        '整理を実行',
      ).then((ok) => {
        if (!ok) return;
        btn.disabled = true;
        callServer('apiCleanupIrrelevantEvents', [])
          .then((res) => {
            showToast((res && res.message) || '整理しました', 'success');
            if (res && res.removedCount > 0) loadAppData();
          })
          .catch((err) => showToast(err.message, 'error'))
          .finally(() => { btn.disabled = false; });
      });
    } else if (action === 'toggle-master') {
      const sheet = btn.getAttribute('data-sheet');
      const row = Number(btn.getAttribute('data-row'));
      const next = btn.getAttribute('data-next') === '1';
      btn.disabled = true;
      callServer('apiToggleMasterEnabled', [sheet, row, next])
        .then(() => {
          const list = sheet === 'sources'
            ? STATE.admin.sources
            : sheet === 'areas'
              ? STATE.admin.areas
              : STATE.admin.interests;
          const item = list.find((x) => x.row === row);
          if (item) {
            item.enabled_bool = next;
            item.enabled = next ? 'TRUE' : 'FALSE';
          }
          renderAdminPanel();
          showToast(next ? '有効にしました' : '無効にしました', 'success');
        })
        .catch((err) => {
          btn.disabled = false;
          showToast(err.message, 'error');
        });
    } else if (action === 'decide-proposal') {
      const pid = btn.getAttribute('data-id');
      const decision = btn.getAttribute('data-decision');
      openConfirmModal(`改定案の${decision}`, `この改定案を「${decision}」しますか？`, decision).then((ok) => {
        if (!ok) return;
        btn.disabled = true;
        callServer('apiDecideProposal', [pid, decision])
          .then((res) => {
            showToast(res.message || '処理しました', res.ok ? 'success' : '');
            if (res.ok) loadAppData();
          })
          .catch((err) => showToast(err.message, 'error'))
          .finally(() => { btn.disabled = false; });
      });
    } else if (action === 'regen-token') {
      const target = btn.getAttribute('data-target');
      const targetLabel = target === 'mama' ? 'カカ' : target === 'papa' ? 'トト' : 'トト・カカ両方';
      openConfirmModal(
        '認証トークンの再発行',
        `${targetLabel} の認証トークンを再発行します。\n古いURLは即時使えなくなります。新しいURLはGASエディタの実行ログから確認してください。`,
        '再発行する',
      ).then((ok) => {
        if (!ok) return;
        btn.disabled = true;
        callServer('apiRegenerateTokens', [target === 'both' ? '' : target])
          .then((res) => {
            showToast(res.message || '再発行しました', 'success');
          })
          .catch((err) => showToast(err.message, 'error'))
          .finally(() => { btn.disabled = false; });
      });
    } else if (action === 'reset-device') {
      openConfirmModal(
        'この端末の接続解除',
        'この端末に保存されている認証情報を削除します。再度利用するにはLINEで届いた専用リンクから開いてください。',
        '解除する',
      ).then((ok) => {
        if (!ok) return;
        clearStoredCredsAndCache();
        showSetupScreen('この端末の接続を解除しました。再度使うにはLINEの専用リンクをタップしてください。');
      });
    }
  }

  function onAdminSubmit(e) {
    const form = e.target;
    if (!form || !AUTH.isPapa) return;
    if (form.id === 'add-source-form') {
      e.preventDefault();
      const submitBtn = form.querySelector('button[type="submit"]');
      const payload = {
        source_name: form.source_name.value,
        url_or_domain: form.url_or_domain.value,
        fetch_mode: form.fetch_mode.value,
        target_genre: form.target_genre.value,
      };
      submitBtn.disabled = true;
      callServer('apiAddSource', [payload])
        .then((res) => {
          if (res && res.admin) STATE.admin = res.admin;
          renderAdminPanel();
          showToast('情報源を追加しました', 'success');
        })
        .catch((err) => {
          submitBtn.disabled = false;
          showToast(err.message, 'error');
        });
    } else if (form.id === 'add-area-form') {
      e.preventDefault();
      const submitBtn = form.querySelector('button[type="submit"]');
      const payload = {
        area_name: form.area_name.value,
        keywords: form.keywords.value,
      };
      submitBtn.disabled = true;
      callServer('apiAddArea', [payload])
        .then((res) => {
          if (res && res.admin) STATE.admin = res.admin;
          renderAdminPanel();
          showToast('検索エリアを追加しました', 'success');
        })
        .catch((err) => {
          submitBtn.disabled = false;
          showToast(err.message, 'error');
        });
    }
  }

  // ============================================================
  // モーダル・トースト・クリップボード・ユーティリティ
  // ============================================================
  function copyTextToClipboard(text) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => showToast('URLをコピーしました', 'success'))
        .catch(() => fallbackCopy(text));
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast('URLをコピーしました', 'success');
    } catch (e) {
      showToast('コピーに失敗しました', 'error');
    }
  }

  function openConfirmModal(title, message, okLabel) {
    return new Promise((resolve) => {
      const backdrop = document.getElementById('confirm-modal');
      const titleEl = document.getElementById('modal-title');
      const msgEl = document.getElementById('modal-message');
      const okBtn = document.getElementById('modal-ok');
      const cancelBtn = document.getElementById('modal-cancel');

      titleEl.textContent = title;
      msgEl.textContent = message;
      okBtn.textContent = okLabel || '実行する';
      backdrop.classList.remove('hidden');

      const cleanup = (result) => {
        backdrop.classList.add('hidden');
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        backdrop.removeEventListener('click', onBackdrop);
        resolve(result);
      };
      const onOk = () => cleanup(true);
      const onCancel = () => cleanup(false);
      const onBackdrop = (ev) => { if (ev.target === backdrop) cleanup(false); };

      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      backdrop.addEventListener('click', onBackdrop);
    });
  }

  function showToast(message, type) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.className = 'toast' + (type === 'error' ? ' toast-error' : type === 'success' ? ' toast-success' : '');
    if (STATE.toastTimer) clearTimeout(STATE.toastTimer);
    STATE.toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 3400);
  }

  function escapeHtml(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeDisplayUrl(u) {
    const s = String(u || '').trim();
    return /^https?:\/\/[^\s<>"']+$/i.test(s) ? s : '';
  }

  function formatJpDate(dateStr) {
    if (!dateStr) return '未定';
    const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return dateStr;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const w = ['日', '月', '火', '水', '木', '金', '土'][d.getDay()];
    return `${Number(m[2])}/${Number(m[3])}(${w})`;
  }

  function shortDate(dateStr) {
    return formatJpDate(dateStr);
  }

  function cssEscape(s) {
    return String(s).replace(/["\\]/g, '\\$&');
  }
})();
