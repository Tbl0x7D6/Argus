// xterm 6 draws its own scrollbar. Keep touch handling and inertia in the
// WebView so dragging through history never needs a React or SSH round trip.
function installTouch(term, box) {
  const screen = box.querySelector('.xterm-screen');
  const rail = document.createElement('div');
  const thumb = document.createElement('div');
  rail.id = 'rail';
  thumb.id = 'thumb';
  rail.setAttribute('aria-hidden', 'true');
  rail.append(thumb);
  box.append(rail);

  let height = 0;
  let travel = 0;
  let drag;
  let frame;
  let position = 0;
  let velocity = 0;
  let lastTime = 0;
  const clamp = (n, max) => Math.max(0, Math.min(max, n));

  function draw() {
    const { baseY, viewportY } = term.buffer.active;
    if (rail.hidden !== !baseY) rail.hidden = !baseY;
    if (!baseY || !height) return;
    const size = Math.min(height, Math.max(32, (height * term.rows) / (term.rows + baseY)));
    travel = height - size;
    thumb.style.height = size + 'px';
    thumb.style.transform = 'translateY(' + (travel * viewportY) / baseY + 'px)';
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = undefined;
    velocity = 0;
    drag = undefined;
  }

  function paint(time) {
    frame = undefined;
    const { baseY, viewportY } = term.buffer.active;
    if (!drag && velocity) {
      const dt = clamp(time - lastTime, 40);
      lastTime = time;
      position += velocity * dt;
      velocity *= Math.exp(-dt / 240);
      if (Math.abs(velocity) < 0.002 || position <= 0 || position >= baseY) velocity = 0;
      else frame = requestAnimationFrame(paint);
    }
    position = clamp(position, baseY);
    if (Math.round(position) !== viewportY) term.scrollToLine(Math.round(position));
  }

  function update(y) {
    position = clamp(y, term.buffer.active.baseY);
    if (frame === undefined) frame = requestAnimationFrame(paint);
  }

  box.addEventListener('pointerdown', (e) => {
    const handle = e.target === rail;
    if (!handle && e.pointerType === 'mouse') return;
    stop();
    if (!e.isPrimary || e.button !== 0) return;
    const { viewportY, baseY } = term.buffer.active;
    const cell = screen.clientHeight / term.rows;
    if (!cell) return;
    position = viewportY;
    lastTime = e.timeStamp;
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      last: e.clientY,
      cell,
      handle,
      moved: false,
    };
    // Only a tap should focus the keyboard. Suppress compatibility mouse events
    // on the thumb and touch surface, leaving real mouse text selection intact.
    e.preventDefault();
    box.setPointerCapture(e.pointerId);
    if (handle) {
      const rect = thumb.getBoundingClientRect();
      const offset = e.clientY - rect.top;
      drag.anchor =
        rail.getBoundingClientRect().top +
        (offset >= 0 && offset <= rect.height ? offset : rect.height / 2);
      if (travel) update(((e.clientY - drag.anchor) * baseY) / travel);
    }
  });

  box.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const y = e.clientY;
    if (drag.handle) {
      if (travel) update(((y - drag.anchor) * term.buffer.active.baseY) / travel);
      return;
    }
    if (!drag.moved && Math.hypot(e.clientX - drag.x, y - drag.y) < 6) return;
    drag.moved = true;
    const dy = drag.last - y;
    if (term.buffer.active.type === 'alternate' || term.modes.mouseTrackingMode !== 'none') {
      // Let xterm apply the remote application's own mouse/cursor mode.
      // No kinetic scrolling here: never keep sending keys after lift-off.
      const lines = Math.trunc(dy / drag.cell);
      drag.last -= lines * drag.cell;
      for (let i = 0; i < Math.min(8, Math.abs(lines)); i++) {
        screen.dispatchEvent(
          new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            clientX: e.clientX,
            clientY: y,
            deltaY: Math.sign(lines),
            deltaMode: WheelEvent.DOM_DELTA_LINE,
          }),
        );
      }
      return;
    }
    const dt = Math.max(8, e.timeStamp - lastTime);
    const lines = dy / drag.cell;
    velocity = (dt > 80 ? 0 : velocity * 0.6) + (lines / dt) * 0.4;
    drag.last = y;
    lastTime = e.timeStamp;
    update(position + lines);
  });

  box.addEventListener('pointerup', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const tap = !drag.handle && !drag.moved;
    if (
      drag.handle ||
      e.timeStamp - lastTime > 75 ||
      Math.abs(velocity) < 0.012 ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      velocity = 0;
    lastTime = e.timeStamp;
    drag = undefined;
    if (velocity && frame === undefined) frame = requestAnimationFrame(paint);
    if (tap && !term.hasSelection()) term.focus();
  });

  box.addEventListener('pointercancel', stop);
  window.addEventListener('blur', stop);
  term.onResize(() => {
    stop();
    draw();
  });
  term.buffer.onBufferChange(() => {
    stop();
    draw();
  });
  term.onScroll(draw);
  term.onWriteParsed(draw);
  // Avoid forcing layout on each scroll event while xterm is painting rows.
  new ResizeObserver(([entry]) => {
    height = entry.contentRect.height;
    draw();
  }).observe(box);
  draw();
}
