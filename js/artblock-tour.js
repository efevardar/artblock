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

  function beatRange(index) {
    const { stops, span, exit } = layout;
    const enter = index ? stops[index - 1] : 0;
    const leave = index < stops.length ? stops[index] : exit;
    const start = enter + span * 0.5;
    return { start, end: Math.max(start + 1, leave - span * 0.5) };
  }

  function screenAt(index, y) {
    const beat = beats[index];
    const keys = substops.get(beat);
    if (!keys || !layout) return beat;
    const { start, end } = beatRange(index);
    const progress = clamp((y - start) / (end - start));
    return keys[Math.min(keys.length - 1, Math.floor(progress * keys.length))];
  }

  function scrollToSubstop(owner, key) {
    const keys = substops.get(owner);
    const index = beats.indexOf(owner);
    if (!keys || index < 1) return;
    if (measure || !layout) measureTour();
    const slot = keys.indexOf(key);
    if (slot < 0) return;
    const { start, end } = beatRange(index);
    window.scrollTo(0, start + (slot + 0.5) / keys.length * (end - start));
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
      scrollToSubstop(owner, key);
      manual = { key, origin: window.scrollY, index: beats.indexOf(owner) };
      status.textContent = document.documentElement.lang === "fr"
        ? `Capture « ${button.textContent.trim()} » affichée.`
        : `${button.textContent.trim()} screenshot shown.`;
    }
    schedule();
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
    const base = screenAt(from, y);
    const incoming = screenAt(to, y);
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
    } else {
      if (measure) measureTour();
      if (sample) sampleTour();
    }
    measure = sample = false;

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
      markReading(-1);
      pin.style.removeProperty("--ab-pin-shade");
      shade = -1;
    }
    measure = true;
    schedule();
  }

  window.addEventListener("scroll", schedule, { passive: true });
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
