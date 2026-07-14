/* ParentLedger marketing site — sticky-nav state, mobile menu, year stamp.
   No third-party dependencies. Loaded from every static page. */
(function () {
  "use strict";

  var nav = document.querySelector(".nav");
  var toggle = document.querySelector("[data-nav-toggle]");
  var mobileMenu = document.querySelector("[data-nav-mobile]");
  var year = document.querySelector("[data-year]");

  if (year) {
    year.textContent = String(new Date().getFullYear());
  }

  if (nav) {
    var setScrolled = function () {
      if (window.scrollY > 6) {
        nav.classList.add("is-scrolled");
      } else {
        nav.classList.remove("is-scrolled");
      }
    };
    setScrolled();
    window.addEventListener("scroll", setScrolled, { passive: true });
  }

  if (toggle && mobileMenu) {
    toggle.addEventListener("click", function () {
      var open = mobileMenu.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    mobileMenu.querySelectorAll("a").forEach(function (a) {
      a.addEventListener("click", function () {
        mobileMenu.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      });
    });
  }
})();
