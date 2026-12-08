import { COURSE_CARS, CURB_SPEED, OUTER_SIDEWALK_WIDTH, SIGN, START, driveableAt, groundHeightAt, leftEdgeAt, outerCurbDistance, rightEdgeAt } from './course.js';
import { drumFootprint, drumHits } from './crushing.js';

// Heading is measured from -Z, with positive angles turning left.
export const SCAN = Object.freeze({ x: -5, z: -4.8, radius: 9, halfAngle: 0.34 });
export const BARRIER_MAX_HP = 4;
export const SIGN_MAX_HP = 3;
const STONE_Z = -2.7;
const RIDER_RADIUS = 0.39;
const ROW_EXIT_Z = STONE_Z - 0.28 - RIDER_RADIUS;
const FINISH_Z = -18;
const FINISH_HALF_WIDTH = 4.5;
const FLIGHT_TIME = 2.5;
const FLIGHT_APEX = 2.7;
const STORAGE_KEY = 'ri-arcade.progress.v1';
const BEST_TIME_SEASON = 2; // Vehicle-specific leaderboards start a new time trial season.
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));

// Interpolate at the painted line, so an oblique crossing is judged between the flags.
function finishCrossingX(x, z, nextX, nextZ, bothDirections = false) {
  const entering = z > FINISH_Z && nextZ <= FINISH_Z;
  const returning = bothDirections && z < FINISH_Z && nextZ >= FINISH_Z;
  if (!entering && !returning) return null;
  return x + (nextX - x) * (FINISH_Z - z) / (nextZ - z);
}

export function scanAngleAt(time) {
  // Each sweep pauses briefly at a few bearings, like an arcade spotlight.
  const beat = time % 12.2;
  const sweep = (from, to, t) => from + (to - from) * t * t * (3 - 2 * t);
  if (beat < 2.3) return sweep(-0.9, 1.26, beat / 2.3);
  if (beat < 3.05) return 1.26;
  if (beat < 6.25) return sweep(1.26, -1.32, (beat - 3.05) / 3.2);
  if (beat < 7) return -1.32;
  if (beat < 8.8) return sweep(-1.32, 0.44, (beat - 7) / 1.8);
  if (beat < 10.7) return 0.44;
  return sweep(0.44, -0.9, (beat - 10.7) / 1.5);
}

export function inScanField(x, z, angle) {
  const dx = x - SCAN.x;
  const dz = z - SCAN.z;
  const distance = Math.hypot(dx, dz);
  return distance <= SCAN.radius &&
    dx * Math.cos(angle) + dz * Math.sin(angle) >= distance * Math.cos(SCAN.halfAngle);
}

function writeProgress({ wins, charges, bestTime, breakingBad }) {
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      wins, charges, bestTime, breakingBad, bestTimeSeason: BEST_TIME_SEASON
    }));
  } catch {
    // Progress still works in this session when the browser disallows storage.
  }
}

function readProgress(fallback) {
  try {
    const value = JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY));
    if (!Number.isSafeInteger(value?.wins) || !Number.isSafeInteger(value.charges) ||
        value.wins < 0 || value.charges < 0) return fallback;
    const currentSeason = value.bestTimeSeason === BEST_TIME_SEASON;
    const progress = {
      wins: value.wins,
      charges: value.charges,
      bestTime: currentSeason && Number.isFinite(value.bestTime) && value.bestTime > 0 ? value.bestTime : null,
      breakingBad: value.breakingBad === true
    };
    if (!currentSeason) writeProgress(progress);
    return progress;
  } catch {
    return fallback;
  }
}

const solids = Array.from({length:7}, (_, index) => ({
  kind:'barrier', index, x:index-3, z:STONE_Z, width:.88, depth:.56, height:.65
})).concat({ ...SIGN, kind:'sign', index:-1 },
  COURSE_CARS.map((car, index) => ({ ...car, kind:'car', index, height:1.5 })));

const roadSide = (x, z) => outerCurbDistance(x, z) <= 0;

// Intersect the motion segment with an obstacle expanded by the rider's radius.
// Tangent motion and exits remain free, including when landing on top of a solid.
function boxEntry(x, z, dx, dz, solid) {
  let near = -Infinity;
  let far = Infinity;
  for (const [p, delta, center, width] of [[x, dx, solid.x, solid.width], [z, dz, solid.z, solid.depth]]) {
    const extent = width / 2 + RIDER_RADIUS;
    const offset = p - center;
    if (Math.abs(delta) < 1e-9) {
      if (Math.abs(offset) >= extent) return Infinity;
    } else {
      const a = (-extent - offset) / delta;
      const b = (extent - offset) / delta;
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
    }
  }
  return near >= -1e-7 && near <= 1 && far > Math.max(0, near) ? Math.max(0, near) : Infinity;
}

function lastLegalFraction(x, z, dx, dz, legal) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    if (legal(x + dx * mid, z + dz * mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

function freshObstacles() {
  return {
    barrierHP: Array(7).fill(BARRIER_MAX_HP), signHP: SIGN_MAX_HP,
    smashedCount: 0, smashedMask: 0, rolledMask: 0, signRolled: false,
    scannerCrushed: false, carScuffs: COURSE_CARS.map(() => 0)
  };
}

function startingState() {
  return {
    ...START, y: groundHeightAt(START.x, START.z), speed: 0, elapsed: 0, phase: 'ready',
    pushing: false, touchingCar: -1, countdownLeft: 0,
    flying: false, flightHeight: 0, curbCleared: false, barrierCleared: false,
    onGrass: false, exposure: 0,
    inBeam: false, scanAngle: scanAngleAt(0), blockedBy: null, targetBarrier: -1
  };
}

export function createGame({ onEvent = () => {} } = {}) {
  const emptyProgress = { wins: 0, charges: 0, bestTime: null, breakingBad: false };
  const state = {
    ...startingState(), ...freshObstacles(), ...readProgress(emptyProgress), vehicle: 'bike', throttle: 0
  };
  let flightStarted = null;
  let launchHeight = 0;
  let curbHopStarted = -Infinity;
  let lastTap = -Infinity;
  let idleTime = 0;
  let pausedPhase = 'playing';

  function refreshRun() {
    Object.assign(state, startingState());
    flightStarted = null;
    launchHeight = 0;
    curbHopStarted = lastTap = -Infinity;
    idleTime = 0;
  }

  function saveProgress() {
    writeProgress(state);
  }

  function choose(type) {
    if (state.phase !== 'ready' || !['bike', 'scooter', 'roller'].includes(type)) return;
    if (type !== state.vehicle) {
      state.vehicle = type;
      onEvent('vehicle', { vehicle: type });
    }
  }

  function newGrid() {
    refreshRun();
    Object.assign(state, freshObstacles());
  }

  function prepareStart() {
    if (!['ready','caught','won'].includes(state.phase)) return;
    newGrid();
    state.countdownLeft = 3;
    state.phase = 'countdown';
    onEvent('countdown', {number:3});
  }

  function start() {
    if (state.phase === 'playing' || state.phase === 'paused') return;
    if (state.phase === 'countdown' && state.countdownLeft > 1e-8) return;
    if (state.phase !== 'countdown') newGrid();
    state.countdownLeft = 0;
    state.phase = 'playing';
    onEvent('start');
  }

  function reset() {
    refreshRun();
    onEvent('reset');
  }

  function pause() {
    if (state.phase !== 'playing' && state.phase !== 'countdown') return;
    pausedPhase = state.phase;
    state.phase = 'paused';
    onEvent('pause');
  }

  function resume() {
    if (state.phase !== 'paused') return;
    state.phase = pausedPhase;
    onEvent('resume');
  }

  function setThrottle(value) {
    if (state.phase !== 'countdown' && Number.isFinite(value)) state.throttle = clamp(value, 0, 1);
  }

  function present(solid) {
    if (solid.kind === 'car') return true;
    return solid.kind === 'sign' ? state.signHP > 0 : state.barrierHP[solid.index] > 0;
  }

  function firstSolid(dx, dz) {
    let target = null;
    let fraction = Infinity;
    let nearest = Infinity;
    for (const solid of solids) {
      if (!present(solid) || state.flightHeight > solid.height + .03) continue;
      const t = boxEntry(state.x, state.z, dx, dz, solid);
      if (!Number.isFinite(t)) continue;
      const distance = Math.hypot(state.x + dx*t - solid.x, state.z + dz*t - solid.z);
      if (t < fraction || (t === fraction && distance < nearest)) {
        target = solid; fraction = t; nearest = distance;
      }
    }
    return { target, fraction };
  }

  function togglePush() {
    if (state.phase !== 'playing' || state.vehicle !== 'scooter' || state.flying) return false;
    if (state.pushing && Math.abs(outerCurbDistance(state.x, state.z)) < .78) return false;
    state.pushing = !state.pushing;
    state.speed = state.pushing ? 3.6 : 0;
    onEvent(state.pushing ? 'dismount' : 'remount');
    return true;
  }

  function recordStone(index, event) {
    const bit = 1 << index;
    if (state.smashedMask & bit) return;
    state.smashedMask |= bit;
    state.smashedCount++;
    onEvent(event, {index});
    if (state.smashedCount === 7 && !state.breakingBad) {
      Object.assign(state, readProgress(state));
      if (!state.breakingBad) {
        state.breakingBad = true;
        saveProgress();
        onEvent('achievement', {name:'breaking bad!'});
      }
    }
  }

  function tap() {
    if (state.phase !== 'playing' || state.elapsed - lastTap < 0.06) return;
    lastTap = state.elapsed;
    if (state.blockedBy === 'sign' && state.signHP > 0) {
      state.signHP--;
      onEvent('sign-strike', {hp: state.signHP});
      if (!state.signHP) {
        state.blockedBy = null;
        onEvent('sign-break');
      }
      return;
    }
    const index = state.targetBarrier;
    if (state.blockedBy === 'barrier' && index >= 0 && state.barrierHP[index] > 0) {
      const hp = --state.barrierHP[index];
      onEvent('strike', { index, hp });
      if (hp === 0) {
        state.blockedBy = null;
        state.targetBarrier = -1;
        if (state.vehicle === 'bike') state.speed = 4;
        recordStone(index, 'break');
      }
      return;
    }
    if (state.vehicle === 'bike') {
      const impulse = 3.25 * (1 - state.speed / 68);
      const cap = state.onGrass ? 21 : 30;
      if (state.speed < cap) state.speed = Math.min(cap, state.speed + impulse);
      onEvent('pedal');
    }
  }

  function fly() {
    if (state.phase !== 'playing') return false;
    Object.assign(state, readProgress(state));
    if (state.charges < 1) return false;
    const chained = state.flying;
    const remount = state.pushing;
    state.charges -= 1;
    saveProgress();
    state.pushing = false;
    state.blockedBy = null;
    state.targetBarrier = -1;
    state.touchingCar = -1;
    state.flying = true;
    flightStarted = state.elapsed;
    const aboveGround = state.y - groundHeightAt(state.x, state.z);
    launchHeight = clamp(Math.max(aboveGround, state.flightHeight), 0, FLIGHT_APEX);
    state.flightHeight = launchHeight;
    curbHopStarted = -Infinity;
    const launchSpeed = {bike: 22, scooter: 14, roller: 5};
    state.speed = Math.max(state.speed, launchSpeed[state.vehicle]);
    if (remount) onEvent('remount');
    onEvent('flight', { remaining: state.charges, chained });
    return true;
  }

  function updateFlight() {
    if (!state.flying) return;
    const t = (state.elapsed - flightStarted) / FLIGHT_TIME;
    if (t >= 1 - 1e-9) {
      state.flightHeight = 0;
      state.flying = false;
      onEvent('land');
      return;
    }
    // An air boost starts at the current height and renews the arc to the same apex.
    const startHeight = t < .5 ? launchHeight : 0;
    state.flightHeight = startHeight + (FLIGHT_APEX - startHeight) * Math.sin(Math.PI * t);
  }

  function win() {
    Object.assign(state, readProgress(state));
    state.phase = 'won';
    state.speed = 0;
    state.wins += 1;
    const awarded = state.wins % 3 === 0;
    if (awarded) state.charges += 1;
    state.bestTime = Math.min(state.bestTime ?? Infinity, state.elapsed);
    saveProgress();
    onEvent('won', { awarded, bestTime: state.bestTime, time: state.elapsed, wins: state.wins });
  }

  function roll(dt, steering, brake) {
    const target = state.flying ? 5 : (brake ? 0 : state.throttle * 5);
    state.speed += clamp(target - state.speed, -15 * dt, 6 * dt);
    state.heading -= steering * 1.35 * dt;
    state.heading = Math.atan2(Math.sin(state.heading), Math.cos(state.heading));
    const distance = state.speed * dt / 3.6;
    const x = state.x - Math.sin(state.heading) * distance;
    const z = state.z - Math.cos(state.heading) * distance;
    state.x = clamp(x, -43, 43);
    state.z = clamp(z, -45, 43);
    if (x !== state.x || z !== state.z) state.speed = 0;
    state.y = groundHeightAt(state.x, state.z) + state.flightHeight;
    if (state.flying) return;
    const drum = drumFootprint(state.x, state.z, state.heading);
    for (const solid of solids) {
      if (solid.kind === 'car' || !present(solid) ||
          !drumHits(drum, solid.x, solid.z, solid.width / 2, solid.depth / 2)) continue;
      if (solid.kind === 'barrier') {
        state.barrierHP[solid.index] = 0;
        state.rolledMask |= 1 << solid.index;
        recordStone(solid.index, 'roll-stone');
      } else {
        state.signHP = 0;
        state.signRolled = true;
        onEvent('roll-sign');
      }
    }
    if (!state.scannerCrushed && drumHits(drum, SCAN.x, SCAN.z, .34, .34)) {
      state.scannerCrushed = true;
      onEvent('roll-scanner');
    }
  }

  function scrapeCar(car, dx, dz, fraction) {
    const gapX = Math.abs(Math.abs(state.x - car.x) - car.width / 2 - RIDER_RADIUS);
    const gapZ = Math.abs(Math.abs(state.z - car.z) - car.depth / 2 - RIDER_RADIUS);
    const longSide = gapX < gapZ;
    const side = longSide ? (state.x < car.x ? 1 : 2) : (state.z > car.z ? 4 : 8);
    if (state.speed > 0.5 && (state.touchingCar !== car.index || !(state.carScuffs[car.index] & side))) {
      state.carScuffs[car.index] |= side;
      onEvent('car-scrape', {index:car.index, side});
      state.speed *= .72;
    }
    state.touchingCar = car.index;
    // Remove the inward component of the remaining displacement. The rider can
    // graze the body and continue alongside it, including close to another solid.
    const sx = longSide ? 0 : dx * (1 - fraction);
    const sz = longSide ? dz * (1 - fraction) : 0;
    if (Math.abs(longSide ? dz : dx) < Math.hypot(dx,dz) * .12) state.speed = 0;
    let f = Math.min(1, Math.max(0, firstSolid(sx,sz).fraction - 1e-5));
    if (!driveableAt(state.x + sx*f, state.z + sz*f)) {
      f *= lastLegalFraction(state.x, state.z, sx*f, sz*f, driveableAt);
    }
    state.x += sx * f;
    state.z += sz * f;
  }

  function step(dt, steering, brake) {
    state.elapsed += dt;
    state.scanAngle = scanAngleAt(state.elapsed);
    updateFlight();
    if (state.vehicle === 'roller') {
      const {x, z} = state;
      roll(dt, steering, brake);
      const gateX = finishCrossingX(x, z, state.x, state.z, true);
      if (gateX !== null && Math.abs(gateX) <= FINISH_HALF_WIDTH) win();
      return;
    }

    if (state.pushing) {
      state.speed = brake ? 0 : 3.6;
    } else if (state.vehicle === 'scooter') {
      const target = state.throttle * (state.onGrass && !state.flying ? 11 : 15);
      const rate = target > state.speed ? 8.8 : 5;
      state.speed += clamp(target - state.speed, -rate * dt, rate * dt);
    } else {
      const drag = 0.8 + state.speed * 0.042 + (state.onGrass && !state.flying ? 1.8 : 0);
      state.speed = Math.max(0, state.speed - drag * dt);
    }
    if (state.flying) state.speed = Math.max(12, state.speed);
    if (brake && !state.flying) state.speed = Math.max(0, state.speed - 22 * dt);

    const turnRate = state.pushing ? 2.05 : 2.15 - 0.026 * state.speed;
    state.heading -= steering * turnRate * dt;
    state.heading = Math.atan2(Math.sin(state.heading), Math.cos(state.heading));
    const forwardX = -Math.sin(state.heading);
    const forwardZ = -Math.cos(state.heading);
    const distance = state.speed * dt / 3.6;
    const dx = forwardX * distance, dz = forwardZ * distance;
    const x = state.x, z = state.z;
    let fraction = 1;
    let obstruction = null;
    let obstacle = null;
    if (!driveableAt(x + dx, z + dz)) {
      fraction = lastLegalFraction(x, z, dx, dz, driveableAt);
      obstruction = 'vegetation';
    }
    const startedOnRoad = roadSide(x, z);
    const crossing = startedOnRoad && !roadSide(x + dx * fraction, z + dz * fraction);
    const canClimb = state.flying || state.pushing || (state.vehicle === 'bike' && state.speed >= CURB_SPEED);
    if (crossing && !canClimb) {
      fraction = lastLegalFraction(x, z, dx, dz, roadSide);
      obstruction = 'curb';
    }
    const hit = firstSolid(dx, dz);
    if (hit.fraction <= fraction) {
      fraction = Math.max(0, hit.fraction - 1e-5);
      obstacle = hit.target;
      obstruction = obstacle.kind;
    } else if (distance === 0 && !obstruction) {
      // Keep a stationary, facing rider in reach, including a scooter at zero throttle.
      obstacle = firstSolid(forwardX * .10, forwardZ * .10).target;
      if (obstacle) obstruction = obstacle.kind;
      else if (state.blockedBy === 'curb' && !canClimb &&
               !roadSide(x + forwardX * .025, z + forwardZ * .025)) obstruction = 'curb';
    }
    state.x = x + dx * fraction;
    state.z = z + dz * fraction;
    if (startedOnRoad && !roadSide(state.x, state.z) && canClimb) {
      state.curbCleared = true;
      if (!state.pushing && !state.flying) {
        curbHopStarted = state.elapsed;
        state.speed *= 0.90;
      }
      onEvent('curb-clear', {pushing: state.pushing});
    }
    const previousBlock = state.blockedBy, previousTarget = state.targetBarrier;
    state.blockedBy = obstruction;
    state.targetBarrier = obstacle?.kind === 'barrier' ? obstacle.index : -1;
    if (obstruction !== 'car') state.touchingCar = -1;
    if (obstruction === 'car') {
      scrapeCar(obstacle, dx, dz, fraction);
    } else if (obstruction === 'curb') {
      state.speed = 0;
      if (previousBlock !== 'curb') onEvent('curb-bump');
    } else if (obstruction) {
      state.speed = 0;
      if (obstruction !== previousBlock || previousTarget !== state.targetBarrier) {
        onEvent(obstruction + '-blocked', {index: state.targetBarrier});
      }
    }
    if (state.curbCleared && !state.barrierCleared && z > ROW_EXIT_Z && state.z <= ROW_EXIT_Z &&
        state.x >= leftEdgeAt(ROW_EXIT_Z) && state.x <= rightEdgeAt(ROW_EXIT_Z)) {
      state.barrierCleared = true;
      onEvent('barrier-clear');
    }
    const gateX = finishCrossingX(x, z, state.x, state.z);
    if (gateX !== null && Math.abs(gateX) > FINISH_HALF_WIDTH) onEvent('entrance-blocked');
    state.onGrass = !state.flying && state.z >= -9 && state.x > 3.9 &&
      outerCurbDistance(state.x, state.z) > OUTER_SIDEWALK_WIDTH;
    const hop = clamp((state.elapsed - curbHopStarted) / 0.34, 0, 1);
    let support = state.flightHeight;
    for (const solid of solids) {
      if (present(solid) && Math.abs(state.x - solid.x) < solid.width/2 + RIDER_RADIUS - 1e-5 &&
          Math.abs(state.z - solid.z) < solid.depth/2 + RIDER_RADIUS - 1e-5) support = Math.max(support, solid.height);
    }
    state.y = groundHeightAt(state.x, state.z) + support + Math.sin(hop * Math.PI) * 0.17;

    state.inBeam = inScanField(state.x, state.z, state.scanAngle);
    state.exposure = clamp(state.exposure + (state.inBeam ? 0.76 : -0.96) * dt, 0, 1);
    if (state.exposure >= 1) {
      state.phase = 'caught';
      state.speed = 0;
      onEvent('caught');
    } else if (gateX !== null && Math.abs(gateX) <= FINISH_HALF_WIDTH && state.curbCleared && state.barrierCleared) {
      win();
    }
  }

  function update(dt, steering = 0, brake = false) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    if (state.phase === 'ready') {
      idleTime += Math.min(dt, 0.25);
      state.scanAngle = scanAngleAt(idleTime);
      return;
    }
    if (state.phase === 'countdown') {
      const before = Math.ceil(state.countdownLeft - 1e-8);
      state.countdownLeft = Math.max(0, state.countdownLeft - Math.min(dt, .25));
      const number = Math.ceil(state.countdownLeft - 1e-8);
      if (!number) start();
      else if (number !== before) onEvent('countdown-tick', {number});
      return;
    }
    if (state.phase !== 'playing') return;
    // Bounded substeps avoid tunneling or instant detection after a slow frame.
    const duration = Math.min(dt, 0.25);
    const slices = Math.ceil(duration * 60);
    const steer = Number.isFinite(steering) ? clamp(steering, -1, 1) : 0;
    for (let i = 0; i < slices && state.phase === 'playing'; i++) step(duration / slices, steer, brake);
  }

  return { state, choose, prepareStart, start, reset, pause, resume, tap, setThrottle, togglePush, fly, update };
}
