/*
 * Scroll strength near an edge. The tab strip (ui/tab-drag.js) and the
 * drawer's tabs (ui/rail-drag.js) use the same calculation.
 *
 * pressure(pos, start, end, edge, { beyond }) → -1..1
 *   Negative when the pointer position pos is within edge of start,
 *   positive when within edge of end, else 0. The closer to the edge the
 *   larger the absolute value, exactly ±1 at the edge.
 *   beyond: "stop" (default) gives 0 before start or at end and beyond.
 *     The drawer's behavior, which does not scroll outside the list.
 *   beyond: "clamp" keeps going, held to ±1 outside. The tab strip's behavior.
 *   0 when edge is 0 or less.
 *
 * Classic script. Exposes NT.edgeScroll.{pressure, DRAG_THRESHOLD, EDGE}.
 */
(function (root) {
  "use strict";

  // Movement distance that counts as the start of a drag (px)
  const DRAG_THRESHOLD = 6;
  // Width near the edge where scrolling starts (px)
  const EDGE = 48;

  function pressure(pos, start, end, edge, { beyond = "stop" } = {}) {
    if (!(edge > 0)) return 0;
    if (beyond === "stop" && (pos < start || pos >= end)) return 0;

    const fromStart = (start + edge - pos) / edge;
    const fromEnd = (pos - (end - edge)) / edge;
    // Prefer the nearer edge. The drawer's edge is at most a third of the
    // height, so both never match, but on a narrow strip they overlap, so keep
    // the strip's current calculation (left first)
    const depth = fromStart > 0 ? -fromStart : fromEnd > 0 ? fromEnd : 0;
    return Math.max(-1, Math.min(1, depth));
  }

  const api = { pressure, DRAG_THRESHOLD, EDGE };
  const NT = (root.NT = root.NT || {});
  NT.edgeScroll = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
