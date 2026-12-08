const $ = id => document.getElementById(id);
const GUEST_KEY = 'ri-rank.guest.v1';
const PENDING_KEY = 'ri-rank.pending.v1';
const PAGE_SIZE = 100;

function tabValue(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function setTabValue(key, value) {
  try { sessionStorage.setItem(key, value); } catch { /* In-memory play still works. */ }
}

export function createLeaderboard({ apiBase, onlineUrl, formatTime }) {
  const nameDialog = $('score-name-dialog');
  const boardDialog = $('score-board-dialog');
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
  let boardOffset = 0;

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
    $('score-garage-name').textContent = profile ? '昵称 · ' + profile.nickname : '设置昵称';
    $('score-name-edit').setAttribute('aria-label', profile ? '修改昵称，当前为' + profile.nickname : '设置昵称');
    const line = $('score-board-me');
    line.hidden = !profile;
    if (profile) line.textContent = profile.nickname + ' · ' +
      (profile.bestMs == null ? '还没有通关成绩' : '个人最快 ' + time(profile.bestMs));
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

  function dismissName() {
    if (saveInProgress) return;
    if (!profile) setTabValue(GUEST_KEY, '1');
    nameDialog.close();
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
      nameDialog.close();
      $('start').focus({ preventScroll: true });
    } catch (error) {
      $('score-name-error').textContent = error.status === 409 ? '这个昵称已有人使用，换一个试试。' :
        error.status === 400 ? '昵称无效，请输入 1–16 个可见字符。' : '保存失败，请检查网络后重试，也可以先游客试玩。';
    } finally {
      saveInProgress = false;
      $('score-name-submit').textContent = '保存昵称';
      $('score-name-submit').disabled = $('score-guest').disabled = $('score-name-close').disabled = false;
    }
  }

  async function refreshBoard() {
    const request = ++boardRequest;
    $('score-table').hidden = true;
    $('score-pages').hidden = true;
    $('score-board-summary').textContent = '';
    $('score-board-refresh').hidden = !apiBase;
    $('score-online').hidden = Boolean(apiBase);
    if (!apiBase) {
      $('score-board-message').textContent = '在联网赛道设置昵称，即可参加排名。';
      return;
    }
    $('score-board-message').textContent = '正在读取成绩…';
    try {
      const { entries, total } = await api('leaderboard?offset=' + boardOffset);
      if (request !== boardRequest) return;
      if (boardOffset > 0 && boardOffset >= total) {
        boardOffset = Math.max(0, Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE);
        return refreshBoard();
      }
      const rows = document.createDocumentFragment();
      for (const entry of entries) {
        const tr = document.createElement('tr');
        if (entry.nickname === profile?.nickname) tr.className = 'score-mine';
        for (const value of [String(entry.rank), entry.nickname, time(entry.bestMs)]) {
          const cell = document.createElement('td');
          cell.textContent = value;
          tr.append(cell);
        }
        rows.append(tr);
      }
      $('score-board-body').replaceChildren(rows);
      $('score-board-summary').textContent = '每位骑手保留一次最快成绩，同用时并列。';
      $('score-board-message').textContent = total === 0 ? '还没有通关成绩。下一位上榜的骑手可以是你。' : '';
      $('score-table').hidden = !entries.length;
      $('score-pages').hidden = total <= PAGE_SIZE;
      $('score-prev').disabled = boardOffset === 0;
      $('score-next').disabled = boardOffset + PAGE_SIZE >= total;
      $('score-page-range').textContent = (boardOffset + 1) + '–' + (boardOffset + entries.length) + ' / ' + total;
    } catch {
      if (request === boardRequest) $('score-board-message').textContent = '暂时无法读取排行榜，点「刷新」重试。';
    }
  }

  function openBoard() {
    if (document.body.dataset.phase === 'playing' || boardDialog.open) return;
    boardOffset = 0;
    boardDialog.showModal();
    displayProfile();
    refreshBoard();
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
      const { player, rank } = await api('runs/finish', { runId: record.runId, elapsedMs: record.elapsedMs });
      pending.delete(record.runId);
      // A slower response from an earlier race must not replace a newer best.
      if (profile) {
        profile.bestMs = Math.min(profile.bestMs ?? Infinity, player.bestMs);
        displayProfile();
      }
      if (current) resultText(current, '已上榜 · 个人最快 ' + time(player.bestMs) + ' · 第 ' + rank + ' 名');
      if (boardDialog.open) refreshBoard();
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

  function beginRun() {
    abandonRun();
    const run = { cancelled: false, runId: null };
    activeRun = run;
    if (!apiBase) return;
    run.ticket = (profileKnown ? Promise.resolve(profile) : readProfile())
      .then(player => player && !run.cancelled ? api('runs', {}) : { guest: true })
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
    const target = new URL(onlineUrl, document.baseURI);
    target.hash = 'leaderboard';
    $('score-static-link').href = $('score-online').href = target.href;
    $('score-name-edit').hidden = $('score-board-open').hidden = !apiBase;
    $('score-static-link').hidden = Boolean(apiBase);
    $('score-board-open').addEventListener('click', openBoard);
    $('score-board-result').addEventListener('click', openBoard);
    $('score-board-close').addEventListener('click', () => boardDialog.close());
    $('score-board-refresh').addEventListener('click', refreshBoard);
    $('score-prev').addEventListener('click', () => { boardOffset = Math.max(0, boardOffset - PAGE_SIZE); refreshBoard(); });
    $('score-next').addEventListener('click', () => { boardOffset += PAGE_SIZE; refreshBoard(); });
    $('score-name-edit').addEventListener('click', openName);
    $('score-name-form').addEventListener('submit', saveName);
    $('score-guest').addEventListener('click', dismissName);
    $('score-name-close').addEventListener('click', dismissName);
    nameDialog.addEventListener('cancel', event => { event.preventDefault(); dismissName(); });
    $('score-retry-result').addEventListener('click', retryFailed);
    $('score-retry-board').addEventListener('click', retryFailed);
    if (!apiBase) return;
    restoreQueue();
    if (location.hash === '#leaderboard') openBoard();
    try {
      await readProfile();
      retryFailed();
      if (document.body.dataset.phase !== 'ready' || document.querySelector('dialog[open]')) return;
      if (location.hash !== '#leaderboard' && !profile && !tabValue(GUEST_KEY)) openName();
    } catch { /* The garage remains playable while the network is down. */ }
  }

  return { init, beginRun, finishRun, abandonRun };
}
