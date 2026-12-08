import assert from 'node:assert/strict';
import test from 'node:test';
import { ARC_LENGTH, ROAD_HALF_WIDTH, START, crossingPoint, curbZAt, driveableAt, groundHeightAt, roadPose } from '../src/course.js';
import { BARRIER_MAX_HP, createGame } from '../src/game.js';

test('the incoming avenue and spawn point face the central gap, clear of the crossing', () => {
  const approach = roadPose(-8);
  assert.equal(approach.x, START.x);
  assert.equal(approach.tx, 0);
  assert.equal(START.x, 0.5);
  assert.equal(START.heading, 0);
  for (const side of [-1.88, 1.88]) {
    for (const distance of [0, 13]) assert.ok(crossingPoint(side, distance).x > START.x + 3);
  }
});

test('the limited scooter stops until its rider pushes across the curb', () => {
  const game = createGame();
  const s = game.state;
  game.choose('scooter');
  game.setThrottle(1);
  game.start();
  for (let i = 0; i < 9 * 60; i++) game.update(1 / 60);
  assert.equal(s.blockedBy, 'curb');
  assert.equal(s.curbCleared, false);
  assert.equal(game.togglePush(), true);
  assert.equal(game.togglePush(), false);
  for (let i = 0; i < 75; i++) game.update(1 / 60);
  assert.equal(s.curbCleared, true);
  assert.ok(s.z < curbZAt(s.x) - 0.8);
  assert.equal(game.togglePush(), true);
  assert.equal(s.pushing, false);
});

test('holding a turn reverses the direction of travel', () => {
  const game = createGame();
  game.start();
  for (let i = 0; i < 88; i++) game.update(1 / 60, 1);
  assert.ok(Math.cos(game.state.heading) < -0.99);
  game.tap();
  game.update(0.25);
  assert.ok(game.state.z > START.z);
});

test('curb entry uses actual approach speed and cannot be charged against the curb', () => {
  for (const [speed, canCross] of [[19.9, false], [20.1, true]]) {
    const game = createGame();
    game.start();
    const s = game.state;
    Object.assign(s, { z: curbZAt(s.x) + 0.005, speed });
    game.update(1 / 120);
    assert.equal(s.curbCleared, canCross);
    if (!canCross) {
      for (let i = 0; i < 60; i++) {
        game.tap();
        game.update(1 / 60);
      }
      assert.equal(s.curbCleared, false);
      assert.equal(s.speed, 0);
    }
  }
});

// The outer end of the zebra crossing meets the brick sidewalk beside the shrubs.
// Face directly out of the bend so that side of the street is tested independently.
const curb = crossingPoint(0, 0);
const road = crossingPoint(0, 1);
const outward = { x: curb.x - road.x, z: curb.z - road.z };

function atCrosswalk(vehicle, speed) {
  const game = createGame();
  game.choose(vehicle);
  game.start();
  game.setThrottle(1);
  Object.assign(game.state, crossingPoint(0, .04), {
    heading: Math.atan2(-outward.x, -outward.z), speed
  });
  return game;
}

function distancePastCurb({ x, z }) {
  return (x - curb.x) * outward.x + (z - curb.z) * outward.z;
}

test('a fast bicycle rides over the sidewalk into the open grass before the remaining hedge', () => {
  const game = atCrosswalk('bike', 25);
  const s = game.state;
  game.update(.1);
  assert.ok(distancePastCurb(s) > .4, 'the rider should be on the brick sidewalk');
  assert.equal(s.curbCleared, true);
  assert.equal(s.onGrass, false);
  assert.ok(groundHeightAt(s.x, s.z) > groundHeightAt(road.x, road.z) + .15);
  assert.ok(s.y >= groundHeightAt(s.x, s.z));

  while (s.elapsed < 1 && s.z > -0.8) game.update(1 / 60);
  assert.ok(s.z <= -0.8 && s.speed > 0, 'the grass beyond the pavers must admit the rider');
  assert.equal(s.onGrass, true);
  for (let i = 0; i < 60; i++) game.update(1 / 60);
  const stoppedAt = distancePastCurb(s);
  assert.ok(s.z < -1.6 && s.z > -2.2, 'the next shrub still bounds the clearing');
  assert.equal(s.blockedBy === 'curb', false);
  for (let i = 0; i < 60; i++) {
    if (i % 6 === 0) game.tap();
    game.update(1 / 60);
  }
  assert.ok(Math.abs(distancePastCurb(s) - stoppedAt) < .01);
  assert.equal(s.speed, 0);
});

test('the cleared grass joins the gravel trail without opening the adjacent thickets', () => {
  const game = atCrosswalk('scooter', 15);
  game.update(1 / 60);
  assert.equal(game.togglePush(), true);
  for (const point of [
    crossingPoint(0, -0.85),
    { x: 7.65, z: 0.13 }, { x: 7.59, z: -1.59 }, { x: 5.35, z: -1.45 },
  ]) pushTo(game, point);
  assert.equal(game.state.blockedBy, null);
  assert.equal(driveableAt(7.64, -3.12), false);
  assert.equal(driveableAt(9.43, -0.99), false);
});

test('a bicycle below 20 km/h collides with the outer curb', () => {
  const game = atCrosswalk('bike', 19);
  game.update(1 / 60);
  assert.equal(game.state.blockedBy, 'curb');
  assert.equal(game.state.curbCleared, false);
  assert.ok(distancePastCurb(game.state) < .01);
  assert.equal(game.state.speed, 0);
});

test('the raised brick sidewalk continues onto both straight arms of the avenue', () => {
  for (const s of [-8, ARC_LENGTH + 10]) {
    const pose = roadPose(s);
    const game = createGame();
    game.start();
    Object.assign(game.state, {
      x: pose.x + (ROAD_HALF_WIDTH - 0.04) * pose.nx,
      z: pose.z + (ROAD_HALF_WIDTH - 0.04) * pose.nz,
      heading: Math.atan2(-pose.nx, -pose.nz),
      speed: 24,
    });
    game.update(0.12);
    assert.equal(game.state.curbCleared, true);
    assert.equal(game.state.blockedBy, null);
    assert.equal(groundHeightAt(game.state.x, game.state.z), 0.24);
    assert.equal(game.state.onGrass, false);
  }
});

function pushTo(game, point) {
  const s = game.state;
  for (let i = 0; i < 420; i++) {
    const dx = point.x - s.x, dz = point.z - s.z;
    if (Math.hypot(dx, dz) < .06) return;
    const turn = Math.atan2(-dx, -dz) - s.heading;
    const angle = Math.atan2(Math.sin(turn), Math.cos(turn));
    const steering = Math.max(-1, Math.min(1, -angle * 5));
    game.update(1 / 60, steering, Math.abs(angle) > .13);
  }
  assert.fail(`pushing stopped at (${s.x}, ${s.z}) on the way to (${point.x}, ${point.z})`);
}

test('a limited scooter can be pushed over the outer curb and along the sidewalk to the trail', () => {
  const game = atCrosswalk('scooter', 15);
  const s = game.state;
  game.update(1 / 60);
  assert.equal(s.blockedBy, 'curb');
  assert.equal(s.curbCleared, false);
  assert.equal(game.togglePush(), true);
  assert.equal(game.togglePush(), false);
  pushTo(game, crossingPoint(0, -.8));
  assert.equal(s.curbCleared, true);
  assert.equal(s.onGrass, false);
  assert.ok(Math.abs(s.y - groundHeightAt(s.x, s.z)) < .01);
  assert.ok(s.y > groundHeightAt(road.x, road.z) + .15);

  // Follow the raised strip around the bend, then turn into the grass trail.
  const bend = roadPose(ARC_LENGTH * .75);
  pushTo(game, {
    x: bend.x + (ROAD_HALF_WIDTH + .8) * bend.nx,
    z: bend.z + (ROAD_HALF_WIDTH + .8) * bend.nz
  });
  pushTo(game, {x: 5.25, z: -.6});
  assert.equal(s.onGrass, true);
  assert.equal(game.togglePush(), true);
  assert.equal(s.pushing, false);
});

test('destroyed stones survive elapsed time, pause and garage until the next start', () => {
  const game = createGame();
  const s = game.state;
  game.start();
  for (let i = 0; i < 50 * 60; i++) {
    const stop = s.z < -9.7;
    if (!stop && i % 5 === 0) game.tap();
    game.update(1 / 60, 0, stop);
  }
  assert.equal(s.phase, 'playing');
  assert.ok(s.elapsed > 49 && s.z < -13);
  const remaining = [...s.barrierHP];
  assert.equal(remaining.filter(hp => hp === 0).length, 2);
  game.pause();
  game.update(1);
  game.resume();
  game.reset();
  game.choose('scooter');
  assert.deepEqual(s.barrierHP, remaining);
  assert.equal(s.smashedCount, 2);
  game.start();
  assert.deepEqual(s.barrierHP, Array(7).fill(BARRIER_MAX_HP));
  assert.equal(s.smashedCount, 0);
  assert.equal(s.smashedMask, 0);
});
