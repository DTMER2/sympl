/*
 * The save-state icon on the 24px grid of the icon sprite. The icon itself
 * is drawn in currentColor; a round badge in the bottom-right corner says how
 * the save went, its mark knocked out of the fill: a green check when saved,
 * a red cross when it failed. CSS (editor.css, "Save icon") shows the parts
 * for the state, read from the nearest ancestor's data-icon and data-save:
 *   data-icon="sync"  saving to a folder (sympl-host): two arrows in a circle
 *   data-icon="disk"  saving in this browser only: a floppy disk
 *   data-save="saved"            check badge
 *   data-save="pending"/"saving" no badge; the arrows turn / the disk fills
 *   data-save="unsynced"/"error" cross badge
 * Where a badge sits, the icon's lines are cut back so the badge stands apart
 * (a mask); the icon is drawn twice, cut and uncut, and CSS shows one.
 * It is inline rather than a <use> of the sprite so that CSS can animate its
 * parts. Each copy gets its own ids.
 * Classic script. Exposes NT.saveIcon.{create}.
 */
(function (root) {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  let count = 0;

  const DISK_OUTLINE = "M4 5a1 1 0 0 1 1-1h11.5L20 7.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z";
  // Badge: center (18.5,18.5), radius 5. Cut the body up to 1.5 beyond it (small enough to keep the sync arrows)
  const BADGE = { cx: 18.5, cy: 18.5, r: 5, gap: 1.5 };
  const CHECK = "M16.2 18.6l1.6 1.6 3.1-3.3";
  const CROSS = "M16.9 16.9l3.2 3.2m0-3.2-3.2 3.2";

  // badged: with a badge, draw the lower arrow from just before the badge (95°) so no cut-off dot remains
  function sync(badged) {
    return `<g class="save-icon-sync">
        <g class="save-icon-arrows">
          <path d="M4 12a8 8 0 0 1 14.13-5.14"/>
          <path d="M18.5 3v4.5H14"/>
          <path d="${badged ? "M11.3 19.97A8 8 0 0 1 5.87 17.14" : "M20 12a8 8 0 0 1-14.13 5.14"}"/>
          <path d="M5.5 21v-4.5H10"/>
        </g>
      </g>`;
  }

  function disk(clipId) {
    return `<g class="save-icon-disk">
        ${clipId ? `<g clip-path="url(#${clipId})"><rect class="save-icon-fill" x="4" y="4" width="16" height="16"/></g>` : ""}
        <path d="${DISK_OUTLINE}"/>
        <path d="M8 4v3.5a.5.5 0 0 0 .5.5h6a.5.5 0 0 0 .5-.5V4"/>
        <path d="M7 20v-6.5a.5.5 0 0 1 .5-.5h9a.5.5 0 0 1 .5.5V20"/>
      </g>`;
  }

  function badgeMask(id, glyph) {
    const { cx, cy, r } = BADGE;
    return `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="white" stroke="none"/>
        <path d="${glyph}" fill="none" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
      </mask>`;
  }

  function markup(n) {
    const { cx, cy, r, gap } = BADGE;
    const ids = {
      clip: `save-icon-clip-${n}`,
      cut: `save-icon-cut-${n}`,
      check: `save-icon-check-${n}`,
      cross: `save-icon-cross-${n}`,
    };
    return `
      <defs>
        <clipPath id="${ids.clip}"><path d="${DISK_OUTLINE}"/></clipPath>
        <mask id="${ids.cut}" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect x="0" y="0" width="24" height="24" fill="white" stroke="none"/>
          <circle cx="${cx}" cy="${cy}" r="${r + gap}" fill="black" stroke="none"/>
        </mask>
        ${badgeMask(ids.check, CHECK)}
        ${badgeMask(ids.cross, CROSS)}
      </defs>
      <g class="save-icon-plain">${sync(false)}${disk(ids.clip)}</g>
      <g class="save-icon-cut" mask="url(#${ids.cut})">${sync(true)}${disk(null)}</g>
      <rect class="save-icon-badge save-icon-check" x="0" y="0" width="24" height="24" mask="url(#${ids.check})"/>
      <rect class="save-icon-badge save-icon-cross" x="0" y="0" width="24" height="24" mask="url(#${ids.cross})"/>`;
  }

  function create() {
    const svg = root.document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "icon save-icon");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.innerHTML = markup(++count);
    return svg;
  }

  const api = { create };
  const NT = (root.NT = root.NT || {});
  NT.saveIcon = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
