import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import { COURSE_CARS, SIGN, START, curbZAt, driveableAt, groundHeightAt } from '../src/course.js';
import { createCrushing } from '../src/crushing.js';
import { BARRIER_MAX_HP, SIGN_MAX_HP, createGame, inScanField } from '../src/game.js';

function frames(game, count, steering = 0, brake = false) {
  for (let i = 0; i < count; i++) game.update(1 / 60, steering, brake);
}

function useLocalStorage(t, storage) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: storage});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
}

test('earned flights stack across reloads and can be spent while pushing, airborne, and after landing', t => {
  const saved = new Map();
  useLocalStorage(t, {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value)
  });
  const rider = createGame();
  for (let win = 1; win <= 9; win++) {
    rider.start();
    for (let frame = 0; frame < 900 && rider.state.phase === 'playing'; frame++) {
      if (frame % 8 === 0) rider.tap();
      rider.update(1 / 60);
    }
    assert.equal(rider.state.wins, win);
    assert.equal(rider.state.charges, Math.floor(win / 3));
  }
  assert.equal(rider.fly(), false, 'a finished race cannot spend a charge');
  const events = [];
  const game = createGame({onEvent: (name, data) => events.push([name, data])});
  const s = game.state;
  assert.equal(s.charges, 3);
  assert.equal(game.fly(), false);
  game.choose('scooter');
  game.setThrottle(1);
  game.prepareStart();
  assert.equal(game.fly(), false);
  frames(game, 180);
  for (let i = 0; i < 480 && s.blockedBy !== 'curb'; i++) game.update(1 / 60);
  assert.equal(s.blockedBy, 'curb');
  assert.equal(game.togglePush(), true);
  assert.equal(game.fly(), true);
  assert.equal(s.pushing, false);
  assert.deepEqual(events.slice(-2), [['remount', undefined], ['flight', {remaining: 2, chained: false}]]);
  frames(game, 30);
  assert.ok(s.curbCleared && s.flightHeight > 0 && s.speed <= 15);
  const midair = s.flightHeight;
  game.pause();
  frames(game, 30);
  assert.equal(game.fly(), false);
  assert.equal(s.flightHeight, midair);
  assert.equal(s.charges, 2);
  game.resume();
  assert.equal(game.fly(), true);
  assert.ok(Math.abs(s.flightHeight - midair) < 1e-8, 're-boost must begin at the existing altitude');
  for (let frame = 0; frame < 132; frame++) {
    game.update(1 / 60);
    assert.ok(s.flightHeight <= 2.71 && s.speed <= 15);
  }
  assert.equal(s.flying, true, 're-boost extends the original 2.5 second flight');
  frames(game, 20);
  assert.equal(s.flightHeight, 0);
  assert.equal(s.flying, false);
  assert.equal(game.fly(), true);
  assert.equal(game.fly(), false);
  assert.deepEqual(events.filter(([name]) => name === 'flight').map(([,detail]) => detail), [
    {remaining: 2, chained: false}, {remaining: 1, chained: true}, {remaining: 0, chained: false}
  ]);
  assert.equal(s.charges, 0);
  assert.equal(createGame().state.charges, 0);
});

test('a stopped bike can fly over a stone and a captured rider keeps their unused charges', () => {
  const game = createGame();
  const s = game.state;
  game.start();
  Object.assign(s, {x: 0, z: -2.02, heading: 0, charges: 2, speed: 0});
  game.update(1 / 60);
  assert.equal(s.blockedBy, 'barrier');
  assert.equal(game.fly(), true);
  frames(game, 50);
  assert.ok(s.z < -3.35 && s.flying && s.speed <= 30);
  assert.ok(s.barrierHP.every(hp => hp === BARRIER_MAX_HP));
  game.reset();
  game.start();
  Object.assign(s, {x: 0, z: -1.9, speed: 0});
  frames(game, 720, 0, true);
  assert.equal(s.phase, 'caught');
  assert.equal(game.fly(), false);
  assert.equal(s.charges, 1);
});

test('an airborne roller stays within the speed limit and only flattens objects after landing', () => {
  const game = createGame();
  const s = game.state;
  game.choose('roller');
  game.start();
  Object.assign(s, {x: 3.97, z: -.7, heading: 0, speed: 0, charges: 1});
  assert.equal(game.fly(), true);
  for (let frame = 0; frame < 160; frame++) {
    game.update(1 / 60);
    assert.ok(s.speed <= 5);
    assert.equal(s.rolledMask, 0);
    assert.equal(s.signRolled, false);
  }
  assert.ok(s.z < -4 && !s.flying);
  assert.equal(s.flightHeight, 0);
  Object.assign(s, {z: -1.7});
  game.update(1 / 60);
  assert.ok(s.rolledMask && s.signRolled);
});

test('taking off from an elevated solid preserves the existing height', () => {
  const g = createGame();
  const s = g.state;
  g.start();
  Object.assign(s, {x: COURSE_CARS[0].x, z: COURSE_CARS[0].z, speed: 0, charges: 1});
  g.update(1 / 60);
  const roofHeight = s.y - groundHeightAt(s.x, s.z);
  assert.ok(roofHeight > 1);
  assert.equal(g.fly(), true);
  assert.ok(Math.abs(s.flightHeight - roofHeight) < 1e-8);
  g.update(1 / 60);
  assert.ok(s.flightHeight > roofHeight);
});

test('the new season clears a legacy personal best once and preserves rewards and subsequent records', t => {
  const key = 'ri-arcade.progress.v1';
  const legacy = { wins: 5, charges: 1, bestTime: .5, breakingBad: true };
  const records = new Map([[key, JSON.stringify(legacy)]]);
  let writes = 0;
  useLocalStorage(t, {
    getItem: name => records.get(name) ?? null,
    setItem(name, value) { records.set(name, value); writes++; }
  });

  const first = createGame().state;
  assert.deepEqual([first.bestTime, first.wins, first.charges, first.breakingBad], [null, 5, 1, true]);
  assert.equal(JSON.parse(records.get(key)).bestTime, null);
  const g = createGame();
  assert.equal(writes, 1, 'migration should persist on first open and run only once');

  g.start();
  for (let i = 0; i < 1200 && g.state.phase === 'playing'; i++) {
    if (i % 8 === 0) g.tap();
    g.update(1 / 60);
  }
  assert.equal(g.state.phase, 'won');
  const earned = g.state.elapsed;
  assert.ok(earned > legacy.bestTime);
  assert.equal(g.state.bestTime, earned);
  const reopened = createGame();
  for (let i = 0; i < 2; i++) {
    reopened.prepareStart();
    frames(reopened, 180);
    reopened.reset();
  }
  const { bestTime, wins, charges, breakingBad } = createGame().state;
  assert.deepEqual({ bestTime, wins, charges, breakingBad }, {
    bestTime: earned, wins: 6, charges: 2, breakingBad: true
  });
  assert.equal(writes, 2, 'reopening and starting again must not clear the new best');
});

test('3, 2, 1, GO freezes the rider, scanner and timer, including while paused', () => {
  const calls = [];
  const g = createGame({onEvent: (name, data) => calls.push([name, data?.number])});
  const s = g.state;
  g.choose('scooter');
  g.setThrottle(.4);
  g.prepareStart();
  const scan = s.scanAngle;
  g.prepareStart();
  g.start();
  g.choose('roller');
  g.setThrottle(1);
  g.tap();
  assert.equal(g.togglePush(), false);
  assert.equal(g.fly(), false);
  frames(g, 60, 1);
  assert.equal(s.phase, 'countdown');
  assert.equal(s.vehicle, 'scooter');
  assert.equal(s.throttle, .4);
  g.pause();
  const remaining = s.countdownLeft;
  frames(g, 180);
  assert.equal(s.countdownLeft, remaining);
  g.resume();
  assert.equal(s.phase, 'countdown');
  frames(g, 119, -1);
  assert.equal(s.phase, 'countdown');
  assert.deepEqual([s.x, s.z, s.heading, s.speed], [START.x, START.z, START.heading, 0]);
  assert.deepEqual([s.elapsed, s.exposure, s.scanAngle], [0, 0, scan]);
  g.update(1 / 60);
  assert.equal(s.phase, 'playing');
  assert.equal(s.elapsed, 0);
  assert.deepEqual(calls.filter(([n]) => n.startsWith('countdown') || n === 'start'), [
    ['countdown', 3], ['countdown-tick', 2], ['countdown-tick', 1], ['start', undefined]
  ]);
  g.update(1 / 60);
  assert.ok(s.elapsed > 0 && s.z < START.z);
});

test('roller throttle, steering and brakes work through planted ground and solid obstacles', () => {
  const g = createGame();
  const s = g.state;
  g.choose('roller');
  g.setThrottle(1);
  g.prepareStart();
  frames(g, 180);
  assert.equal(g.togglePush(), false);

  let passedThroughBeam = false;
  for (let i = 0; i < 32 * 60; i++) {
    g.update(1 / 60);
    assert.ok(s.speed <= 5);
    passedThroughBeam ||= inScanField(s.x, s.z, s.scanAngle);
  }
  assert.equal(s.speed, 5);
  assert.ok(s.z < -14 && s.z > -18 && passedThroughBeam);
  assert.deepEqual([s.phase, s.wins, s.inBeam, s.exposure], ['playing', 0, false, 0]);
  assert.ok(s.rolledMask && s.smashedCount > 0);
  const flattened = s.barrierHP.map(hp => !hp);
  assert.ok(flattened.some(Boolean));

  Object.assign(s, {x: SIGN.x, z: 1, heading: 0});
  frames(g, 240);
  assert.equal(s.signHP, 0);
  assert.equal(s.signRolled, true);
  assert.ok(s.z < SIGN.z);
  const beyondHedge = 8.2;
  Object.assign(s, {x: beyondHedge, z: curbZAt(beyondHedge) + .5, heading: 0});
  frames(g, 180);
  assert.equal(driveableAt(s.x, s.z), false);
  assert.equal(s.blockedBy, null);
  frames(g, 90, 1, true);
  assert.ok(s.heading < -1);
  assert.equal(s.speed, 0);
  g.setThrottle(.5);
  frames(g, 120);
  assert.equal(s.speed, 2.5);
  assert.ok(s.x > beyondHedge);
  g.pause();
  g.resume();
  g.reset();
  g.choose('bike');
  assert.ok(flattened.every((hit, i) => !hit || s.barrierHP[i] === 0));
  assert.equal(s.signRolled, true);
  g.prepareStart();
  assert.deepEqual(s.barrierHP, Array(7).fill(BARRIER_MAX_HP));
  assert.deepEqual([s.rolledMask, s.signHP, s.signRolled], [0, SIGN_MAX_HP, false]);
});

test('roller needs only to cross between the finish flags, from either side', () => {
  const wins = [];
  const g = createGame({onEvent: (name, detail) => { if (name === 'won') wins.push(detail); }});
  const s = g.state;
  g.choose('roller');
  g.setThrottle(1);
  for (const side of [1, -1, 1]) {
    g.start();
    Object.assign(s, {x: 4.55, z: -18 + side * .01, heading: side === 1 ? 0 : Math.PI, speed: 5});
    g.update(.05);
    assert.equal(s.phase, 'playing', 'outside the flags is not the finish');
    Object.assign(s, {x: 4.45, z: -18 + side * .01});
    g.update(.05);
    assert.deepEqual([s.phase, s.speed, s.curbCleared, s.barrierCleared], ['won', 0, false, false]);
    const time = s.elapsed;
    g.update(.25);
    assert.equal(s.elapsed, time);
  }
  assert.deepEqual(wins.map(win => [win.wins, win.awarded]), [[1,false], [2,false], [3,true]]);
  assert.equal(s.charges, 1);
});

test('the drum lowers the raised ground and a shrub under it, leaving nearby scenery untouched', () => {
  const root = new Group();
  const crushing = createCrushing(root);
  const z = 0;
  const shrubs = [8, 11].map(x => {
    const floor = groundHeightAt(x, z);
    const geometry = new BoxGeometry(1, 2, 1).translate(x, floor + 1, z);
    const mesh = new Mesh(geometry, new MeshBasicMaterial());
    root.add(mesh);
    const owner = crushing.prop(x, z, .5, .5, floor);
    crushing.register(mesh, [{owner, count: geometry.attributes.position.count}]);
    return geometry;
  });
  function height(geometry) {
    geometry.computeBoundingBox();
    return geometry.boundingBox.max.y - geometry.boundingBox.min.y;
  }
  const original = shrubs.map(height);
  const originalGround = crushing.rollerGroundAt(8, z);
  assert.ok(originalGround > 0);
  crushing.crushAt(8, z + 1, 0);
  crushing.crushAt(8, z - 5, 0);
  assert.ok(height(shrubs[0]) < original[0] / 4);
  assert.equal(height(shrubs[1]), original[1]);
  assert.ok(crushing.rollerGroundAt(8, z) < originalGround / 4);
  assert.equal(crushing.rollerGroundAt(11, z), originalGround);
  crushing.resetCrushing();
  assert.deepEqual(shrubs.map(height), original);
  assert.equal(crushing.rollerGroundAt(8, z), originalGround);
});

test('both parked cars stop a head-on rider and allow a side scrape that persists in the garage', () => {
  assert.equal(COURSE_CARS.length, 2);
  const g = createGame();
  const s = g.state;
  g.choose('scooter');
  g.start();
  g.setThrottle(1);
  for (const [index, car] of COURSE_CARS.entries()) {
    const rear = car.z - car.depth / 2;
    Object.assign(s, {x: car.x, z: rear - .52, speed: 15, heading: Math.PI});
    frames(g, 10);
    assert.equal(s.blockedBy, 'car');
    assert.equal(s.touchingCar, index);
    assert.equal(s.speed, 0);
    assert.ok(s.z < rear);
    const stoppedZ = s.z;
    const endScuff = s.carScuffs[index];
    assert.ok(endScuff);
    for (let i = 0; i < 6; i++) {
      g.tap();
      frames(g, 5);
    }
    assert.ok(Math.abs(s.z - stoppedZ) < .01);
    assert.equal(s.carScuffs[index], endScuff);

    const side = car.x + car.width / 2;
    const approachZ = car.z + .5;
    Object.assign(s, {x: side + .52, z: approachZ, speed: 15, heading: Math.PI / 4});
    frames(g, 22);
    assert.equal(s.touchingCar, index);
    assert.ok(s.x > side && s.z < approachZ - .5, 'rider should slide along the outside of the body');
    assert.ok(s.speed > 0);
    assert.ok(s.carScuffs[index] & endScuff);
    assert.notEqual(s.carScuffs[index], endScuff, 'the end panel and side panel need distinct marks');
  }
  const scars = [...s.carScuffs];
  g.reset();
  g.choose('bike');
  assert.deepEqual(s.carScuffs, scars);
  g.prepareStart();
  assert.deepEqual(s.carScuffs, [0, 0]);
});

for (const vehicle of ['bike', 'scooter']) {
  test(`${vehicle} can reach the institute through the opening between both cars and retry at 3`, () => {
    const g = createGame();
    const s = g.state;
    g.choose(vehicle);
    g.prepareStart();
    frames(g, 180);
    for (let i = 0; i < 30 * 60 && s.phase === 'playing'; i++) {
      if (vehicle === 'scooter' && i === 60) g.setThrottle(1);
      if (i % 8 === 0) g.tap();
      if (!s.pushing && s.blockedBy === 'curb') g.togglePush();
      else if (s.pushing && s.z < curbZAt(s.x) - .81) g.togglePush();
      g.update(1 / 60);
    }
    assert.equal(s.phase, 'won');
    assert.ok(s.curbCleared && s.barrierCleared && s.z <= -18);
    assert.deepEqual(s.carScuffs, [0, 0]);
    g.prepareStart();
    assert.deepEqual([s.phase, s.countdownLeft, s.elapsed, s.wins], ['countdown', 3, 0, 1]);
  });
}
