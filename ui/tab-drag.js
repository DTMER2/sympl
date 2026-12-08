/*
 * Reorder tabs in the strip by dragging.
 *
 * - Pressing a tab and moving 6px makes it a drag, and the tabs reorder to
 *   follow the pointer (a pointer in a tab's left half inserts before it).
 * - At (or beyond) the ends of the tab strip, it scrolls sideways, faster the
 *   closer to the end, so tabs that were out of sight can be reached.
 * - On release it passes the current DOM order to commitOrder(tabId, order).
 *   Losing the pointer (pointercancel) redraws with rerender().
 * - The click right after a drag makes consumeClick() return true once, and
 *   the caller does not open the tab.
 *
 * Classic script, after lib/edge-scroll.js.
 * NT.tabDrag.create({ strip, canDrag, commitOrder, rerender, reportError })
 *   returns { bindEvents(), consumeClick() }
 *   strip: the tab strip (#tabs). Its tabs are .tab-item[data-tab-id] > button.tab
 *   canDrag(): whether a drag can start (a document is open and there are 2 or more tabs)
 *   commitOrder(tabId, order): called on release. order is the tab IDs in DOM order
 *   rerender(): the redraw on cancel
 *   reportError(error, options): where expected failures are reported
 */
(function (root) {
  "use strict";

  // Maximum width moved in one frame (px)
  const MAX_SPEED = 14;

  function create({ strip, canDrag, commitOrder, rerender, reportError }) {
    // Take document / window from a screen element (fake in tests)
    const doc = strip.ownerDocument || root.document;
    const view = doc.defaultView || root;

    let drag = null;
    let suppressClick = false;

    function handlePointerDown(event) {
      if (event.button !== 0 || event.pointerType === "touch") return;

      const target = event.target;
      if (!(target instanceof Element)) return;

      const tabButton = target.closest(".tab");
      if (!tabButton) return;

      if (!canDrag()) return;

      const item = tabButton.closest(".tab-item");
      if (!item) return;

      drag = {
        tabId: item.dataset.tabId,
        item,
        tabButton,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        scrollFrame: 0,
        dragging: false,
      };

      try {
        tabButton.setPointerCapture(event.pointerId);
      } catch (error) {
        // The drag still works without pointer capture
        reportError(error, { boundary: "editor.tabs", level: "debug" });
      }
    }

    function handlePointerMove(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;

      if (!drag.dragging) {
        const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
        if (distance < NT.edgeScroll.DRAG_THRESHOLD) return;

        drag.dragging = true;
        drag.item.classList.add("dragging");
        doc.body.classList.add("tab-dragging");
      }

      event.preventDefault();
      drag.x = event.clientX;
      placeDraggedTab(event.clientX);
      updateScroll();
    }

    // Reorder the dragged tab to follow the pointer
    function placeDraggedTab(x) {
      const items = [...strip.querySelectorAll(".tab-item")].filter((item) => item !== drag.item);
      const reference =
        items.find((item) => {
          const rect = item.getBoundingClientRect();
          return x < rect.left + rect.width / 2;
        }) ?? null;

      if (reference) {
        if (drag.item.nextElementSibling !== reference) {
          strip.insertBefore(drag.item, reference);
        }
        return;
      }

      if (strip.lastElementChild !== drag.item) {
        strip.append(drag.item);
      }
    }

    // Sideways scroll speed for one frame (px), faster nearer the strip's end
    function scrollSpeed(x) {
      const rect = strip.getBoundingClientRect();
      const ratio = NT.edgeScroll.pressure(x, rect.left, rect.right, NT.edgeScroll.EDGE, {
        beyond: "clamp",
      });
      return Math.round(ratio * MAX_SPEED);
    }

    function updateScroll() {
      if (!drag?.dragging || drag.scrollFrame) return;
      const step = () => {
        const current = drag;
        if (!current?.dragging) return;
        current.scrollFrame = 0;
        const speed = scrollSpeed(current.x);
        if (!speed) return;
        const before = strip.scrollLeft;
        strip.scrollLeft = before + speed;
        if (strip.scrollLeft === before) return; // reached the end
        placeDraggedTab(current.x);
        current.scrollFrame = requestAnimationFrame(step);
      };
      drag.scrollFrame = requestAnimationFrame(step);
    }

    function handlePointerUp(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;

      const current = drag;
      drag = null;
      cancelAnimationFrame(current.scrollFrame);

      try {
        current.tabButton.releasePointerCapture(current.pointerId);
      } catch (error) {
        // Already released is fine
        reportError(error, { boundary: "editor.tabs", level: "debug" });
      }

      current.item.classList.remove("dragging");
      doc.body.classList.remove("tab-dragging");

      if (!current.dragging) return;

      suppressClick = true;
      setTimeout(() => {
        suppressClick = false;
      }, 0);
      commitOrder(
        current.tabId,
        [...strip.querySelectorAll(".tab-item")].map((item) => item.dataset.tabId)
      );
    }

    function handlePointerCancel(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;

      const current = drag;
      drag = null;
      cancelAnimationFrame(current.scrollFrame);
      current.item.classList.remove("dragging");
      doc.body.classList.remove("tab-dragging");

      try {
        current.tabButton.releasePointerCapture(current.pointerId);
      } catch (error) {
        // Already released is fine
        reportError(error, { boundary: "editor.tabs", level: "debug" });
      }

      if (current.dragging) rerender();
    }

    /** True for the click right after a drag. Consumed once when called. */
    function consumeClick() {
      const suppressed = suppressClick;
      suppressClick = false;
      return suppressed;
    }

    function bindEvents() {
      strip.addEventListener("pointerdown", handlePointerDown);
      // The dragged tab moves in the DOM on every reorder, so pointer capture
      // can be lost. Listen on window so a release outside the strip still ends it
      view.addEventListener("pointermove", handlePointerMove, { passive: false });
      view.addEventListener("pointerup", handlePointerUp);
      view.addEventListener("pointercancel", handlePointerCancel);
    }

    return { bindEvents, consumeClick };
  }

  const api = { create };
  const NT = (root.NT = root.NT || {});
  NT.tabDrag = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
