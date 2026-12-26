(() => {
  const tour = document.querySelector("[data-walkthrough]");
  if (!tour) return;

  const bar = document.querySelector(".ab-topbar");
  const pin = tour.querySelector(".ab-device-pin");
  const rail = tour.querySelector(".ab-device-rail");
  const stack = tour.querySelector(".ab-screen-stack");
  const status = tour.querySelector("[data-screen-status]");
  const short = matchMedia("(max-height: 480px), (max-width: 760px) and (max-height: 559px)");
  const narrow = matchMedia("(max-width: 760px)");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (value) => Math.min(1, Math.max(0, value));

  // Screens stay in document order. Each chapter gets its own gallery so a
  // change inside the chapter can swipe, while a change of chapter can fade.
  const screens = new Map();
  for (const element of stack.querySelectorAll("[data-screen]")) {
    const key = element.dataset.screen;
    screens.set(key, { element, image: element.querySelector("img"), ready: key === "logo" });
  }

  function makeGallery(pages) {
    const gallery = document.createElement("div");
    gallery.className = "ab-screen-gallery";
    stack.append(gallery);
    if (pages.length === 1) {
      gallery.append(pages[0].element);
      return { gallery };
    }

    // Keep the bottom of each capture stationary under the home indicator.
    const strip = document.createElement("div");
    strip.className = "ab-slide-strip";
    const bars = document.createElement("div");
    bars.className = "ab-screen-bars";
    bars.setAttribute("aria-hidden", "true");
    for (const page of pages) {
      strip.append(page.element);
      page.bars = document.createElement("div");
      page.bars.dataset.capture = page.element.dataset.screen;
      bars.append(page.bars);
    }
    gallery.append(strip, bars);
    return { gallery, strip, bars };
  }

  const logo = screens.get("logo");
  const { gallery: logoGallery } = makeGallery([logo]);
  logoGallery.classList.add("is-shown");

  // Each multi-screen chapter has its own stretch of native scroll. The sticky
  // chapter and device stay in place; only the gallery inside the bezel moves.
  const chapters = [...tour.querySelectorAll(".ab-chapter")].map((element) => {
    const picker = element.querySelector(".ab-screen-picker");
    const buttons = [...element.querySelectorAll("[data-pick-screen]")];
    const keys = buttons.length > 1 ? buttons.map((button) => button.dataset.pickScreen)
      : [element.dataset.chapter];
    const pages = keys.map((key) => screens.get(key));
    const chapter = { element, picker, buttons, pages, slot: 0, ...makeGallery(pages) };
    if (keys.length === 1) return chapter;

    const runway = document.createElement("div");
    runway.className = "ab-station";
    runway.style.setProperty("--ab-steps", keys.length - 1);
    element.before(runway);
    runway.append(element);

    return { ...chapter, runway };
  });

  let displayed = logo;
  let displayedGallery = logoGallery;
  let active;
  let frame;
  let needsLayout = true;
  let enter;
  let exit;
  let selection = 0;

  function prepare(page, retry = false) {
    if (page.ready) return Promise.resolve(true);
    if (page.loading) return page.loading;
    if (page.failed && !retry) return Promise.resolve(false);
    if (page.failed) page.image.removeAttribute("src");
    page.image.src = page.image.dataset.src;
    page.loading = page.image.decode().then(() => true, () => false).then((ready) => {
      page.ready = ready;
      page.failed = !ready;
      page.loading = null;
      if (ready) {
        if (page.bars) page.bars.style.backgroundImage = `url("${page.image.src}")`;
        schedule();
      }
      return ready;
    });
    return page.loading;
  }

  function warm(chapter) {
    for (const page of chapter.pages) prepare(page);
  }

  function measure() {
    const y = window.scrollY;
    const stickyTop = parseFloat(getComputedStyle(pin).top) || 0;
    const pinHeight = pin.offsetHeight;
    const railBox = rail.getBoundingClientRect();
    enter = railBox.top + y - stickyTop;
    const availableTop = stickyTop + (narrow.matches ? pinHeight : 0);
    const center = (availableTop + document.documentElement.clientHeight) / 2;

    let previousEnd;
    for (const chapter of chapters) {
      const { element, runway, buttons } = chapter;
      const box = (runway || element).getBoundingClientRect();
      const height = element.getBoundingClientRect().height;
      const top = narrow.matches ? availableTop : Math.round(center - height / 2);
      chapter.start = box.top + y - top;
      const travel = box.height - height;
      // Measure handoffs between the *edges* of adjacent stops, excluding
      // the extra scrolling distance spent inside each gallery.
      const centered = box.top + y + height / 2 - center;
      chapter.threshold = previousEnd == null
        ? Math.max(68, box.top + y - center + 20)
        : (previousEnd + centered) / 2;
      previousEnd = centered + travel;
      if (runway) {
        chapter.top = top;
        chapter.height = height;
        chapter.step = travel / (chapter.pages.length - 1);
        chapter.pills = buttons.map((button) => ({ x: button.offsetLeft, width: button.offsetWidth }));
      }
    }
    // On phones the final chapter and the device must leave together,
    // otherwise the paragraph disappears underneath the phone on the way out.
    const last = chapters[chapters.length - 1];
    exit = narrow.matches ? last.start : railBox.bottom + y - availableTop;
    const tail = narrow.matches ? tour.getBoundingClientRect().bottom + y - last.start - availableTop : 0;
    rail.style.marginBottom = `${tail}px`;
    for (const chapter of chapters) {
      if (!chapter.runway) continue;
      chapter.runway.style.setProperty("--ab-stop", `${chapter.top}px`);
      chapter.runway.style.setProperty("--ab-height", `${chapter.height}px`);
      positionPill(chapter);
    }
    needsLayout = false;
  }

  function positionPill(chapter) {
    const { x, width } = chapter.pills[chapter.slot];
    chapter.picker.style.setProperty("--ab-pill-x", `${x}px`);
    chapter.picker.style.setProperty("--ab-pill-width", `${width}px`);
  }

  function updateStation(chapter, y) {
    const { start, step, pages, buttons } = chapter;
    const progress = step ? (y - start) / step : 0;
    // Small trackpad reversals near a boundary shouldn't toggle two pages.
    if (Math.abs(progress - chapter.slot) < 0.54) return;
    const slot = Math.max(0, Math.min(pages.length - 1, Math.round(progress)));
    if (slot === chapter.slot || !pages[slot].ready) return;
    chapter.slot = slot;
    buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === slot)));
    positionPill(chapter);
  }

  // Retarget every visible layer from the same instant, even on a third
  // station mid-fade. Their weights still add to one, with no cleanup timer.
  function crossfade(container, next, duration) {
    const layers = [...container.children];
    const animate = duration && !short.matches && !reduced.matches;
    const weights = animate && layers.map((layer) => Number(getComputedStyle(layer).opacity));
    // Clear an interrupted blend promptly on a fling across several stops.
    if (animate && weights.some((weight) => weight > 0 && weight < 1)) {
      duration = Math.min(duration, 180);
    }
    layers.forEach((layer, i) => {
      for (const animation of layer.getAnimations()) animation.cancel();
      const selected = layer === next;
      layer.classList.toggle("is-shown", selected);
      if (!animate || weights[i] === Number(selected)) return;
      layer.animate({ opacity: [weights[i], Number(selected)] }, {
        duration, easing: "cubic-bezier(0.33, 0, 0.2, 1)",
      });
    });
  }

  function display(chapter) {
    const page = chapter ? chapter.pages[chapter.slot] : logo;
    const gallery = chapter ? chapter.gallery : logoGallery;
    if (chapter !== active) {
      active?.element.classList.remove("is-reading");
      chapter?.element.classList.add("is-reading");
      active = chapter;
      if (chapter) warm(chapter);
    }
    if (!page.ready || page === displayed) return;

    const sameStation = displayedGallery === gallery;
    // Swipe only between screens of the same chapter. A chapter change fades,
    // including a fast jump that skips the screens in between.
    if (chapter?.strip) {
      const { strip, slot, pages, bars } = chapter;
      const from = pages.indexOf(displayed);
      const slide = sameStation && pages.slice(Math.min(from, slot), Math.max(from, slot) + 1)
        .every((item) => item.ready);
      strip.classList.toggle("is-sliding", slide);
      strip.style.transform = `translate3d(${-100 * slot}%, 0, 0)`;
      crossfade(bars, page.bars, slide ? 240 : 0);
    }
    if (!sameStation) {
      crossfade(stack, gallery, 460);
      displayedGallery = gallery;
    }
    displayed.element.setAttribute("aria-hidden", "true");
    displayed.element.classList.remove("is-current");
    page.element.removeAttribute("aria-hidden");
    page.element.classList.add("is-current");
    displayed = page;
  }

  function render() {
    frame = 0;
    if (short.matches) {
      display(null);
      return;
    }
    if (needsLayout) measure();
    const y = Math.max(0, window.scrollY);
    const shade = narrow.matches ? clamp((y - enter + 24) / 24) : 0;
    pin.style.setProperty("--ab-pin-shade", shade);
    const first = chapters[0].threshold;
    const last = chapters[chapters.length - 1].start;
    bar.style.setProperty("--ab-progress", clamp((y - first) / (last - first)));
    bar.classList.toggle("in-tour", y > first && y <= exit);

    let current = null;
    for (const chapter of chapters) {
      // Let a small reversal settle before changing the station again.
      const margin = active === undefined ? 0 : active === chapter ? -10 : 10;
      if (y >= chapter.threshold + margin) current = chapter;
      if (!chapter.runway) continue;
      updateStation(chapter, y);
    }
    display(current);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(render);
  }

  function resize() {
    tour.classList.toggle("is-guided", !short.matches);
    tour.style.setProperty("--ab-nav", `${bar.offsetHeight}px`);
    if (short.matches) {
      ++selection;
      rail.style.marginBottom = "";
      pin.style.removeProperty("--ab-pin-shade");
      bar.classList.remove("in-tour");
    }
    needsLayout = true;
    schedule();
  }

  tour.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-pick-screen]");
    if (!button || short.matches) return;
    const chapter = chapters.find((item) => item.buttons.includes(button));
    const slot = chapter.buttons.indexOf(button);
    const id = ++selection;
    const origin = window.scrollY;
    const ready = await prepare(chapter.pages[slot], true);
    if (id !== selection || short.matches || Math.abs(window.scrollY - origin) > 36) return;
    if (!ready) {
      status.textContent = document.documentElement.lang === "fr"
        ? "Impossible de charger cette capture. Réessayez."
        : "Couldn’t load that screenshot. Try again.";
      return;
    }
    if (needsLayout) measure();
    // Only explicit picker navigation moves the document. Aim inside the
    // flat part of the stop so the selected page survives the next scroll.
    const position = Math.max(0.25, Math.min(chapter.pages.length - 1.25, slot));
    window.scrollTo({
      top: chapter.start + position * chapter.step,
      behavior: reduced.matches ? "instant" : "smooth",
    });
    status.textContent = document.documentElement.lang === "fr"
      ? `Capture « ${button.textContent.trim()} » affichée.`
      : `${button.textContent.trim()} screenshot shown.`;
  });

  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", resize);
  window.addEventListener("pageshow", resize);
  document.fonts.ready.then(resize);
  if ("ResizeObserver" in window) {
    const sizes = new ResizeObserver(resize);
    sizes.observe(pin);
    sizes.observe(bar);
    for (const chapter of chapters) sizes.observe(chapter.runway || chapter.element);
  }
  resize();
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      if (short.matches) return;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        warm(chapters.find((item) => item.element === entry.target));
        observer.unobserve(entry.target);
      }
    }, { rootMargin: "100% 0px" });
    for (const chapter of chapters) observer.observe(chapter.element);
  }
  for (const event of ["pointerover", "focusin"]) {
    tour.addEventListener(event, (e) => {
      const button = e.target.closest("[data-pick-screen]");
      if (button && !short.matches) prepare(screens.get(button.dataset.pickScreen));
    });
  }
})();
