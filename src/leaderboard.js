const $ = id => document.getElementById(id);
const GUEST_KEY = 'ri-rank.guest.v1';
const PENDING_KEY = 'ri-rank.pending.v2';
const BOARD_LIMIT = 20;
const VEHICLES = { bike: '自行车', scooter: '电瓶车' };
const MEDALS = [null, ['gold', '金牌'], ['silver', '银牌'], ['bronze', '铜牌']];

function tabValue(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function setTabValue(key, value) {
  try { sessionStorage.setItem(key, value); } catch { /* In-memory play still works. */ }
}

export function createLeaderboard({ apiBase, onlineUrl, formatTime }) {
  const nameDialog = $('score-name-dialog');
  const apiRoot = apiBase ? new URL(String(apiBase).replace(/\/?$/, '/'), document.baseURI) : null;
  const pending = new Map();
  let profile = null;
  let profileKnown = false;
  let profileRequest = null;
  let profileVersion = 0;
  let saveInProgress = false;
  let activeRun = null;
  let resultRun = null;
  let boardRequest = 0;
  let startAfterName = null;

  function time(ms) {
    const wholeSeconds = formatTime(Math.floor(ms / 1000)).split('.')[0];
    return wholeSeconds + '.' + String(ms % 1000).padStart(3, '0');
  }

  async function api(path, payload) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const options = { credentials: 'same-origin', cache: 'no-store', signal: controller.signal };
      if (payload !== undefined) {
        Object.assign(options, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      }
      const response = await fetch(new URL(path, apiRoot), options);
      if (!response.ok) {
        if (response.status === 401) {
          profileVersion++;
          profile = null;
          profileKnown = false;
          displayProfile();
        }
        const body = await response.json().catch(() => ({}));
        const error = new Error(body.message || '排行榜暂时无法连接。');
        error.status = response.status;
        throw error;
      }
      return await response.json();
    } finally { clearTimeout(timeout); }
  }

  function displayProfile() {
    $('score-garage-name').textContent = profile ? '昵称 · ' + profile.nickname : '设置昵称参与排名';
    $('score-name-edit').setAttribute('aria-label', profile ? '修改昵称，当前为' + profile.nickname : '设置昵称');
    for (const vehicle of Object.keys(VEHICLES)) {
      const line = $('score-' + vehicle + '-me');
      line.hidden = !profile;
      if (profile) {
        const best = profile.bests?.[vehicle];
        line.textContent = best == null ? '个人暂无成绩' : '个人最快 ' + time(best);
      }
      for (const row of $('score-' + vehicle + '-body').rows) {
        row.classList.toggle('score-mine', row.cells[1].textContent === profile?.nickname);
      }
    }
  }

  function readProfile() {
    if (!profileRequest) {
      const version = profileVersion;
      profileRequest = api('me').then(({ player }) => {
        if (version === profileVersion) {
          profile = player;
          profileKnown = true;
          displayProfile();
        }
        return profile;
      }).finally(() => { profileRequest = null; });
    }
    return profileRequest;
  }

  function openName() {
    if (nameDialog.open || document.body.dataset.phase !== 'ready') return;
    $('score-name-title').textContent = profile ? '修改骑手昵称' : '取个骑手昵称';
    $('score-nickname').value = profile?.nickname ?? '';
    $('score-name-error').textContent = '';
    $('score-guest').textContent = profile ? '取消' : '游客试玩';
    nameDialog.showModal();
    $('score-nickname').focus();
  }

  function closeName(continueRide) {
    const start = startAfterName;
    startAfterName = null;
    nameDialog.close();
    if (continueRide && start) start();
  }

  function dismissName(asGuest = false) {
    if (saveInProgress) return;
    if (asGuest && !profile) setTabValue(GUEST_KEY, '1');
    closeName(asGuest);
  }

  function requestStart(start) {
    if (apiRoot && profileKnown && !profile && !tabValue(GUEST_KEY) && document.body.dataset.phase === 'ready') {
      startAfterName = start;
      openName();
      return;
    }
    start();
  }

  async function saveName(event) {
    event.preventDefault();
    if (saveInProgress) return;
    const input = $('score-nickname');
    const nickname = input.value.normalize('NFKC').trim();
    if (!nickname || [...nickname].length > 16 || /\p{C}/u.test(nickname)) {
      $('score-name-error').textContent = '请输入 1–16 个可见字符。';
      input.focus();
      return;
    }
    saveInProgress = true;
    $('score-name-submit').disabled = $('score-guest').disabled = $('score-name-close').disabled = true;
    $('score-name-submit').textContent = '正在保存…';
    $('score-name-error').textContent = '';
    try {
      const { player } = await api('profile', { nickname });
      profileVersion++;
      profile = player;
      profileKnown = true;
      displayProfile();
      closeName(true);
      refreshBoard();
    } catch (error) {
      $('score-name-error').textContent = error.status === 409 ? '这个昵称已有人使用，换一个试试。' :
        error.status === 400 ? '昵称无效，请输入 1–16 个可见字符。' : '保存失败，请检查网络后重试，也可以先游客试玩。';
    } finally {
      saveInProgress = false;
      $('score-name-submit').textContent = '保存昵称';
      $('score-name-submit').disabled = $('score-guest').disabled = $('score-name-close').disabled = false;
    }
  }

  async function refreshCategory(vehicle, request) {
    const table = $('score-' + vehicle + '-table');
    const message = $('score-' + vehicle + '-message');
    if (table.hidden) message.textContent = '正在读取成绩…';
    try {
      const board = await api('leaderboard?vehicle=' + vehicle);
      if (request !== boardRequest) return;
      if (board.vehicle !== vehicle) throw new Error('Unexpected leaderboard category');
      const entries = board.entries;
      const rows = document.createDocumentFragment();
      for (const entry of entries.slice(0, BOARD_LIMIT)) {
        const tr = document.createElement('tr');
        if (entry.nickname === profile?.nickname) tr.className = 'score-mine';
        const place = document.createElement('td');
        const medal = MEDALS[entry.rank];
        if (medal) {
          const badge = document.createElement('span');
          badge.className = 'rank-medal rank-' + medal[0];
          badge.textContent = entry.rank;
          badge.title = medal[1] + ' · 第 ' + entry.rank + ' 名';
          place.setAttribute('aria-label', badge.title);
          place.append(badge);
        } else {
          place.textContent = entry.rank;
        }
        tr.append(place);
        for (const value of [entry.nickname, time(entry.bestMs)]) {
          const cell = document.createElement('td');
          cell.textContent = value;
          tr.append(cell);
        }
        rows.append(tr);
      }
      $('score-' + vehicle + '-body').replaceChildren(rows);
      message.textContent = entries.length ? '' : '还没有通关成绩。';
      table.hidden = !entries.length;
    } catch {
      if (request === boardRequest) message.textContent = '暂时无法读取，点「刷新」重试。';
    }
  }

  function refreshBoard() {
    const request = ++boardRequest;
    $('score-board-refresh').hidden = !apiBase;
    $('score-online').hidden = Boolean(apiBase);
    $('score-columns').hidden = !apiBase;
    if (!apiBase) {
      $('score-board-message').textContent = '在联网赛道设置昵称，即可参加排名。';
      return;
    }
    return Promise.all(Object.keys(VEHICLES).map(vehicle => refreshCategory(vehicle, request)));
  }

  function updateRetryButtons() {
    const failed = Array.from(pending.values()).filter(record => record.failed);
    $('score-retry-result').hidden = !failed.some(record => record.runId === resultRun?.runId);
    $('score-retry-board').hidden = !failed.length;
  }

  function persistQueue() {
    const records = Array.from(pending.values(), ({ runId, elapsedMs }) => ({ runId, elapsedMs }));
    setTabValue(PENDING_KEY, JSON.stringify(records));
    updateRetryButtons();
  }

  function restoreQueue() {
    try {
      for (const record of JSON.parse(tabValue(PENDING_KEY) || '[]')) {
        if (typeof record?.runId === 'string' && Number.isSafeInteger(record.elapsedMs) && record.elapsedMs > 0) {
          pending.set(record.runId, { ...record, failed: true });
        }
      }
    } catch { /* Discard unreadable data from a previous page session. */ }
    updateRetryButtons();
  }

  function resultText(run, text) {
    if (resultRun === run) $('score-result-status').textContent = text;
  }

  async function submit(record) {
    if (record.sending) return;
    record.sending = true;
    record.failed = false;
    updateRetryButtons();
    const current = resultRun?.runId === record.runId ? resultRun : null;
    if (current) resultText(current, '正在提交本次用时…');
    try {
      const { player, vehicle, bestMs, rank } = await api('runs/finish', { runId: record.runId, elapsedMs: record.elapsedMs });
      pending.delete(record.runId);
      if (profile) {
        // Finishes from consecutive runs may arrive out of order.
        profile.bests ??= {};
        for (const category of Object.keys(VEHICLES)) {
          const best = player.bests?.[category];
          if (best != null) profile.bests[category] = Math.min(profile.bests[category] ?? Infinity, best);
        }
        displayProfile();
      }
      if (current) {
        const status = Object.hasOwn(VEHICLES, vehicle) && bestMs != null && rank != null
          ? VEHICLES[vehicle] + '榜 · 个人最快 ' + time(bestMs) + ' · 第 ' + rank + ' 名'
          : '未能确认本次成绩的车型，请刷新排行榜查看。';
        resultText(current, status);
      }
      refreshBoard();
    } catch (error) {
      record.failed = !error.status || error.status >= 500 || error.status === 429 || error.status === 408;
      if (!record.failed) pending.delete(record.runId);
      if (current) resultText(current, record.failed ? '联网提交失败，可重试提交。' :
        error.status === 401 ? '浏览器身份已失效。回车库设置昵称后可再次参赛。' : '本次成绩未被服务器收录，请重新挑战。');
    } finally {
      record.sending = false;
      persistQueue();
    }
  }

  function retryFailed() {
    for (const record of pending.values()) if (record.failed) submit(record);
  }

  function beginRun(vehicle) {
    abandonRun();
    const run = { vehicle, cancelled: false, runId: null };
    activeRun = run;
    if (!apiBase || !Object.hasOwn(VEHICLES, vehicle)) return;
    run.ticket = (profileKnown ? Promise.resolve(profile) : readProfile())
      .then(player => player && !run.cancelled ? api('runs', { vehicle }) : { guest: true })
      .catch(() => ({ unavailable: true }));
  }

  function abandonRun() {
    if (activeRun) activeRun.cancelled = true;
    activeRun = resultRun = null;
    $('score-result-status').textContent = '';
    updateRetryButtons();
  }

  async function finishRun(elapsedMs) {
    const run = activeRun;
    if (!run) return;
    activeRun = null;
    resultRun = run;
    if (!Object.hasOwn(VEHICLES, run.vehicle)) {
      resultText(run, '轧路车模式不计入排行榜。');
      return;
    }
    if (!apiBase) {
      resultText(run, '本局为离线试玩。');
      return;
    }
    resultText(run, '正在提交本次用时…');
    const ticket = await run.ticket;
    if (ticket.guest || ticket.unavailable) {
      resultText(run, ticket.guest ? '本局为游客试玩。回车库设置昵称后可参加排名。' : '本局开始时未连上计时服务，成绩未上榜。');
      return;
    }
    run.runId = ticket.runId;
    const record = { runId: ticket.runId, elapsedMs };
    pending.set(record.runId, record);
    persistQueue();
    await submit(record);
  }

  async function init() {
    try { sessionStorage.removeItem('ri-rank.pending.v1'); } catch { /* Storage is optional. */ }
    const target = new URL(onlineUrl, document.baseURI);
    target.hash = 'leaderboard';
    $('score-static-link').href = $('score-online').href = target.href;
    $('score-name-edit').hidden = !apiBase;
    $('score-static-link').hidden = Boolean(apiBase);
    $('score-board-refresh').addEventListener('click', refreshBoard);
    $('score-name-edit').addEventListener('click', openName);
    $('score-name-form').addEventListener('submit', saveName);
    $('score-guest').addEventListener('click', () => dismissName(true));
    $('score-name-close').addEventListener('click', () => dismissName());
    nameDialog.addEventListener('cancel', event => { event.preventDefault(); dismissName(); });
    $('score-retry-result').addEventListener('click', retryFailed);
    $('score-retry-board').addEventListener('click', retryFailed);
    refreshBoard();
    if (!apiBase) return;
    restoreQueue();
    try {
      await readProfile();
      retryFailed();
    } catch { /* The garage remains playable while the network is down. */ }
  }

  return { init, requestStart, beginRun, finishRun, abandonRun, refreshBoard };
}
