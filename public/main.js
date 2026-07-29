/* ParentLedger marketing site — nav, year, language switcher, reveal animations. */
(function () {
  "use strict";

  var STORAGE_KEY = "pl_site_lang";
  var nav = document.querySelector(".nav");
  var toggle = document.querySelector("[data-nav-toggle]");
  var mobileMenu = document.querySelector("[data-nav-mobile]");
  var yearNodes = document.querySelectorAll("[data-year]");
  var langSelects = document.querySelectorAll("[data-lang-select]");

  yearNodes.forEach(function (year) {
    year.textContent = String(new Date().getFullYear());
  });

  if (nav) {
    var setScrolled = function () {
      nav.classList.toggle("is-scrolled", window.scrollY > 6);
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

  function i18nRoot() {
    return window.PL_SITE_I18N || window.PL_LANDING_I18N || null;
  }

  function normalizeLang(raw) {
    if (!raw) return "en";
    var v = String(raw).replace(/_/g, "-");
    var lower = v.toLowerCase();
    if (lower === "es" || lower === "es-mx" || lower === "es-ar" || lower === "es-419") {
      return "es-419";
    }
    if (lower === "es-es") return "es-ES";
    if (lower === "pt" || lower === "pt-br") return "pt-BR";
    if (lower.indexOf("de") === 0) return "de";
    if (lower.indexOf("fr") === 0) return "fr";
    if (lower.indexOf("it") === 0) return "it";
    if (lower === "en" || lower.indexOf("en-") === 0) return "en";
    var root = i18nRoot();
    if (root && root[v]) return v;
    return "en";
  }

  function detectLang() {
    try {
      var params = new URLSearchParams(window.location.search);
      if (params.get("lang")) return normalizeLang(params.get("lang"));
      var stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem("pl_landing_lang");
      if (stored) return normalizeLang(stored);
      var navLang = (navigator.languages && navigator.languages[0]) || navigator.language;
      return normalizeLang(navLang);
    } catch (e) {
      return "en";
    }
  }

  function t(pack, en, key) {
    if (pack && pack[key] != null && pack[key] !== "") return pack[key];
    if (en && en[key] != null) return en[key];
    return null;
  }

  function applyLang(lang) {
    var root = i18nRoot();
    if (!root) return;
    var en = root.en || {};
    var pack = root[lang] || en;
    document.documentElement.lang =
      lang === "pt-BR" ? "pt-BR" :
      lang === "es-ES" ? "es-ES" :
      lang === "es-419" ? "es" : lang;

    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      var val = t(pack, en, key);
      if (val == null) return;
      if (el.tagName === "TITLE") {
        document.title = val;
        el.textContent = val;
      } else {
        el.textContent = val;
      }
    });

    document.querySelectorAll("[data-i18n-html]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-html");
      var val = t(pack, en, key);
      if (val != null) el.innerHTML = val;
    });

    document.querySelectorAll("[data-i18n-content]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-content");
      var val = t(pack, en, key);
      if (val != null) el.setAttribute("content", val);
    });

    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-aria");
      var val = t(pack, en, key);
      if (val != null) el.setAttribute("aria-label", val);
    });

    var titleVal = t(pack, en, "title");
    if (titleVal) document.title = titleVal;

    langSelects.forEach(function (sel) {
      sel.value = lang;
    });

    try {
      localStorage.setItem(STORAGE_KEY, lang);
      localStorage.setItem("pl_landing_lang", lang);
    } catch (e) {}

    document.documentElement.setAttribute("data-lang", lang);
  }

  function setLang(next) {
    var lang = normalizeLang(next);
    applyLang(lang);
    try {
      var url = new URL(window.location.href);
      url.searchParams.set("lang", lang);
      window.history.replaceState({}, "", url.toString());
    } catch (e) {}
  }

  var current = detectLang();
  applyLang(current);

  langSelects.forEach(function (sel) {
    sel.value = current;
    sel.addEventListener("change", function () {
      setLang(sel.value);
    });
  });

  // Scroll reveal
  var reduceMotion = window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var reveals = document.querySelectorAll(".reveal");
  if (reduceMotion || !("IntersectionObserver" in window)) {
    reveals.forEach(function (el) {
      el.classList.add("is-visible");
    });
  } else {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            io.unobserve(entry.target);
          }
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 }
    );
    reveals.forEach(function (el) {
      io.observe(el);
    });
  }
})();
