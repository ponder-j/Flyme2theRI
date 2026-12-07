import assert from 'node:assert/strict';
import test from 'node:test';
import { START, crossingPoint, curbZAt, roadPose } from '../src/course.js';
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
