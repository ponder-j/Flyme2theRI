import assert from 'node:assert/strict';
import test from 'node:test';
import { bindActionButton, bindTouchControls } from '../src/touch.js';

function fixture() {
  const buttons = Object.fromEntries(['left', 'right', 'gas', 'brake', 'pedal'].map(action => {
    const button = new EventTarget();
    button.dataset = action === 'pedal' ? {} : { hold: action };
    button.closest = () => button;
    return [action, button];
  }));
  const root = new EventTarget();
  const steering = { contains: button => button === buttons.left || button === buttons.right };
  root.querySelector = selector => selector === '#touch-pedal' ? buttons.pedal : steering;
  root.querySelectorAll = () => Object.values(buttons).filter(button => button.dataset.hold);
  root.ownerDocument = { elementFromPoint: x => x < 0 ? null : x < 50 ? buttons.left : buttons.right };
  const captures = new Set();
  root.setPointerCapture = id => captures.add(id);
  root.hasPointerCapture = id => captures.has(id);
  root.releasePointerCapture = id => captures.delete(id);

  const count = { taps: 0, gasReleases: 0 };
  const pad = bindTouchControls(root, { tap: () => count.taps++, onGasRelease: () => count.gasReleases++ });
  function emit(target, type, props) {
    target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));
  }
  function down(key, id, extra = {}) {
    emit(buttons[key], 'pointerdown', { pointerId: id, button: 0, ...extra });
  }
  return { pad, count, root, buttons, captures, emit, down };
}

test('one thumb can steer across both arrows while other fingers repeatedly pedal', () => {
  const { pad, count, root, buttons, emit, down } = fixture();
  down('left', 1);
  down('pedal', 2, { isPrimary: false });
  assert.equal(count.taps, 1);
  assert.equal(pad.held('left'), true);
  emit(root, 'pointerup', { pointerId: 2 });
  down('pedal', 3, { isPrimary: false });
  assert.equal(count.taps, 2);
  emit(root, 'pointermove', { pointerId: 1, clientX: -2, clientY: 10 });
  assert.equal(pad.held('left'), false);
  emit(root, 'pointermove', { pointerId: 1, clientX: 76, clientY: 10 });
  assert.equal(pad.held('right'), true);
  assert.equal(buttons.left.dataset.pressed, undefined);
  assert.equal(buttons.right.dataset.pressed, 'true');
  emit(root, 'lostpointercapture', { pointerId: 1 });
  assert.equal(pad.held('right'), false);
  assert.equal(pad.held('pedal'), true);
});

test('gas stays held until its last finger releases; cancellation and reset clear the controls once', () => {
  const { pad, count, root, buttons, captures, emit, down } = fixture();
  down('gas', 1);
  down('gas', 2, { isPrimary: false });
  down('brake', 3, { isPrimary: false });
  emit(root, 'pointercancel', { pointerId: 1 });
  assert.equal(count.gasReleases, 0);
  assert.equal(buttons.gas.dataset.pressed, 'true');
  pad.release('gas');
  assert.equal(count.gasReleases, 1);
  assert.deepEqual([...captures], [3]);
  assert.equal(pad.held('brake'), true);
  emit(root, 'lostpointercapture', { pointerId: 2 });
  pad.clear();
  assert.equal(count.gasReleases, 1);
  assert.equal(captures.size, 0);
  assert.equal(buttons.brake.dataset.pressed, undefined);
  down('gas', 5);
  pad.clear();
  assert.equal(count.gasReleases, 2);
});

test('pedal accepts keyboard clicks and counts a physical tap only once', () => {
  const { count, root, buttons, emit, down } = fixture();
  down('pedal', 1, { button: 2, pointerType: 'mouse' });
  assert.equal(count.taps, 0);
  down('pedal', 2);
  emit(root, 'pointerup', { pointerId: 2 });
  emit(buttons.pedal, 'click', { detail: 1 });
  assert.equal(count.taps, 1);
  emit(buttons.pedal, 'click', { detail: 0 });
  assert.equal(count.taps, 2);
  buttons.pedal.hidden = true;
  emit(buttons.pedal, 'click', { detail: 0 });
  assert.equal(count.taps, 2);
});

function actionFixture() {
  const button = new EventTarget();
  button.setPointerCapture = () => {};
  button.contains = node => node === button;
  button.ownerDocument = { elementFromPoint: x => x >= 0 && x <= 50 ? button : null };
  const activations = [];
  bindActionButton(button, event => activations.push(event.type));
  function emit(type, extra = {}) {
    const event = Object.assign(new Event(type), {
      button: 0, pointerType: 'touch', pointerId: 2, isPrimary: false,
      detail: 1, clientX: 25, clientY: 10, ...extra,
    });
    button.dispatchEvent(event);
  }
  return { emit, activations };
}

test('a second finger activates an action on release; its later click is consumed', () => {
  const { emit, activations } = actionFixture();
  emit('pointerdown');
  assert.deepEqual(activations, []);
  emit('pointerup');
  emit('click', { detail: 0 });
  assert.deepEqual(activations, ['pointerup']);
  emit('pointerdown');
  emit('pointerup');
  emit('click', { pointerType: undefined, pointerId: undefined, clientX: 24.75 });
  assert.deepEqual(activations, ['pointerup', 'pointerup']);
});

test('action buttons preserve primary touch, mouse and keyboard clicks after a second-finger tap', () => {
  const { emit, activations } = actionFixture();
  emit('pointerdown');
  emit('pointerup');
  emit('click', { detail: 0, pointerType: '', pointerId: -1 });
  for (const pointerType of ['touch', 'mouse']) {
    const primary = { pointerType, pointerId: 1, isPrimary: true };
    emit('pointerdown', primary);
    emit('pointerup', primary);
    emit('click', primary);
  }
  assert.deepEqual(activations, ['pointerup', 'click', 'click', 'click']);
});

test('dragging off an action button or cancelling a secondary touch does not activate it', () => {
  const { emit, activations } = actionFixture();
  emit('pointerdown');
  emit('pointerup', { clientX: 80 });
  emit('click', { clientX: 80 });
  emit('pointerdown');
  emit('pointercancel');
  emit('click');
  emit('pointerdown');
  emit('lostpointercapture');
  emit('pointerup');
  assert.deepEqual(activations, []);
});
