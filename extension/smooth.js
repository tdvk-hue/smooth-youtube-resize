// Smooth YouTube Resize
//
// While a window is being resized, everything on the page runs on its single main thread,
// and YouTube fills it: about 20 style passes per size, a full layout rebuild (80-100 ms)
// each time the width crosses one of its limits, and loading of whatever slides into view.
// The browser's own CSS layout already resizes the page live, so YouTube's reactions are
// held back while the size keeps changing, and run with the final size once it has been
// still, a few ms per frame. smooth.css makes the parts nobody can see cost nothing.
(() => {
  const SETTLE_MS = 200;  // still for this long after a drag: catch up
  const JUMP_MS = 50;     // the same after one single change (snap, maximize)
  const SLICE_MS = 5;     // catching up, at most about this much per frame
  const DRAG_CLASS = "smooth-resizing", VIDEO_CLASS = "smooth-video-only", BAR = "--smooth-bar-left";

  const raf = window.requestAnimationFrame.bind(window);
  const nativeAdd = EventTarget.prototype.addEventListener;
  const nativeRemove = EventTarget.prototype.removeEventListener;
  const root = () => document.documentElement;

  let resizing = false, ticking = false, stillFrames = 0, changes = 0;
  let w = innerWidth, h = innerHeight, last = 0;
  const heldEvents = new Map();   // resize registration -> event
  const heldEntries = new Map();  // observer -> Map(target -> newest entry)
  const heldQueries = new Set();  // "the window is now wider than X" registrations

  // The player alone fills the screen or window: the page behind it cannot be seen, and
  // YouTube rebuilding it would throw the video out of full screen. That waits until the
  // full screen ends.
  const pageHidden = () => !!document.fullscreenElement?.matches(".html5-video-player, video");
  const guard = (f) => { try { f(); } catch (e) { reportError(e); } };

  // ---- When ----------------------------------------------------------------------------

  function start() {
    resizing = true;
    changes = 0;
    if (root().classList.contains(DRAG_CLASS)) return;  // still catching up from the last one
    // Keep the control bar's own margin, whatever YouTube uses in this view.
    const bar = document.querySelector("#movie_player .ytp-chrome-bottom");
    if (bar) root().style.setProperty(BAR, bar.offsetLeft + "px");
    root().classList.add(DRAG_CLASS);
  }

  // The CSS lets go only after YouTube has caught up, or the video would flash its old size.
  function release() {
    root()?.classList.remove(DRAG_CLASS);
    root()?.style.removeProperty(BAR);
  }

  // Stillness is counted in drawn frames as well as time: a plain timer comes due during a
  // slow frame and would start the catch-up in the middle of a drag.
  function tick() {
    ticking = false;
    if (!resizing) return;
    const jump = changes === 1;
    if (++stillFrames < (jump ? 2 : 4) || performance.now() - last < (jump ? JUMP_MS : SETTLE_MS)) {
      ticking = true;
      raf(tick);
      return;
    }
    resizing = false;
    drain();
  }

  // Always taken from the live maps, so whatever was removed or disconnected in the
  // meantime is skipped.
  function runOne() {
    for (const [reg, e] of heldEvents) {
      heldEvents.delete(reg);
      if (!stopped.has(e)) guard(() => reg.deliver(e));
      return true;
    }
    for (const [obs, entries] of heldEntries) {
      heldEntries.delete(obs);
      guard(() => callbacks.get(obs).call(obs, [...entries.values()], obs));
      return true;
    }
    if (!pageHidden()) for (const reg of heldQueries) {
      heldQueries.delete(reg);
      guard(() => reg.catchUp());
      return true;
    }
    return false;
  }

  function drain() {
    const t0 = performance.now();
    while (!resizing) {
      if (!runOne()) return release();
      if (performance.now() - t0 >= SLICE_MS) return raf(drain);
    }
  }

  function flushNow() {
    resizing = false;
    let n = heldEvents.size + heldEntries.size + heldQueries.size;
    while (n-- > 0 && runOne());
    release();
  }

  // Already the first change is held back: letting it through would start every drag with
  // a stall. Shorts size their video by script alone, so there YouTube is left as it is.
  function noticeSize() {
    if (innerWidth === w && innerHeight === h) return;
    w = innerWidth; h = innerHeight;
    last = performance.now();
    stillFrames = 0;
    if (!resizing && root() && !document.hidden && !location.pathname.startsWith("/shorts")) start();
    changes++;
    if (resizing && !ticking) { ticking = true; raf(tick); }
  }
  // The first resize listener on the page, so it runs before YouTube's own.
  nativeAdd.call(window, "resize", noticeSize, true);

  // No frames are drawn while hidden: never leave work waiting there.
  nativeAdd.call(document, "visibilitychange", () => { if (document.hidden) flushNow(); }, true);
  nativeAdd.call(document, "fullscreenchange", () => {
    root()?.classList.toggle(VIDEO_CLASS, pageHidden());
    flushNow();
  }, true);

  // ---- What: resize events and size-related media queries --------------------------------

  const stopped = new WeakSet();  // held events someone called stopImmediatePropagation() on
  const registry = new WeakMap(); // target -> Map(function -> { true/false (capture): registration })
  const captureOf = (opt) => (typeof opt === "object" && opt ? !!opt.capture : !!opt);
  const isQuery = (t) => t instanceof MediaQueryList;
  const handled = (t, type) => (type === "resize" && t === window) ||
    (type === "change" && isQuery(t) && /width|height|aspect|orientation/.test(t.media));

  function unlink(reg) {
    const pair = registry.get(reg.target)?.get(reg.fn);
    if (pair?.[reg.capture] === reg) delete pair[reg.capture];
  }
  function cancel(reg) {
    unlink(reg);
    heldEvents.delete(reg);
    heldQueries.delete(reg);
  }

  function makeRegistration(target, fn, opt) {
    const query = isQuery(target);
    const reg = {
      target, fn, capture: captureOf(opt),
      told: query && target.matches,  // the last answer the page was given
      deliver(e) {
        if (query) reg.told = e.matches;
        if (typeof fn === "function") fn.call(target, e); else fn.handleEvent(e);
      },
      catchUp() {
        if (target.matches === reg.told) return;
        reg.deliver(new MediaQueryListEvent("change", { matches: target.matches, media: target.media }));
      },
      native(e) {
        if (opt?.once) unlink(reg);
        if (e.target !== target) return reg.deliver(e);  // e.g. a video's own resize event
        if (query) {
          if (resizing || pageHidden()) { heldQueries.add(reg); return; }
          heldQueries.delete(reg);
        } else if (resizing) {
          // The browser clears these once its own dispatch is over.
          Object.defineProperties(e, {
            currentTarget: { value: window, configurable: true },
            eventPhase: { value: Event.AT_TARGET, configurable: true },
            stopImmediatePropagation: { value() { stopped.add(e); }, configurable: true },
          });
          heldEvents.set(reg, e);
          return;
        } else heldEvents.delete(reg);
        reg.deliver(e);
      },
    };
    return reg;
  }

  // Like the browser: one registration per (function, capture), later duplicates ignored.
  function add(target, type, fn, opt, addNative) {
    let byFn = registry.get(target);
    if (!byFn) registry.set(target, byFn = new Map());
    let pair = byFn.get(fn);
    if (!pair) byFn.set(fn, pair = {});
    const signal = typeof opt === "object" && opt ? opt.signal : null;
    if (pair[captureOf(opt)] || signal?.aborted) return;
    const reg = makeRegistration(target, fn, opt);
    addNative(reg.native);  // throws on bad options, before anything is recorded
    pair[reg.capture] = reg;
    if (signal) nativeAdd.call(signal, "abort", () => cancel(reg), { once: true });
  }

  EventTarget.prototype.addEventListener = function addEventListener(type, fn, opt) {
    const target = this ?? window;
    if (!fn || !handled(target, type)) return nativeAdd.call(target, type, fn, opt);
    add(target, type, fn, opt, (native) => nativeAdd.call(target, type, native, opt));
  };
  EventTarget.prototype.removeEventListener = function removeEventListener(type, fn, opt) {
    const target = this ?? window;
    const reg = fn && handled(target, type) && registry.get(target)?.get(fn)?.[captureOf(opt)];
    if (!reg) return nativeRemove.call(target, type, fn, opt);
    cancel(reg);
    nativeRemove.call(target, type, reg.native, opt);
  };
  MediaQueryList.prototype.addListener = function addListener(fn) { this.addEventListener("change", fn); };
  MediaQueryList.prototype.removeListener = function removeListener(fn) { this.removeEventListener("change", fn); };

  // ---- What: "this element changed size" and "this element came into view" --------------

  const callbacks = new WeakMap();  // observer -> the page's callback
  function holding(Native) {
    const Held = class extends Native {
      constructor(cb, options) {
        if (typeof cb !== "function") { super(cb, options); return; }  // the browser's own error
        super((entries, obs) => {
          noticeSize();  // observers can report before the resize event arrives
          const held = heldEntries.get(obs);
          if (!resizing && !held) return cb.call(obs, entries, obs);
          const all = held || new Map();
          for (const e of entries) { all.delete(e.target); all.set(e.target, e); }
          if (resizing) { heldEntries.set(obs, all); return; }
          heldEntries.delete(obs);
          cb.call(obs, [...all.values()], obs);
        }, options);
        callbacks.set(this, cb);
      }
      unobserve(target) {
        const held = heldEntries.get(this);
        if (held?.delete(target) && !held.size) heldEntries.delete(this);
        super.unobserve(target);
      }
      disconnect() { heldEntries.delete(this); super.disconnect(); }
    };
    if (Native.prototype.takeRecords) {
      Held.prototype.takeRecords = function takeRecords() {
        const held = heldEntries.get(this);
        heldEntries.delete(this);
        return [...(held?.values() ?? []), ...Native.prototype.takeRecords.call(this)];
      };
    }
    Object.defineProperty(Held, "name", { value: Native.name, configurable: true });
    Object.defineProperty(Held, "length", { value: 1, configurable: true });
    return Held;
  }
  window.ResizeObserver = holding(window.ResizeObserver);
  window.IntersectionObserver = holding(window.IntersectionObserver);
})();
