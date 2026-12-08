import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import { COURSE_CARS, SIGN, START, curbZAt, driveableAt, groundHeightAt } from '../src/course.js';
import { createCrushing } from '../src/crushing.js';
import { BARRIER_MAX_HP, SIGN_MAX_HP, createGame, inScanField } from '../src/game.js';

function frames(game, count, steering = 0, brake = false) {
  for (let i = 0; i < count; i++) game.update(1 / 60, steering, brake);
}

test('the new season clears a legacy personal best once and preserves rewards and subsequent records', t => {
  const key = 'ri-arcade.progress.v1';
  const legacy = { wins: 5, charges: 1, bestTime: .5, breakingBad: true };
  const records = new Map([[key, JSON.stringify(legacy)]]);
  let writes = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {
    getItem: name => records.get(name) ?? null,
    setItem(name, value) { records.set(name, value); writes++; }
  }});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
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
  s.charges = 1;
  assert.equal(g.fly(), false);
  assert.equal(s.charges, 1);
  assert.equal(g.togglePush(), false);

  let passedThroughBeam = false;
  for (let i = 0; i < 36 * 60; i++) {
    g.update(1 / 60);
    assert.ok(s.speed <= 5);
    passedThroughBeam ||= inScanField(s.x, s.z, s.scanAngle);
  }
  assert.equal(s.speed, 5);
  assert.ok(s.z < -18 && passedThroughBeam);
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
