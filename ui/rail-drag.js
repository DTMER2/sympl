/*
 * Reorder tabs in the drawer by dragging, and move them into another document.
 * Tabs selected together (Shift+click for a range, ⌘/Ctrl+click one by one,
 * Space / Shift+Space) are carried as a group. The document order does not
 * change (still latest update first).
 *
 * - A copy of the grabbed row follows the pointer, and a gap opens where it
 *   would drop (other rows close up with motion).
 * - Within 48px of the list's top or bottom edge (a third of the height for a
 *   short list), it scrolls automatically, faster the closer to the edge.
 * - Releasing over the tab list of the open document moves them there.
 *   Releasing anywhere else, Escape, or losing the pointer (leaving the
 *   window and so on) puts everything back.
 * - The selection survives redraws and loses only the tabs that are gone.
 * - Mouse and pen only. Touch scrolls the list.
 *
 * lib/tab-move.js decides the moves (where they go, emptied documents), and
 * editor.js (deps.moveTabs) rewrites and saves the state.
 *
 * Classic script, after lib/tab-move.js and lib/edge-scroll.js.
 * NT.railDrag.create({ list, isBlocked, moveTabs }) returns
 *   { decorate(item, button, tabId), handleClick(event, tabId), handleKeydown(event, tabId),
 *     prune(aliveIds), clear(), cancel(), bindEvents() }
 *   list: the drawer's list (.doc-list). Its tab rows are
 *     li.doc-tab-item[data-tab-id] > button.doc-tab-row,
 *     inside ul.doc-children (in .doc-item[data-rail-doc-id])
 *   isBlocked(): true when editing is not possible (another screen is editing, saving is stopped)
 *   moveTabs(tabIds, docId, beforeTabId): move and redraw. Focus of the
 *     first row is the caller's job
 */
(function (root) {
  "use strict";

  const NT = (root.NT = root.NT || {});
  const { DRAG_THRESHOLD, EDGE, pressure } = NT.edgeScroll;
  const SCROLL_SPEED = 0.8; // px / ms (at the very edge)

  function create({ list, isBlocked, moveTabs, reportError }) {
    const selection = new Set();
    let anchor = null;
    let pointer = null; // the pressed point (not a drag yet)
    let drag = null;
    let suppressClick = false;
    let scrollFrame = 0;
    let ghostReturn = null;
    const rowAnimations = new WeakMap();

    const motion = () => {
      const style = getComputedStyle(list);
      return {
        duration: parseFloat(style.getPropertyValue("--md-sys-motion-duration-short4")),
        easing: style.getPropertyValue("--md-sys-motion-easing-emphasized-decelerate").trim(),
      };
    };

    const tabRows = () => [...list.querySelectorAll(".doc-tab-item[data-tab-id]")];
    const visibleOrder = () =>
      tabRows()
        .filter((item) => !item.closest(".doc-branch")?.inert)
        .map((item) => item.dataset.tabId);

    /* ---------- selection ---------- */

    function decorate(item, button, tabId) {
      const selected = selection.has(tabId);
      item.dataset.selected = String(selected);
      button.setAttribute("aria-pressed", String(selected));
    }

    function applySelection() {
      for (const item of tabRows()) {
        const button = item.querySelector(".doc-tab-row");
        if (button) decorate(item, button, item.dataset.tabId);
      }
    }

    function clear() {
      if (selection.size === 0 && anchor === null) return;
      selection.clear();
      anchor = null;
      applySelection();
    }

    function prune(aliveIds) {
      for (const tabId of [...selection]) {
        if (!aliveIds.has(tabId)) selection.delete(tabId);
      }
      if (anchor && !aliveIds.has(anchor)) anchor = null;
    }

    function toggle(tabId) {
      if (selection.has(tabId)) selection.delete(tabId);
      else selection.add(tabId);
      anchor = tabId;
      applySelection();
    }

    function selectRange(tabId, { additive }) {
      const order = visibleOrder();
      const range = NT.tabMove.rangeBetween(order, order.includes(anchor) ? anchor : tabId, tabId);
      if (range.length === 0) return;
      if (!additive) selection.clear();
      for (const id of range) selection.add(id);
      if (!order.includes(anchor)) anchor = tabId;
      applySelection();
    }

    /** A click on a tab row. True when it was a selection action (the caller does not open the tab). */
    function handleClick(event, tabId) {
      const additive = event.metaKey || event.ctrlKey;
      if (event.shiftKey) {
        selectRange(tabId, { additive });
        return true;
      }
      if (additive) {
        toggle(tabId);
        return true;
      }
      // Make the opened tab the anchor of the next Shift+click
      clear();
      anchor = tabId;
      return false;
    }

    function handleKeydown(event, tabId) {
      if (event.key !== " " || event.altKey || event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      if (event.shiftKey) selectRange(tabId, { additive: true });
      else toggle(tabId);
    }

    /* ---------- look of rows moving (FLIP) ---------- */

    function animateRows(update) {
      const { duration, easing } = motion();
      if (!(duration > 0)) {
        update();
        return;
      }
      const rows = () =>
        tabRows().filter((row) => !row.classList.contains("dragging") && !row.closest(".doc-branch")?.inert);
      const before = new Map(rows().map((row) => [row, row.getBoundingClientRect().top]));
      for (const row of before.keys()) rowAnimations.get(row)?.cancel();
      update();
      for (const row of rows()) {
        const offset = (before.get(row) ?? NaN) - row.getBoundingClientRect().top;
        if (!Number.isFinite(offset) || Math.abs(offset) < 1) continue;
        rowAnimations.set(row, row.animate([{ translate: `0 ${offset}px` }, { translate: "0 0" }], { duration, easing }));
      }
    }

    /* ---------- drag ---------- */

    function handlePointerDown(event) {
      if (!event.isPrimary || event.button !== 0 || event.pointerType === "touch" || isBlocked()) return;
      const row = event.target instanceof Element ? event.target.closest(".doc-tab-row") : null;
      const item = row?.closest(".doc-tab-item[data-tab-id]");
      if (!item || !list.contains(item)) return;
      pointer = { id: event.pointerId, item, x: event.clientX, y: event.clientY };
    }

    function start(event) {
      ghostReturn?.();
      const { item } = pointer;
      const tabId = item.dataset.tabId;
      const ids = selection.has(tabId) ? visibleOrder().filter((id) => selection.has(id)) : [tabId];
      const moving = new Set(ids);
      const items = tabRows().filter((row) => moving.has(row.dataset.tabId));

      const gap = document.createElement("li");
      gap.className = "rail-drop-gap";
      gap.setAttribute("aria-hidden", "true");
      const rowGap = parseFloat(getComputedStyle(item.parentElement).rowGap) || 0;
      const height = items.reduce((sum, row) => sum + row.getBoundingClientRect().height, 0);
      gap.style.height = `${height + rowGap * Math.max(0, items.length - 1)}px`;

      const rect = item.getBoundingClientRect();
      const ghost = item.cloneNode(true);
      ghost.classList.add("rail-drag-ghost");
      ghost.inert = true;
      ghost.setAttribute("aria-hidden", "true");
      ghost.style.width = `${rect.width}px`;
      if (ids.length > 1) ghost.dataset.count = String(ids.length);
      document.body.append(ghost);
      item.classList.add("rail-ghost-target");

      drag = {
        ids,
        moving,
        items,
        gap,
        ghost,
        grabX: pointer.x - rect.left,
        grabY: pointer.y - rect.top,
        destination: null,
        point: null,
        scrollTime: null,
      };
      try {
        list.setPointerCapture(event.pointerId);
      } catch (error) {
        // Even without capture, the events are taken on document, so continue
        reportError(error, { boundary: "editor.rail", level: "debug" });
      }
      document.body.classList.add("rail-tab-dragging");
      suppressClick = true;
    }

    function handlePointerMove(event) {
      if (pointer?.id !== event.pointerId) return;
      if ((event.buttons & 1) === 0) {
        cancel();
        return;
      }
      if (!drag) {
        if (!pointer.item.isConnected || isBlocked()) {
          cancel();
          return;
        }
        if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < DRAG_THRESHOLD) return;
        start(event);
      }
      event.preventDefault();
      moveGhost(event);
      drag.point = { x: event.clientX, y: event.clientY };
      updateDestination();
      if (!scrollFrame) scrollFrame = requestAnimationFrame(autoScroll);
    }

    function moveGhost({ clientX, clientY }) {
      if (!drag?.ghost) return;
      drag.ghost.style.left = `${clientX - drag.grabX}px`;
      drag.ghost.style.top = `${clientY - drag.grabY}px`;
    }

    // The tab list of the open document under the pointer, and the insert position
    function destinationAt({ x, y }) {
      const target = document.elementFromPoint(x, y);
      const children = target?.closest?.(".doc-children");
      if (!children || !list.contains(children) || children.closest(".doc-branch")?.inert) return null;
      const docId = children.closest(".doc-item")?.dataset.railDocId;
      if (!docId) return null;
      const { top } = children.getBoundingClientRect();
      const rows = [...children.querySelectorAll(".doc-tab-item[data-tab-id]")].filter(
        (row) => !drag.moving.has(row.dataset.tabId)
      );
      // Decide by the final position, even while rows are still moving
      const before = rows.find((row) => y < top + row.offsetTop + row.offsetHeight / 2) ?? null;
      return { children, docId, before, beforeTabId: before?.dataset.tabId ?? null };
    }

    function updateDestination() {
      const next = destinationAt(drag.point);
      if (!next) return; // outside the list, keep the last gap (a release puts everything back)
      const previous = drag.destination;
      if (previous?.children === next.children && previous.before === next.before) return;
      animateRows(() => {
        for (const item of drag.items) item.classList.add("dragging");
        next.children.insertBefore(drag.gap, next.before);
      });
      drag.destination = next;
    }

    function autoScroll(time) {
      scrollFrame = 0;
      const point = drag?.point;
      if (!point) return;
      const { left, right, top, bottom, height } = list.getBoundingClientRect();
      if (point.x < left || point.x >= right || point.y < top || point.y >= bottom) {
        drag.scrollTime = null;
        return;
      }
      const edge = Math.min(EDGE, height / 3);
      if (edge <= 0) return;
      const strength = pressure(point.y, top, bottom, edge);
      if (!strength) {
        drag.scrollTime = null;
        return;
      }
      const elapsed = Math.min(32, time - (drag.scrollTime ?? time - 16));
      const previous = list.scrollTop;
      list.scrollTop += Math.sign(strength) * Math.max(1, Math.abs(strength) * elapsed * SCROLL_SPEED);
      if (list.scrollTop === previous) {
        drag.scrollTime = null;
        return;
      }
      drag.scrollTime = time;
      updateDestination();
      scrollFrame = requestAnimationFrame(autoScroll);
    }

    function handlePointerUp(event) {
      if (pointer?.id !== event.pointerId) return;
      if (!drag) {
        pointer = null;
        return;
      }
      moveGhost(event);
      const destination = isBlocked() ? null : destinationAt({ x: event.clientX, y: event.clientY });
      const { ids, ghost } = drag;
      drag.ghost = null; // after the drop, used for the motion back to the moved row
      end();
      if (destination) {
        clear();
        moveTabs(ids, destination.docId, destination.beforeTabId);
      }
      returnGhost(ghost, ids[0]);
    }

    // Move the copy of the grabbed row to the row's current position, then remove it
    function returnGhost(ghost, tabId) {
      const item = list.querySelector(`.doc-tab-item[data-tab-id="${CSS.escape(tabId)}"]`);
      const { duration } = motion();
      if (!item || item.closest(".doc-branch")?.inert || !(duration > 0)) {
        ghost.remove();
        return;
      }
      const from = ghost.getBoundingClientRect();
      const to = item.getBoundingClientRect();
      item.classList.add("rail-ghost-target");
      const animation = ghost.animate(
        [{ translate: "0 0" }, { translate: `${to.left - from.left}px ${to.top - from.top}px` }],
        { duration, easing: motion().easing, fill: "forwards" }
      );
      const finish = () => {
        if (ghostReturn !== finish) return;
        ghostReturn = null;
        animation.cancel();
        ghost.remove();
        item.classList.remove("rail-ghost-target");
      };
      ghostReturn = finish;
      animation.finished.then(finish, finish);
    }

    // End the drag (clean up the gap, the copy and the classes). The order is not changed
    function end() {
      cancelAnimationFrame(scrollFrame);
      scrollFrame = 0;
      const pressed = pointer;
      pointer = null;
      if (pressed && list.hasPointerCapture?.(pressed.id)) list.releasePointerCapture(pressed.id);
      if (!drag) return;
      const current = drag;
      drag = null;
      current.ghost?.remove();
      current.gap.remove();
      for (const item of current.items) item.classList.remove("dragging", "rail-ghost-target");
      document.body.classList.remove("rail-tab-dragging");
    }

    /** Stop with the original order (Escape, lost pointer, redraw). */
    function cancel() {
      const dragging = Boolean(drag);
      end();
      if (!dragging) suppressClick = false;
    }

    function bindEvents() {
      list.addEventListener("pointerdown", handlePointerDown);
      document.addEventListener("pointermove", handlePointerMove, { passive: false });
      document.addEventListener("pointerup", handlePointerUp);
      document.addEventListener("pointercancel", (event) => {
        if (pointer?.id === event.pointerId) cancel();
      });
      list.addEventListener("lostpointercapture", (event) => {
        if (drag && pointer?.id === event.pointerId) cancel();
      });
      root.addEventListener("blur", cancel);
      // Do not open a row on the click that follows a drag release
      list.addEventListener(
        "click",
        (event) => {
          if (!suppressClick || event.detail === 0) return;
          suppressClick = false;
          event.preventDefault();
          event.stopPropagation();
        },
        true
      );
      // Do not carry the click suppression of the last drag into the next press
      document.addEventListener("pointerdown", () => {
        if (!drag) suppressClick = false;
      }, true);
      document.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Escape") return;
          if (drag) {
            event.preventDefault();
            event.stopPropagation();
            cancel();
            return;
          }
          // Escape inside the list: clear the selection (the drawer does not close)
          if (selection.size > 0 && list.contains(document.activeElement)) {
            event.preventDefault();
            event.stopPropagation();
            clear();
          }
        },
        true
      );
    }

    return { decorate, handleClick, handleKeydown, prune, clear, cancel, bindEvents };
  }

  NT.railDrag = { create };
})(globalThis);
