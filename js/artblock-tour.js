(() => {
  const tour = document.querySelector("[data-walkthrough]");
  if (!tour) return;

  const rail = tour.querySelector(".ab-device-rail");
  const pin = tour.querySelector(".ab-device-pin");
  const phone = tour.querySelector("[data-preview-screen]");
  const screens = new Map(Array.from(tour.querySelectorAll("[data-screen]"),
    (element) => [element.dataset.screen, {
      element, image: element.querySelector("img"), opacity: -1,
      ready: element.dataset.screen === "logo",
    }]));
  const chapters = [...tour.querySelectorAll(".ab-chapter")];
  const beats = ["logo", ...chapters.map((element) => element.dataset.chapter)];
  const substops = new Map(chapters.flatMap((chapter) => {
    const keys = [...chapter.querySelectorAll("[data-pick-screen]")].map((button) => button.dataset.pickScreen);
    return keys.length > 1 ? [[chapter.dataset.chapter, keys]] : [];
  }));
  const status = tour.querySelector("[data-screen-status]");
  const narrow = matchMedia("(max-width: 760px)");
  const short = matchMedia("(max-height: 480px)");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  const clamp = (x) => Math.min(1, Math.max(0, x));
  const smooth = (x) => x * x * (3 - 2 * x);
  const shown = new Map();
  const weights = new Map([["logo", 1]]);
  let target = new Map(weights);
  let layout;
  let measure = true;
  let sample = true;
  let manual;
  let selection = 0;
  let reading = -1;
  let displayed = "logo";
  let frame = 0;
  let lastTime;
  let tilt = 0;
  let tiltTarget = 0;
  let shade = -1;
  let station;
  let skipLock = 0;
  let skipDir = 0;
  let skipY = 0;
  let lastY = 0;
  let goingDown = true;
  let wheelAcc = 0;
  let stepLock = 0;
  let touchY;
  let holding = false;
  let easing = false;
  let easeFrame = 0;
  let departUntil = 0;
  let departDir = 0;
  let departGoal = 0;
  let departFrame = 0;
  let swipe = null;
  const EASE_MS = 980;
  const SWIPE_MS = 460;

  function prepare(key, retry = false) {
    const screen = screens.get(key);
    if (screen.ready) return Promise.resolve(true);
    if (screen.loading) return screen.loading;
    if (screen.failed && !retry) return Promise.resolve(false);
    if (screen.failed) screen.image.removeAttribute("src");
    screen.image.src = screen.image.dataset.src;
    screen.loading = screen.image.decode().then(() => true, () => false).then((ready) => {
      screen.ready = ready;
      screen.failed = !ready;
      screen.loading = null;
      schedule();
      return ready;
    });
    return screen.loading;
  }

  function markChoice(group, key) {
    for (const button of group.querySelectorAll("[data-pick-screen]")) {
      button.setAttribute("aria-pressed", String(button.dataset.pickScreen === key));
    }
  }

  function syncPickers(key) {
    for (const chapter of chapters) {
      const group = chapter.querySelector(".ab-screen-picker");
      if (group?.querySelector(`[data-pick-screen="${key}"]`)) markChoice(group, key);
    }
  }

  function keysFor(index) {
    return substops.get(beats[index]);
  }

  function stationY(index) {
    const chapter = chapters[index - 1];
    const top = chapter.getBoundingClientRect().top + window.scrollY;
    const offset = narrow.matches
      ? (parseFloat(getComputedStyle(pin).top) || 0) + pin.offsetHeight + 24
      : 168;
    return Math.max(0, Math.round(top - offset));
  }

  function screenAt(index) {
    const beat = beats[index];
    const keys = substops.get(beat);
    if (!keys) return beat;
    return shown.get(beat) || (goingDown ? keys[0] : keys[keys.length - 1]);
  }

  function jumpTo(y) {
    holding = true;
    window.scrollTo({ top: y, left: 0, behavior: "instant" });
    lastY = window.scrollY;
    holding = false;
  }

  function easeTo(y, done) {
    if (easeFrame) cancelAnimationFrame(easeFrame);
    const from = window.scrollY;
    if (reduced.matches || Math.abs(y - from) < 1) {
      jumpTo(y);
      easing = false;
      done?.();
      return;
    }
    easing = true;
    holding = true;
    const start = performance.now();
    const duration = EASE_MS;
    const tick = (now) => {
      const t = clamp((now - start) / duration);
      const eased = t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
      window.scrollTo({ top: from + (y - from) * eased, left: 0, behavior: "instant" });
      if (t < 1) {
        easeFrame = requestAnimationFrame(tick);
        return;
      }
      easeFrame = 0;
      holding = false;
      easing = false;
      lastY = window.scrollY;
      done?.();
    };
    easeFrame = requestAnimationFrame(tick);
  }

  function stopDepart() {
    departUntil = 0;
    departDir = 0;
    if (departFrame) cancelAnimationFrame(departFrame);
    departFrame = 0;
    if (!easing) holding = false;
  }

  function tickDepart(now) {
    departFrame = 0;
    const y = window.scrollY;
    const diff = departGoal - y;
    if (Math.abs(diff) < 0.6) {
      holding = false;
      lastY = y;
      if (now < departUntil) departFrame = requestAnimationFrame(tickDepart);
      else stopDepart();
      return;
    }
    holding = true;
    const step = diff * (1 - Math.exp(-16 / 340));
    window.scrollTo({ top: y + step, left: 0, behavior: "instant" });
    lastY = window.scrollY;
    departFrame = requestAnimationFrame(tickDepart);
  }

  function pushDepart(delta) {
    if (!departFrame) departGoal = window.scrollY;
    departGoal += delta;
    if (!departFrame) departFrame = requestAnimationFrame(tickDepart);
  }

  function departing() {
    return Boolean(departUntil) && (performance.now() < departUntil || Boolean(departFrame));
  }

  function magnetTarget(dir) {
    if (station || easing || (holding && !departing()) || short.matches || !layout || !dir) return;
    if (skipLock && dir !== skipDir) skipLock = 0;
    let best;
    for (let index = 1; index < beats.length; index++) {
      if (!keysFor(index) || index === skipLock) continue;
      const target = stationY(index);
      const dist = target - window.scrollY;
      if (dir > 0 && dist > 2 && dist <= 220) best = !best || dist < best.dist ? { index, dist } : best;
      if (dir < 0 && dist < -2 && -dist <= 220) best = !best || -dist < best.dist ? { index, dist: -dist } : best;
    }
    return best;
  }

  function clearSwipe() {
    if (!swipe) return;
    for (const key of [swipe.from, swipe.to]) {
      const screen = screens.get(key);
      if (!screen) continue;
      screen.element.style.transform = "";
    }
    swipe = null;
  }

  function beginSwipe(from, to) {
    const keys = keysFor(station.index);
    const dir = keys.indexOf(to) >= keys.indexOf(from) ? 1 : -1;
    if (swipe) {
      screens.get(swipe.from)?.element.style.removeProperty("transform");
      screens.get(swipe.to)?.element.style.removeProperty("transform");
    }
    swipe = { from, to, dir, start: performance.now() };
  }

  function showStation(animate = false) {
    const keys = keysFor(station.index);
    const key = keys[station.slot];
    const previous = shown.get(beats[station.index]);
    shown.set(beats[station.index], key);
    station.seen.add(key);
    syncPickers(key);
    for (const item of keys) prepare(item);
    if (animate && previous && previous !== key && !reduced.matches && screens.get(key).ready) {
      beginSwipe(previous, key);
    } else if (!animate) {
      clearSwipe();
    }
    schedule();
  }

  function capture(index, fromBelow) {
    const keys = keysFor(index);
    if (!keys || short.matches) return;
    if (measure || !layout) measureTour();
    const target = stationY(index);
    const y = Math.round(window.scrollY);
    // Ease only while the station is still ahead of the scroll.
    const approach = fromBelow ? y > target + 1 : y < target - 1;
    station = {
      index,
      slot: fromBelow ? keys.length - 1 : 0,
      y: approach ? target : y,
      seen: new Set(),
    };
    skipLock = 0;
    skipDir = 0;
    stepLock = performance.now() + (approach && !reduced.matches ? EASE_MS : 0);
    stopDepart();
    showStation();
    if (approach) easeTo(target);
    else lastY = y;
  }

  function release(dir) {
    skipLock = station.index;
    skipDir = dir;
    skipY = Math.round(window.scrollY);
    station = undefined;
    wheelAcc = 0;
    goingDown = dir > 0;
    if (!reduced.matches) {
      departDir = dir;
      departUntil = performance.now() + EASE_MS;
      departGoal = window.scrollY;
    }
  }

  function stepStation(dir) {
    if (!station) return false;
    const keys = keysFor(station.index);
    const next = station.slot + dir;
    if (next >= 0 && next < keys.length) {
      station.slot = next;
      showStation(true);
      return true;
    }
    if (station.seen.size < keys.length) return true;
    release(dir);
    return false;
  }

  function activeBeat(y) {
    const { stops, span } = layout;
    const next = stops.findIndex((stop) => y < stop + span * 0.5);
    const from = next < 0 ? beats.length - 1 : next;
    const to = next < 0 ? from : from + 1;
    let mix = next < 0 ? 0 : smooth(clamp(0.5 + (y - stops[next]) / span));
    if (reduced.matches) mix = mix < 0.5 ? 0 : 1;
    return mix > 0.55 ? to : from;
  }

  function maybeCapture() {
    if (station || easing || short.matches || !layout) return;
    if (holding && !departing()) return;
    const y = window.scrollY;
    if (skipLock) {
      const reversed = Boolean(skipDir) && goingDown !== (skipDir > 0);
      if (!reversed && Math.abs(y - skipY) <= 72) return;
      skipLock = 0;
      skipDir = 0;
    }
    if (departing()) {
      for (let index = 1; index < beats.length; index++) {
        if (!keysFor(index) || index === skipLock) continue;
        const dist = y - stationY(index);
        if (departDir > 0 && dist >= -2 && dist <= 72) {
          capture(index, false);
          return;
        }
        if (departDir < 0 && dist <= 2 && dist >= -72) {
          capture(index, true);
          return;
        }
      }
    }
    const index = activeBeat(y);
    if (!keysFor(index)) return;
    const dist = y - stationY(index);
    if (goingDown ? dist < -2 || dist > 72 : dist > 2 || dist < -72) return;
    capture(index, !goingDown);
  }

  function holdStation() {
    if (!station || holding || easing) return;
    const drift = window.scrollY - station.y;
    if (Math.abs(drift) <= 1) return;
    if (Math.abs(drift) > 180) {
      release(drift > 0 ? 1 : -1);
      return;
    }
    jumpTo(station.y);
  }

  function onScroll() {
    const y = window.scrollY;
    if (!holding && Math.abs(y - lastY) > 0.5) goingDown = y > lastY;
    if (station) holdStation();
    else maybeCapture();
    lastY = window.scrollY;
    schedule();
  }

  function onWheel(event) {
    if (short.matches) return;
    if (easing) {
      event.preventDefault();
      return;
    }
    if (!station) {
      const dir = Math.sign(event.deltaY);
      const hit = magnetTarget(dir);
      if (hit) {
        event.preventDefault();
        capture(hit.index, dir < 0);
        return;
      }
      if (departing() && dir && dir !== departDir) stopDepart();
      if (departing() && dir === departDir) {
        event.preventDefault();
        pushDepart(event.deltaY);
      }
      return;
    }
    event.preventDefault();
    const now = performance.now();
    if (now < stepLock) return;
    wheelAcc += event.deltaY;
    if (Math.abs(wheelAcc) < 28) return;
    const dir = Math.sign(wheelAcc);
    wheelAcc = 0;
    stepLock = now + 280;
    stepStation(dir);
  }

  tour.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-pick-screen]");
    if (!button || short.matches) return;
    const key = button.dataset.pickScreen;
    const owner = button.closest("[data-chapter]").dataset.chapter;
    const group = button.closest(".ab-screen-picker");
    const id = ++selection;
    const origin = window.scrollY;
    if (!await prepare(key, true)) {
      if (id === selection) status.textContent = document.documentElement.lang === "fr"
        ? "Impossible de charger cette capture. Réessayez."
        : "Couldn’t load that screenshot. Try again.";
      return;
    }
    if (id !== selection || short.matches) return;

    markChoice(group, key);
    if (Math.abs(window.scrollY - origin) < 36) {
      const index = beats.indexOf(owner);
      const keys = keysFor(index);
      if (keys) {
        if (!station || station.index !== index) capture(index, false);
        station.slot = Math.max(0, keys.indexOf(key));
        showStation(true);
      }
      manual = { key, origin: window.scrollY, index };
      status.textContent = document.documentElement.lang === "fr"
        ? `Capture « ${button.textContent.trim()} » affichée.`
        : `${button.textContent.trim()} screenshot shown.`;
    }
    schedule();
  });

  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href^='#']");
    if (link) {
      station = undefined;
      skipLock = 0;
      skipDir = 0;
      skipY = 0;
      easing = false;
      stopDepart();
      holding = false;
      if (easeFrame) cancelAnimationFrame(easeFrame);
      easeFrame = 0;
      holding = false;
    }
  });

  function measureTour() {
    const y = window.scrollY;
    const height = document.documentElement.clientHeight;
    const stickyTop = parseFloat(getComputedStyle(pin).top) || 0;
    const pinHeight = pin.offsetHeight;
    const railBox = rail.getBoundingClientRect();
    const mobile = narrow.matches;
    const line = mobile
      ? stickyTop + pinHeight + (height - stickyTop - pinHeight) * 0.42
      : (height + stickyTop) * 0.5;
    const boxes = chapters.map((element) => element.getBoundingClientRect());
    const centers = boxes.map((box) => box.top + box.height * 0.5 + y);
    const span = Math.min(mobile ? 105 : 164, height * 0.17);
    layout = {
      mobile, span,
      stops: centers.map((center, i) => i
        ? (centers[i - 1] + center) * 0.5 - line
        : Math.max(mobile ? 68 : 110, boxes[0].top + y - line + span * 0.15)),
      enter: railBox.top + y - stickyTop,
      exit: railBox.bottom + y - stickyTop - pinHeight,
    };
    if (station && Math.abs(station.y - stationY(station.index)) <= 2) {
      station.y = stationY(station.index);
    }
  }

  function markReading(index) {
    if (reading === index) return;
    chapters[reading - 1]?.classList.remove("is-reading");
    chapters[index - 1]?.classList.add("is-reading", "has-read");
    reading = index;
  }

  function sampleTour() {
    const y = Math.max(0, window.scrollY);
    const { stops, span, enter, exit, mobile } = layout;
    const backdrop = mobile ? clamp((y - enter + 24) / 24) * clamp((exit + 56 - y) / 56) : 0;
    if (shade !== backdrop) {
      shade = backdrop;
      pin.style.setProperty("--ab-pin-shade", backdrop.toFixed(3));
    }

    if (manual && Math.abs(y - manual.origin) >= 36) manual = undefined;
    if (station) {
      markReading(station.index);
      target = new Map([[keysFor(station.index)[station.slot], 1]]);
      tiltTarget = 0;
      const key = keysFor(station.index)[station.slot];
      if (!screens.get(key).ready) prepare(key);
      return;
    }
    clearSwipe();
    if (manual) {
      markReading(manual.index);
      target = new Map([[manual.key, 1]]);
      tiltTarget = 0;
      return;
    }

    // Blend only near a handoff; let each complete screenshot hold between beats.
    const next = stops.findIndex((stop) => y < stop + span * 0.5);
    const from = next < 0 ? beats.length - 1 : next;
    const to = next < 0 ? from : from + 1;
    let mix = next < 0 ? 0 : smooth(clamp(0.5 + (y - stops[next]) / span));
    if (reduced.matches) mix = mix < 0.5 ? 0 : 1;
    markReading(mix > (reading === to ? 0.45 : 0.55) ? to : from);
    const base = screenAt(from);
    const incoming = screenAt(to);
    const primary = mix < 0.5 ? base : incoming;
    if (substops.has(beats[from]) || substops.has(beats[to])) syncPickers(primary);
    if (!screens.get(primary).ready) {
      prepare(primary);
      tiltTarget = 0;
      return;
    }
    if (base !== incoming && mix > 0 && mix < 1) {
      const other = primary === base ? incoming : base;
      if (screens.get(other).ready) {
        target = new Map([[base, 1 - mix], [incoming, mix]]);
        tiltTarget = 4 * mix * (1 - mix);
        return;
      }
      prepare(other);
    }
    target = new Map([[primary, 1]]);
    tiltTarget = 0;
  }

  function paint(time) {
    frame = 0;
    if (short.matches) {
      target = new Map([["logo", 1]]);
      tiltTarget = 0;
      station = undefined;
      easing = false;
      clearSwipe();
    } else {
      if (measure) measureTour();
      if (sample) sampleTour();
    }
    measure = sample = false;

    if (swipe) {
      const t = clamp((time - swipe.start) / SWIPE_MS);
      const p = 1 - (1 - t) ** 3;
      for (const [key, screen] of screens) {
        const active = key === swipe.from || key === swipe.to;
        const shift = key === swipe.from ? -swipe.dir * p * 100
          : key === swipe.to ? swipe.dir * (1 - p) * 100 : 0;
        const opacity = active ? 1 : 0;
        screen.opacity = opacity;
        screen.element.style.opacity = opacity;
        screen.element.style.transform = active ? `translateX(${shift.toFixed(2)}%)` : "";
        screen.element.classList.toggle("is-layer", active);
        weights.set(key, key === swipe.to ? p : key === swipe.from ? 1 - p : 0);
      }
      const incoming = screens.get(swipe.to).element;
      if (displayed !== swipe.to && p > 0.45) {
        screens.get(displayed).element.setAttribute("aria-hidden", "true");
        screens.get(displayed).element.classList.remove("is-current");
        incoming.removeAttribute("aria-hidden");
        incoming.classList.add("is-current");
        displayed = swipe.to;
      }
      phone.style.transform = "";
      tilt = 0;
      if (t < 1) {
        frame = requestAnimationFrame(paint);
        return;
      }
      clearSwipe();
      weights.set(displayed, 1);
      lastTime = undefined;
      schedule();
      return;
    }

    // Damp input steps, without replaying intermediate chapters after a fast jump.
    const ease = short.matches || reduced.matches
      ? 1 : 1 - Math.exp(-Math.min(50, time - (lastTime ?? time - 16)) / 34);
    lastTime = time;
    let moving = false;
    let total = 0;
    let strongest = displayed;
    let strongestWeight = 0;
    for (const [key, screen] of screens) {
      const goal = target.get(key) || 0;
      const old = weights.get(key) || 0;
      const weight = Math.abs(goal - old) < 0.004 || ease === 1 ? goal : old + (goal - old) * ease;
      weights.set(key, weight);
      moving ||= weight !== goal;
      total += weight;
      // Normalize composited opacity so even interrupted fades never dim to the black bezel.
      const opacity = weight ? Number((weight / total).toFixed(4)) : 0;
      if (screen.opacity !== opacity) {
        screen.opacity = opacity;
        screen.element.style.opacity = opacity;
        screen.element.classList.toggle("is-layer", opacity > 0);
      }
      if (weight > strongestWeight) {
        strongest = key;
        strongestWeight = weight;
      }
    }
    if (strongest !== displayed && weights.get(strongest) > weights.get(displayed) + 0.06) {
      const previous = screens.get(displayed).element;
      previous.setAttribute("aria-hidden", "true");
      previous.classList.remove("is-current");
      const current = screens.get(strongest).element;
      current.removeAttribute("aria-hidden");
      current.classList.add("is-current");
      displayed = strongest;
    }

    const nextTilt = Math.abs(tiltTarget - tilt) < 0.004 || ease === 1
      ? tiltTarget : tilt + (tiltTarget - tilt) * ease;
    if (nextTilt !== tilt) {
      tilt = nextTilt;
      const mobile = layout?.mobile;
      phone.style.transform = tilt ? `perspective(1100px) translateY(${(-tilt * (mobile ? 2 : 5)).toFixed(2)}px) rotateY(${(tilt * (mobile ? 0.8 : 2.4)).toFixed(2)}deg)` : "";
    }
    if (moving || tilt !== tiltTarget) frame = requestAnimationFrame(paint);
    else lastTime = undefined;
  }

  function schedule() {
    sample = true;
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function resize() {
    tour.classList.toggle("is-guided", !short.matches);
    if (short.matches) {
      ++selection;
      manual = undefined;
      station = undefined;
      easing = false;
      stopDepart();
      holding = false;
      markReading(-1);
      pin.style.removeProperty("--ab-pin-shade");
      shade = -1;
    }
    measure = true;
    schedule();
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("touchstart", (event) => {
    touchY = event.touches[0]?.clientY;
  }, { passive: true });
  window.addEventListener("touchmove", (event) => {
    if (short.matches || touchY == null) return;
    if (station || easing) {
      event.preventDefault();
      return;
    }
    const y = event.touches[0]?.clientY;
    if (y == null) return;
    const dir = Math.sign(touchY - y);
    const hit = magnetTarget(dir);
    if (hit) {
      event.preventDefault();
      capture(hit.index, dir < 0);
      touchY = y;
      return;
    }
    if (departing() && dir && dir !== departDir) stopDepart();
    if (departing() && dir === departDir) {
      event.preventDefault();
      pushDepart(touchY - y);
      touchY = y;
    }
  }, { passive: false });
  window.addEventListener("touchend", (event) => {
    if (!station || short.matches || touchY == null) return;
    const endY = event.changedTouches[0]?.clientY;
    const delta = touchY - endY;
    touchY = undefined;
    if (Math.abs(delta) < 36) return;
    const dir = Math.sign(delta);
    stepStation(dir);
  });
  window.addEventListener("keydown", (event) => {
    if (!station || short.matches || easing) return;
    const down = event.key === "ArrowDown" || event.key === "PageDown" || event.key === " ";
    const up = event.key === "ArrowUp" || event.key === "PageUp";
    if (!down && !up) return;
    event.preventDefault();
    stepStation(down ? 1 : -1);
  });
  window.addEventListener("resize", resize);
  window.addEventListener("pageshow", resize);
  document.fonts.ready.then(resize);
  reduced.addEventListener("change", schedule);
  if ("ResizeObserver" in window) {
    const sizes = new ResizeObserver(resize);
    sizes.observe(pin);
    for (const element of chapters) sizes.observe(element);
  }
  resize();
  if ("IntersectionObserver" in window) {
    const warm = new IntersectionObserver((entries) => {
      if (short.matches) return;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        prepare(entry.target.dataset.chapter);
        for (const button of entry.target.querySelectorAll("[data-pick-screen]")) {
          prepare(button.dataset.pickScreen);
        }
        warm.unobserve(entry.target);
      }
    }, { rootMargin: "0px 0px 80%" });
    for (const element of chapters) warm.observe(element);
  }
  for (const event of ["pointerover", "focusin"]) {
    tour.addEventListener(event, (e) => {
      const button = e.target.closest("[data-pick-screen]");
      if (button && !short.matches) prepare(button.dataset.pickScreen);
    });
  }
})();
