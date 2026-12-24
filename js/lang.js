(function () {
  document.querySelectorAll(".lang-switch a[hreflang]").forEach(function (link) {
    link.addEventListener("click", function () {
      try {
        localStorage.setItem("vardar-lang", link.getAttribute("hreflang"));
      } catch (e) {}
    });
  });
})();
