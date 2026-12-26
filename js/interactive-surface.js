(function () {
  var body = document.body;
  var enabled =
    body.classList.contains("studio-home") || body.classList.contains("artblock");
  var drawEnabled = enabled && !body.classList.contains("legal-doc");
  if (!enabled || !drawEnabled) return;

  var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var coarsePointer = window.matchMedia("(pointer: coarse)").matches;
  if (reducedMotion || coarsePointer) return;

  var canvas = document.querySelector(".studio-draw-canvas");
  if (!canvas) return;

  var ctx = canvas.getContext("2d");
  if (!ctx) return;

  var strokeStyle =
    body.getAttribute("data-draw-stroke") ||
    (body.classList.contains("studio-home")
      ? "rgba(255, 255, 255, 0.88)"
      : "rgba(26, 28, 30, 0.48)");

  var drawing = false;
  var lastX = 0;
  var lastY = 0;
  var dpr = 1;
  var palette = document.querySelector(".ab-palette");
  var clear = palette && palette.querySelector("[data-clear]");
  if (palette) {
    palette.hidden = false;
    var inks = palette.querySelectorAll("[data-ink]");
    function selectInk(ink) {
      inks.forEach(function (button) {
        button.setAttribute("aria-pressed", String(button === ink));
      });
      strokeStyle = getComputedStyle(ink).color;
      applyStrokeSettings();
    }
    selectInk(inks[0]);
    palette.addEventListener("click", function (event) {
      var ink = event.target.closest("[data-ink]");
      if (ink) selectInk(ink);
      if (event.target === clear) {
        canvas.width = canvas.height = 1;
        canvas.style.width = canvas.style.height = "";
        clear.disabled = true;
      }
    });
  }

  function documentSize() {
    // Measure the page itself, not its overflow: the old canvas may still
    // be larger than the viewport after a resize.
    var bounds = body.getBoundingClientRect();
    return {
      w: Math.ceil(bounds.width),
      h: Math.ceil(bounds.height),
    };
  }

  function isInteractiveTarget(target) {
    return !!(
      target &&
      target.closest &&
      target.closest("a, button, input, textarea, select, label, [data-phone-mockup]")
    );
  }

  function applyStrokeSettings() {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = palette ? 3 : 2.25;
    ctx.strokeStyle = strokeStyle;
  }

  function resizeCanvas() {
    // Avoid allocating and copying a page-sized bitmap for visitors who
    // are just scrolling the tour. Size it on the first pencil stroke.
    if (clear && clear.disabled && !drawing) return;
    var size = documentSize();
    var w = size.w;
    var h = size.h;
    var previousDpr = dpr;
    // A tall tour needs more than 4096 rows to keep the pencil crisp.
    // Cap its bitmap at 12 megapixels even on large Retina displays.
    var limit = palette ? 8192 : 4096;
    dpr = Math.min(window.devicePixelRatio || 1, 2, limit / Math.max(w, h, 1),
      Math.sqrt(12000000 / Math.max(w * h, 1)));
    var width = Math.max(1, Math.floor(w * dpr));
    var height = Math.max(1, Math.floor(h * dpr));
    if (canvas.width === width && canvas.height === height &&
        canvas.style.width === w + "px" && canvas.style.height === h + "px") return;
    var snapshot = null;

    if ((!clear || !clear.disabled) && canvas.width > 0 && canvas.height > 0) {
      snapshot = document.createElement("canvas");
      snapshot.width = canvas.width;
      snapshot.height = canvas.height;
      snapshot.getContext("2d").drawImage(canvas, 0, 0);
    }

    canvas.width = width;
    canvas.height = height;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    applyStrokeSettings();

    if (snapshot) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      var ratio = dpr / previousDpr;
      ctx.drawImage(snapshot, 0, 0, snapshot.width * ratio, snapshot.height * ratio);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      applyStrokeSettings();
    }
  }

  function plotTo(x, y) {
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, y);
  }

  function strokeTo(x, y) {
    var dx = x - lastX;
    var dy = y - lastY;
    var distSq = dx * dx + dy * dy;
    if (distSq < 0.25) return;

    if (clear) {
      clear.disabled = false;
      plotTo(x, y);
      lastX = x;
      lastY = y;
      return;
    }

    var dist = Math.sqrt(distSq);
    var step = 1.75;
    var steps = Math.max(1, Math.ceil(dist / step));

    for (var i = 1; i <= steps; i++) {
      var t = i / steps;
      plotTo(lastX + dx * t, lastY + dy * t);
    }

    lastX = x;
    lastY = y;
  }

  function endDraw() {
    if (!drawing) return;
    drawing = false;
    body.classList.remove("studio-drawing");
    ctx.beginPath();
  }

  document.addEventListener("mousedown", function (e) {
    if (isInteractiveTarget(e.target)) return;
    if (e.button != null && e.button !== 0) return;

    drawing = true;
    if (clear && clear.disabled) resizeCanvas();
    lastX = e.pageX;
    lastY = e.pageY;
    body.classList.add("studio-drawing");
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    if (e.cancelable) e.preventDefault();
  });

  document.addEventListener(
    "mousemove",
    function (e) {
      if (!drawing) return;
      strokeTo(e.pageX, e.pageY);
    },
    { passive: true }
  );

  document.addEventListener("mouseup", endDraw);
  document.addEventListener("mouseleave", endDraw);
  window.addEventListener("blur", endDraw);

  resizeCanvas();
  window.addEventListener("resize", resizeCanvas);
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(resizeCanvas).observe(document.body);
  }
})();
