// Some browsers only synthesize a click for the first finger on the screen.
// Keep normal button activation, and handle a second finger's tap on release.
export function bindActionButton(button, activate) {
  const secondary = new Set();
  let handledRelease = null;
  button.addEventListener('pointerdown', event => {
    handledRelease = null;
    if (event.pointerType !== 'touch' || event.isPrimary || event.button !== 0 || button.disabled) return;
    secondary.add(event.pointerId);
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener('pointerup', event => {
    handledRelease = null;
    if (!secondary.delete(event.pointerId)) return;
    handledRelease = event;
    const hit = button.ownerDocument.elementFromPoint(event.clientX, event.clientY);
    if (!button.disabled && button.contains(hit)) activate(event);
  });
  button.addEventListener('pointercancel', event => {
    if (secondary.delete(event.pointerId)) handledRelease = event;
  });
  button.addEventListener('lostpointercapture', event => {
    if (event.target === button) secondary.delete(event.pointerId);
  });
  button.addEventListener('click', event => {
    if (handledRelease) {
      // Older browsers expose a MouseEvent here, without pointer identity.
      const duplicate = event.pointerType
        ? event.pointerType === 'touch' && event.pointerId === handledRelease.pointerId
        : event.detail > 0 && Math.abs(event.timeStamp - handledRelease.timeStamp) < 650 &&
          Math.abs(event.clientX - handledRelease.clientX) <= 1 &&
          Math.abs(event.clientY - handledRelease.clientY) <= 1;
      if (duplicate) {
        handledRelease = null;
        return;
      }
    }
    if (!button.disabled) activate(event);
  });
}

export function bindTouchControls(root, { tap, onGasRelease }) {
  const steering = root.querySelector('#touch-steering');
  const pedal = root.querySelector('#touch-pedal');
  const buttons = new Map(Array.from(root.querySelectorAll('[data-hold]'),
    button => [button.dataset.hold, button]));
  buttons.set('pedal', pedal);

  // A steering thumb stays captured even in the gap between the two arrows.
  const pointers = new Map();
  function held(action) {
    for (const pointer of pointers.values()) {
      if (pointer.action === action) return true;
    }
    return false;
  }

  function setAction(pointer, action) {
    const previous = pointer.action;
    if (action === previous) return;
    pointer.action = action;
    if (previous && !held(previous)) {
      delete buttons.get(previous).dataset.pressed;
      if (previous === 'gas') onGasRelease();
    }
    if (action) buttons.get(action).dataset.pressed = 'true';
  }

  function finish(id) {
    const pointer = pointers.get(id);
    if (!pointer) return;
    pointers.delete(id);
    setAction(pointer, null);
    if (root.hasPointerCapture(id)) root.releasePointerCapture(id);
  }

  for (const [action, button] of buttons) {
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointers.has(event.pointerId) || root.hidden || button.disabled || button.hidden) return;
      event.preventDefault();
      root.setPointerCapture(event.pointerId);
      const pointer = { action: null, canSteer: steering.contains(button) };
      pointers.set(event.pointerId, pointer);
      setAction(pointer, action);
      if (action === 'pedal') tap();
    });
  }

  root.addEventListener('pointermove', event => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer?.canSteer) return;
    const hit = root.ownerDocument.elementFromPoint(event.clientX, event.clientY)?.closest('[data-hold]');
    setAction(pointer, hit && steering.contains(hit) ? hit.dataset.hold : null);
  });
  const end = event => finish(event.pointerId);
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
  root.addEventListener('lostpointercapture', event => {
    if (event.target === root) end(event);
  });
  pedal.addEventListener('click', event => {
    // Pointer activations already fired on contact. Keyboard and AT also send clicks.
    if (event.detail === 0 && !root.hidden && !pedal.hidden && !pedal.disabled) tap();
  });

  return {
    held,
    release(action) {
      for (const [id, pointer] of pointers) {
        if (pointer.action === action) finish(id);
      }
    },
    clear() {
      for (const id of pointers.keys()) finish(id);
    },
  };
}
