/*
 * Every word the interface shows comes from a language file (locales/<lang>.js),
 * looked up by key: t("save.saved"), t("doc.deleted", { title }).
 * A {name} in a message is replaced by params.name. A key missing from the
 * current language falls back to Japanese, then to the key itself, so a
 * forgotten translation shows up as its key rather than as nothing.
 *
 * Markup asks for its words with attributes, filled in by translateDom:
 *   data-i18n="key"               the element's text
 *   data-i18n-html="key"          the element's HTML (messages with <kbd>, <a>, <br>;
 *                                 they come from our own language files only)
 *   data-i18n-attr="aria-label:key; title:key; placeholder:key"
 *
 * The language is Japanese for now; setLanguage is there for the day another
 * language file is added.
 * Loaded at the end of <body>, it fills in the page right away.
 * Classic script, loaded after the language files. Exposes
 * NT.i18n.{t, has, translateDom, setLanguage, language}.
 */
(function (root) {
  "use strict";

  const NT = (root.NT = root.NT || {});
  if (typeof module === "object" && module.exports && !NT.locales?.ja) {
    require("../locales/ja.js");
  }

  const FALLBACK = "ja";
  let language = FALLBACK;

  function messages(lang) {
    return NT.locales?.[lang] || null;
  }

  function lookup(key) {
    const own = messages(language);
    if (own && Object.prototype.hasOwnProperty.call(own, key)) return own[key];
    const fallback = messages(FALLBACK);
    if (fallback && Object.prototype.hasOwnProperty.call(fallback, key)) return fallback[key];
    return null;
  }

  function has(key) {
    return lookup(key) !== null;
  }

  function t(key, params) {
    const message = lookup(key);
    if (message === null) return key;
    if (!params) return message;
    return message.replace(/\{(\w+)\}/g, (whole, name) =>
      Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole
    );
  }

  function translateDom(scope) {
    for (const element of scope.querySelectorAll("[data-i18n]")) {
      element.textContent = t(element.dataset.i18n);
    }
    for (const element of scope.querySelectorAll("[data-i18n-html]")) {
      element.innerHTML = t(element.dataset.i18nHtml);
    }
    for (const element of scope.querySelectorAll("[data-i18n-attr]")) {
      for (const pair of element.dataset.i18nAttr.split(";")) {
        const [name, key] = pair.split(":").map((part) => part.trim());
        if (name && key) element.setAttribute(name, t(key));
      }
    }
  }

  function setLanguage(lang) {
    if (messages(lang)) language = lang;
    return language;
  }

  const api = {
    t,
    has,
    translateDom,
    setLanguage,
    get language() {
      return language;
    },
  };
  NT.i18n = api;
  // Loaded at the end of the page, so the document is complete at this point (extension pages cannot use inline scripts)
  if (root.document?.querySelectorAll) {
    root.document.documentElement.lang = t("locale.short");
    translateDom(root.document);
  }
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
