import './style.css';
import { createGame } from './game.js';
import { CURB_SPEED } from './course.js';
import { createView } from './render.js';
import { fillIcons, icon } from './icons.js';
import { bindActionButton, bindTouchControls } from './touch.js';
import { createLeaderboard } from './leaderboard.js';

const $ = id => document.getElementById(id);
fillIcons();
const help = $('help-dialog');
const canvas = $('viewport');
const course = $('course');
const layer = $('result-layer');
const notice = $('scene-notice');
const countdownBanner = $('race-countdown');
const keys = new Set();
const throttle = $('throttle');
const sound = $('sound');
const touchInput = matchMedia('(any-pointer: coarse), (max-width: 740px)');
const game = createGame({ onEvent: handleEvent });
const { state } = game;
const onlineUrl = 'https://154.94.237.139/ri/';
const staticEdition = location.protocol === 'file:' || location.hostname.endsWith('.github.io');
const leaderboard = createLeaderboard({
  apiBase: staticEdition ? null : new URL('./api/', document.baseURI).href,
  onlineUrl,
  formatTime,
});
const touch = bindTouchControls($('touch-controls'), {
  tap: () => game.tap(),
  onGasRelease: () => setThrottle(0),
});
let displayedAction;
let view;
let audio;
let audible = true;
let fullscreenTransition = Promise.resolve();
let resumeAfterHelp = false;
let lastNotice = 0;
let previousTime = performance.now();
let visualTime = 0;
let lastHudPaint = -1;
let hideAchievementAt = 0;

function formatTime(seconds) {
  if (seconds == null) return '--:--.--';
  const centis = Math.floor(seconds * 100);
  const two = n => String(n).padStart(2, '0');
  return two(Math.floor(centis / 6000)) + ':' + two(Math.floor(centis / 100) % 60) + '.' + two(centis % 100);
}

function setSound(enabled) {
  audible = enabled;
  sound.title = audible ? '音效开' : '音效关';
  sound.innerHTML = icon(audible ? 'volume-2' : 'volume-x') + '<span>' + sound.title + '</span>';
  sound.setAttribute('aria-pressed', audible);
}

async function beep(hz, duration = 0.08, type = 'sine', volume = 0.045, endHz = hz, delay = 0) {
  if (!audible) return;
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state !== 'running') await audio.resume();
  } catch {
    setSound(false);
    return;
  }
  if (!audible || audio.state !== 'running') return;
  const tone = audio.createOscillator();
  const envelope = audio.createGain();
  const at = audio.currentTime + delay;
  tone.type = type;
  tone.frequency.setValueAtTime(hz, at);
  tone.frequency.exponentialRampToValueAtTime(endHz, at + duration);
  envelope.gain.setValueAtTime(0.0001, at);
  envelope.gain.exponentialRampToValueAtTime(volume, at + 0.007);
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
  tone.connect(envelope).connect(audio.destination);
  tone.start(at);
  tone.stop(at + duration + 0.01);
  tone.onended = () => { tone.disconnect(); envelope.disconnect(); };
}

function notify(message, seconds = 2) {
  notice.textContent = message;
  notice.hidden = false;
  lastNotice = state.elapsed + seconds;
}

function focusCourse() {
  canvas.focus({ preventScroll: true });
}

function updateTouchAction() {
  const obstacle = state.blockedBy === 'barrier' || state.blockedBy === 'sign';
  let action = 'pedal';
  if (obstacle) action = 'strike';
  else if (state.vehicle !== 'bike') action = state.pushing ? 'walk' : 'gas';
  if (action === displayedAction) return;
  displayedAction = action;
  if (action !== 'gas') touch.release('gas');
  $('touch-gas').hidden = action !== 'gas';
  $('touch-pedal').hidden = action === 'gas';
  $('touch-pedal').disabled = action === 'walk';
  $('touch-pedal-label').textContent = action === 'pedal' ? '蹬车' : '撞击';
  $('touch-pedal').setAttribute('aria-label', action === 'pedal' ? '蹬车' : '撞击路障');
}

function updatePushControls() {
  const scooter = state.vehicle === 'scooter';
  $('push-mode').hidden = !scooter || state.phase !== 'playing';
  $('push-mode').setAttribute('aria-pressed', Boolean(state.pushing));
  $('push-label').textContent = state.pushing ? '重新上车' : '下车推行';
  updateTouchAction();
  throttle.disabled = state.pushing || state.phase === 'countdown';
  if (state.phase === 'playing') $('view-label').textContent = state.vehicle === 'roller' ? '自由碾压' : state.pushing ? '推行中' : '骑行中';
}

function updateAchievement() {
  $('stone-achievement').classList.toggle('unlocked', Boolean(state.breakingBad));
  $('achievement-status').textContent = state.breakingBad ? '已解锁' : '未解锁';
  $('stone-count').textContent = (state.smashedCount || 0) + ' / 7';
  Array.from($('stone-marks').children).forEach((marker, index) => {
    const hit = Boolean(state.smashedMask & (1 << index));
    marker.classList.toggle('filled', hit);
    marker.title = '石墩 ' + (index + 1) + (hit ? ' · 已击碎' : ' · 未击碎');
    marker.setAttribute('aria-label', marker.title);
  });
}

function curbHint() {
  if (state.vehicle === 'bike') return '车速不足，掉头留出助跑距离，加速到 ' + CURB_SPEED + ' km/h 再冲。';
  return touchInput.matches ? '轻点「下车推行」，把电瓶车推上路缘石。' : '按 E 下车，把电瓶车推上路缘石。';
}

function showPhase(detail = {}) {
  const phase = state.phase;
  const playing = phase === 'playing';
  const counting = phase === 'countdown';
  const ready = phase === 'ready';
  const paused = phase === 'paused';
  document.body.dataset.phase = phase;
  $('view-label').textContent = ({ready:'赛道预览', countdown:'准备出发', playing:'骑行中', paused:'已暂停', won:'已抵达', caught:'已抓拍'})[phase];
  $('view-chip').disabled = !playing && !counting;
  $('view-chip').setAttribute('aria-label', playing || counting ? '暂停骑行' : $('view-label').textContent);
  $('quick-pause').hidden = !playing && !counting;
  const startText = {
    ready: state.vehicle === 'roller' ? '开始碾压' : '开始骑行', playing: '暂停骑行',
    countdown: '暂停骑行', paused: '继续骑行', won: '再次挑战', caught: '再次挑战',
  }[phase];
  $('start').innerHTML = '<span>' + icon(playing || counting ? 'pause' : 'play') +
    startText + '</span>' + icon('arrow-up-right');
  for (const button of document.querySelectorAll('[data-vehicle]')) {
    const active = button.dataset.vehicle === state.vehicle;
    button.classList.toggle('selected', active);
    button.setAttribute('aria-pressed', active);
    button.disabled = !ready;
  }
  const motorized = state.vehicle !== 'bike';
  $('pedal-setting').hidden = motorized;
  $('throttle-setting').hidden = !motorized;
  updatePushControls();
  updateAchievement();
  $('touch-controls').hidden = !playing && !counting;
  $('touch-controls').inert = counting;
  $('flight').hidden = !playing || !state.charges;
  $('touch-flight').hidden = $('flight').hidden;
  $('flight-stock').textContent = '×' + state.charges;
  $('touch-flight').setAttribute('aria-label', '腾空，剩余 ' + state.charges + ' 次');
  $('reward-count').textContent = state.wins % 3 + ' / 3';
  document.querySelectorAll('.reward-track b').forEach((bar, i) => bar.classList.toggle('filled', i < state.wins % 3));
  $('reward-caption').textContent = state.wins
    ? '累计通关 ' + state.wins + ' 次 · 可用腾空 ' + state.charges + ' 次'
    : '每通关 3 次，获得 1 次腾空机会。';
  $('best').textContent = formatTime(state.bestTime);
  layer.hidden = !(paused || phase === 'caught' || phase === 'won');
  if (!layer.hidden) {
    const won = phase === 'won';
    $('result-kicker').textContent = paused ? 'PAUSED' : won ? 'FINISH' : 'CAPTURED';
    $('result-title').textContent = paused ? '骑行已暂停' : won ? '抵达研究院！' : '被抓拍了！';
    $('result-detail').textContent = paused ? '准备好后继续这一趟骑行。' : won
      ? '本次用时 ' + formatTime(state.elapsed) + (detail.awarded ? '，获得 1 次腾空！' : '，累计通关 ' + state.wins + ' 次。')
      : '在橙色光束里停留太久了。看准扫过的间隙，再试一次。';
    $('result-go').textContent = paused ? '继续骑行' : '再骑一次';
    if (!help.open) $('result-go').focus({ preventScroll: true });
  }
  updateHud();
}

function showCountdown(text) {
  const banner = countdownBanner;
  banner.textContent = text;
  banner.classList.toggle('go', text === 'GO!');
  banner.hidden = false;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    banner.getAnimations().forEach(animation => animation.cancel());
    banner.animate([{scale:1.22, opacity:.55}, {scale:1,opacity:1}], {duration:240, easing:'ease-out'});
  }
}

function handleEvent(name, data = {}) {
  view?.effect(name, data);
  switch (name) {
    case 'vehicle':
      beep(420, 0.06);
      showPhase();
      break;
    case 'countdown':
      setCourseFullscreen(true);
      keys.clear(); touch.clear(); notice.hidden = true;
      $('achievement-toast').hidden = true;
      showPhase();
      focusCourse();
      showCountdown(String(data.number));
      beep(390, .09);
      break;
    case 'countdown-tick':
      showCountdown(String(data.number));
      beep(390, .09);
      break;
    case 'start':
      keys.clear(); touch.clear();
      if (touchInput.matches && state.vehicle !== 'bike') setThrottle(0);
      leaderboard.beginRun(state.vehicle);
      $('achievement-toast').hidden = true;
      showPhase();
      showCountdown('GO!');
      if (state.vehicle === 'roller') notify(touchInput.matches ? '按住「加油」碾平沿途物件，通过终点线即可通关。' : '下滚加油，上滚收油。通过终点线即可通关。', 3);
      else if (touchInput.matches) notify(state.vehicle === 'bike' ? '左手转向，右手连点「蹬车」加速。' : '按住「加油」起步，松开收油，到路缘前点「下车推行」。', 3);
      else notify(state.vehicle === 'bike' ? '连按空格、W 或 ↑ 蹬车，达到 20 km/h 冲坎。' : '下滚加油，上滚收油，到路缘前按 E 下车。', 3);
      beep(460, 0.09); beep(700, 0.14, 'sine', 0.05, 700, 0.12);
      focusCourse();
      break;
    case 'reset':
    case 'pause':
    case 'resume':
      keys.clear(); touch.clear(); notice.hidden = true;
      countdownBanner.hidden = true;
      if (name === 'resume' && state.phase === 'countdown') showCountdown(String(Math.ceil(state.countdownLeft - 1e-8)));
      if (name === 'reset') {
        $('achievement-toast').hidden = true;
        leaderboard.abandonRun();
      }
      showPhase();
      if (name === 'resume') focusCourse();
      if (name === 'reset') $('start').focus({ preventScroll: true });
      break;
    case 'pedal':
      beep(160 + state.speed * 3, 0.035, 'triangle', 0.018, 110);
      break;
    case 'curb-bump':
      beep(130, 0.16, 'triangle', 0.07, 52);
      notify(curbHint(), 3);
      break;
    case 'curb-clear': notify(data.pushing ? '已推上路缘石，整车通过后可重新上车。' : '已冲上路缘石'); beep(520, 0.1, 'sine', 0.045, 670); break;
    case 'dismount': updatePushControls(); notify('已下车，扶车步行中。可转向或刹停。'); break;
    case 'remount': updatePushControls(); notify(touchInput.matches ? '已上车，按住「加油」继续。' : '已上车，油门接管。'); break;
    case 'vegetation-blocked': notify('前方无法通行，按住方向键转动车头。', 2); break;
    case 'car-scrape': beep(210,.18,'sawtooth',.03,82); notify('刮蹭到' + (data.index === 0 ? '蓝色' : '橙色') + '小车，车身留下了擦痕。', 2.5); break;
    case 'roll-stone': updateAchievement(); notify('石墩已压平 · 本局 ' + state.smashedCount + ' / 7'); break;
    case 'roll-sign': notify('告示牌已压平'); break;
    case 'roll-scanner': notify('巡逻灯已压平'); break;
    case 'barrier-blocked': notify(touchInput.matches ? '轻点撞击键砸开石墩，或转向右侧小径。' : '石墩挡路，连按空格撞击，或转向右侧小径。', 3); break;
    case 'sign-blocked': notify(touchInput.matches ? '告示牌挡路，轻点撞击键。' : '告示牌挡路，连按空格撞击。', 3); break;
    case 'sign-strike': beep(270, 0.1, 'triangle', 0.07, 95); notify('撞击告示牌 · 剩余 ' + data.hp + ' 下', 1.25); break;
    case 'sign-break': beep(300, 0.2, 'sawtooth', 0.03, 75); notify('告示牌已倒下，小径可以通行。'); break;
    case 'strike': beep(190, 0.11, 'triangle', 0.08, 48); notify('撞击石墩 · 剩余 ' + data.hp + ' 下', 1.25); break;
    case 'break': updateAchievement(); beep(240, 0.19, 'sawtooth', 0.035, 45); notify('石墩已碎 · 本局 ' + state.smashedCount + ' / 7'); break;
    case 'achievement':
      updateAchievement();
      $('achievement-toast').hidden = false;
      hideAchievementAt = state.elapsed + 4;
      [440, 660, 880].forEach((pitch, i) => beep(pitch, 0.18, 'triangle', 0.05, pitch, i * 0.12));
      break;
    case 'barrier-clear': beep(550, 0.11); notify('已通过路障，骑向研究院入口！'); break;
    case 'flight':
      beep(250, 0.36, 'sine', 0.06, 1000);
      notify((data.chained ? '空中续跳' : '腾空！') + ' · 剩余 ' + state.charges + ' 次');
      showPhase();
      break;
    case 'entrance-blocked': notify('向中间转向，穿过终点线。', 3); break;
    case 'caught':
    case 'won':
      keys.clear(); touch.clear(); notice.hidden = true;
      if (name === 'caught') beep(490, 0.3, 'triangle', 0.07, 135);
      else [466, 587, 698, 932].forEach((pitch, i) => beep(pitch, 0.18, 'sine', 0.055, pitch, i * 0.1));
      showPhase(data);
      if (name === 'won') {
        leaderboard.finishRun(Math.round(state.elapsed * 1000));
        setCourseFullscreen(false).then(() => {
          if (state.phase === 'won') layer.scrollIntoView({ block: 'center' });
        });
      } else leaderboard.abandonRun();
      break;
  }
}

function updateHud() {
  const rounded = Math.round(state.speed);
  const shownSpeed = state.speed < CURB_SPEED && !state.curbCleared ? Math.min(rounded, CURB_SPEED - 1) : rounded;
  const value = String(shownSpeed).padStart(2, '0');
  $('speed').textContent = value;
  $('elapsed').textContent = formatTime(state.elapsed);
  const warning = state.inBeam || state.exposure > 0.01;
  $('scan-text').textContent = state.vehicle === 'roller' ? (state.scannerCrushed ? '已压平' : '自由模式') :
    state.phase === 'caught' ? '已抓拍' : state.inBeam ? '扫描中' : warning ? '正在脱离' : '安全';
  $('scan-led').style.backgroundColor = $('scan-text').style.color = warning ? '#ffaa76' : 'var(--acid)';
  $('scan-bar').parentElement.hidden = !warning;
  $('scan-bar').style.transform = 'scaleX(' + state.exposure + ')';
  if (!notice.hidden && state.elapsed >= lastNotice) {
    if (state.blockedBy === 'barrier') notice.textContent = '连续撞击 · 剩余 ' + state.barrierHP[state.targetBarrier] + ' 下';
    else if (state.blockedBy === 'sign') notice.textContent = '撞击告示牌 · 剩余 ' + state.signHP + ' 下';
    else if (state.blockedBy === 'curb') notice.textContent = curbHint();
    else if (state.blockedBy === 'entrance') notice.textContent = '向中间转向，穿过终点线';
    else notice.hidden = true;
  }
  if (state.elapsed >= hideAchievementAt) $('achievement-toast').hidden = true;
}

function mainAction() {
  if (document.querySelector('dialog[open]')) return;
  if (state.phase === 'playing' || state.phase === 'countdown') game.pause();
  else if (state.phase === 'paused') game.resume();
  else if (state.vehicle === 'roller') game.prepareStart();
  else leaderboard.requestStart(game.prepareStart);
}
function tryFlight() {
  if (state.phase === 'playing' && !game.fly()) notify('腾空次数已用完，每通关 3 次可再获得 1 次。', 2);
}
function togglePush() {
  if (state.vehicle !== 'scooter' || state.phase !== 'playing') return;
  if (!game.togglePush()) {
    if (state.flying) notify('落地后可以下车。');
    else if (state.pushing) notify('再向前推一点，等整车越过路缘石后上车。');
  }
  focusCourse();
}
function setThrottle(value) {
  game.setThrottle(value);
  throttle.value = Math.round(state.throttle * 100);
  throttle.style.setProperty('--throttle-fill', throttle.value + '%');
  $('throttle-value').textContent = throttle.value + '%';
  $('touch-gas-value').textContent = throttle.value + '%';
}
function courseExpanded() {
  return document.fullscreenElement === course || course.classList.contains('expanded');
}
function syncExpand() {
  const expanded = courseExpanded();
  document.body.classList.toggle('course-expanded', expanded);
  const nextButton = expanded ? $('ride-help') : $('help');
  if (sound.nextElementSibling !== nextButton) nextButton.before(sound);
  $('expand').innerHTML = icon(expanded ? 'minimize' : 'maximize');
  $('expand').setAttribute('aria-label', expanded ? '退出全屏' : '全屏赛道');
  $('expand').title = $('expand').getAttribute('aria-label');
  view?.resize();
}
function setCourseFullscreen(expand) {
  // Serialize browser transitions so a quick return to the garage can undo a pending request.
  fullscreenTransition = fullscreenTransition.then(async () => {
    if (expand === courseExpanded()) return;
    if (expand) {
      try { await course.requestFullscreen(); }
      catch { course.classList.add('expanded'); }
    } else {
      course.classList.remove('expanded');
      if (document.fullscreenElement === course) {
        try { await document.exitFullscreen(); }
        catch { /* The browser can exit independently, e.g. on Escape. */ }
      }
    }
    syncExpand();
  });
  return fullscreenTransition;
}
$('start').addEventListener('click', mainAction);
bindActionButton($('view-chip'), () => game.pause());
bindActionButton($('result-go'), mainAction);
async function returnToGarage(target) {
  await setCourseFullscreen(false);
  game.reset();
  leaderboard.refreshBoard();
  if (target) {
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  } else if (touchInput.matches) {
    $('start').scrollIntoView({ block: 'nearest' });
  }
}
bindActionButton($('result-garage'), () => returnToGarage());
bindActionButton($('score-board-result'), () => returnToGarage($('leaderboard')));
document.querySelectorAll('[data-vehicle]').forEach(button => button.addEventListener('click', () => game.choose(button.dataset.vehicle)));
throttle.addEventListener('input', () => setThrottle(Number(throttle.value) / 100));
throttle.addEventListener('pointerup', () => { if (state.phase === 'playing') focusCourse(); });
function scrollThrottle(event) {
  if (event.ctrlKey || event.metaKey || !event.deltaY || state.vehicle === 'bike' || state.pushing ||
      document.querySelector('dialog[open]')) return;
  const inGarage = event.currentTarget === $('throttle-setting') && state.phase === 'ready';
  if (!inGarage && state.phase !== 'playing') return;
  event.preventDefault();
  // A typical mouse notch is 100 pixels or three lines. Retain fractional
  // trackpad movement so small gestures don't each add an entire notch.
  const perUnit = event.deltaMode === 1 ? .05 / 3 : event.deltaMode === 2 ? .25 : .05 / 100;
  setThrottle(state.throttle + event.deltaY * perUnit);
}
$('throttle-setting').addEventListener('wheel', scrollThrottle, { passive: false });
course.addEventListener('wheel', scrollThrottle, { passive: false });
$('flight').addEventListener('click', tryFlight);
bindActionButton($('touch-flight'), tryFlight);
bindActionButton($('push-mode'), togglePush);
sound.addEventListener('click', () => {
  setSound(!audible);
  if (audible) beep(620);
  if (state.phase === 'playing' || state.phase === 'countdown') focusCourse();
});
function openHelp() {
  resumeAfterHelp = state.phase === 'playing' || state.phase === 'countdown';
  if (resumeAfterHelp) game.pause();
  help.showModal();
  $('close-help').focus();
}
$('help').addEventListener('click', openHelp);
bindActionButton($('ride-help'), openHelp);
bindActionButton($('got-it'), () => help.close());
bindActionButton($('close-help'), () => help.close());
help.addEventListener('click', event => { if (event.target === help && !event.target.closest('.rules')) {
  const rect = help.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) help.close();
} });
help.addEventListener('close', () => {
  if (resumeAfterHelp && state.phase === 'paused' && !document.hidden) game.resume();
  resumeAfterHelp = false;
});
const viewChoices = {
  preview: { symbol: 'layers-2', label: '切换到正俯视预览' },
  overhead: { symbol: 'map', label: '切换到立体俯视预览' },
  first: { symbol: 'bike', label: '当前为第一人称，切换到第三人称', text: '第三人称' },
  third: { symbol: 'eye', label: '当前为第三人称，切换到第一人称', text: '第一人称' },
};
function showViewChoice(mode) {
  const choice = viewChoices[mode];
  const button = $('view-toggle');
  button.dataset.view = mode;
  button.innerHTML = icon(choice.symbol) + (choice.text ? '<span>' + choice.text + '</span>' : '');
  button.title = choice.label;
  button.setAttribute('aria-label', choice.label);
}
bindActionButton($('view-toggle'), () => view?.toggleView());
bindActionButton($('expand'), () => setCourseFullscreen(!courseExpanded()));
document.addEventListener('fullscreenchange', syncExpand);

const rideKeys = ['KeyA', 'KeyD', 'KeyS', 'KeyW', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Space', 'KeyE', 'KeyF'];
window.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]') || event.metaKey || event.ctrlKey || event.altKey) return;
  const code = event.code;
  if (code === 'Escape') {
    if (course.classList.contains('expanded')) setCourseFullscreen(false);
    else if (state.phase === 'paused') game.resume();
    else if (state.phase === 'playing' || state.phase === 'countdown') game.pause();
    return;
  }
  if (code === 'Enter' && !event.repeat && !event.target.closest('button, input')) {
    event.preventDefault(); mainAction(); return;
  }
  if (state.phase !== 'playing' || !rideKeys.includes(code)) return;
  if (event.target === throttle && code.startsWith('Arrow')) return;
  if (event.target.closest('button') && code === 'Space' && event.target !== $('touch-pedal')) return;
  event.preventDefault();
  keys.add(code);
  const bikePedal = state.vehicle === 'bike' && (code === 'KeyW' || code === 'ArrowUp');
  if (!event.repeat && (code === 'Space' || bikePedal)) game.tap();
  if (!event.repeat && code === 'KeyE') togglePush();
  if (!event.repeat && code === 'KeyF') tryFlight();
});
window.addEventListener('keyup', event => keys.delete(event.code));
function releaseInputs() {
  keys.clear(); touch.clear();
  if (state.phase === 'playing' || state.phase === 'countdown') game.pause();
}
window.addEventListener('blur', releaseInputs);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseInputs(); });
matchMedia('(orientation: landscape)').addEventListener('change', () => {
  touch.clear();
  keys.clear();
});
canvas.addEventListener('pointerdown', () => focusCourse());

function frame(now) {
  const dt = Math.max(0, Math.min((now - previousTime) / 1000, 0.25));
  previousTime = now;
  const left = keys.has('KeyA') || keys.has('ArrowLeft') || touch.held('left');
  const right = keys.has('KeyD') || keys.has('ArrowRight') || touch.held('right');
  const brake = keys.has('ArrowDown') || keys.has('KeyS') || touch.held('brake');
  if (state.phase === 'playing' && state.vehicle !== 'bike' && !state.pushing && (keys.has('ArrowUp') || touch.held('gas'))) {
    setThrottle(state.throttle + dt * 0.8);
  }
  const steer = Number(Boolean(right)) - Number(Boolean(left));
  game.update(dt, steer, brake);
  if (!countdownBanner.hidden && state.phase === 'playing' && state.elapsed > .75) countdownBanner.hidden = true;
  if (state.phase === 'playing') updateTouchAction();
  if (state.phase === 'playing' || state.phase === 'ready') visualTime += dt;
  view.render(dt, visualTime, steer);
  if (now - lastHudPaint > 60 && state.phase === 'playing') { updateHud(); lastHudPaint = now; }
  requestAnimationFrame(frame);
}

showPhase();
leaderboard.init();
try {
  view = createView({ canvas, state, riderTag: $('rider-tag'), finishTag: $('finish-tag'), onViewChange: showViewChoice,
    onTimeChange(period) {
      $('time-of-day').innerHTML = period === 'night' ? icon('moon') + ' 夜晚' : icon('sun') + ' 白天';
    },
  });
  requestAnimationFrame(frame);
} catch (error) {
  console.error('无法初始化三维赛道', error);
  $('start').disabled = true;
  $('start').textContent = '三维场景未能启动';
  notify('浏览器无法启动 WebGL 2，请开启硬件加速并重新打开。', Infinity);
}
