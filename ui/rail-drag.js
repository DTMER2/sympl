/*
 * ドロワーのタブを、ドラッグで並べ替えて別のドキュメントへも移す。
 * 複数選択（Shift+クリックで範囲、⌘/Ctrl+クリックで 1 つずつ、Space /
 * Shift+Space）したタブは、まとめて運ぶ。ドキュメントの並びは変えない
 * （更新が新しい順のまま）。
 *
 * - 掴んだ行の複製がポインターに付いて動き、落とす位置には空きが開く
 *   （ほかの行は動きで詰める）。
 * - 一覧の上端・下端から 48px（短い一覧では高さの 1/3）に入ると、端に近い
 *   ほど速く自動でスクロールする。
 * - 開いているドキュメントのタブの一覧の上で離すと移す。それ以外の場所で
 *   離す、Escape、ポインターを失う（ウィンドウを離れたなど）と元に戻す。
 * - 選択は描き直しをまたいで残り、消えたタブの分だけ外れる。
 * - マウスとペンだけ。タッチは一覧のスクロールに使う。
 *
 * 動かす判断（どこへ入れるか、空になったドキュメント）は lib/tab-move.js、
 * 状態の書き換えと保存は editor.js（deps.moveTabs）が持つ。
 *
 * Classic script, after lib/tab-move.js.
 * NT.railDrag.create({ list, isBlocked, moveTabs }) returns
 *   { decorate(item, button, tabId), handleClick(event, tabId), handleKeydown(event, tabId),
 *     prune(aliveIds), clear(), cancel(), bindEvents() }
 *   list: ドロワーの一覧（.doc-list）。中のタブ行は
 *     li.doc-tab-item[data-tab-id] > button.doc-tab-row、
 *     その親は ul.doc-children（.doc-item[data-rail-doc-id] の中）
 *   isBlocked(): 編集できないとき true（別の画面で編集中、保存を止めている）
 *   moveTabs(tabIds, docId, beforeTabId): 移して描き直す。最初の行の
 *     focus は呼び出し側
 */
(function (root) {
  "use strict";

  const NT = (root.NT = root.NT || {});
  const DRAG_THRESHOLD = 6;
  const EDGE = 48;
  const SCROLL_SPEED = 0.8; // px / ms（いちばん端）

  function create({ list, isBlocked, moveTabs }) {
    const selection = new Set();
    let anchor = null;
    let pointer = null; // 押したところ（まだドラッグになっていない）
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

    /* ---------- 選択 ---------- */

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

    /** タブ行のクリック。選択の操作なら true（呼び出し側はタブを開かない）。 */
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
      // 開いたタブを、次の Shift+クリックの起点にする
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

    /* ---------- 行を動かす見た目（FLIP） ---------- */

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

    /* ---------- ドラッグ ---------- */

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
        // キャプチャできなくても、document で受けているので続けられる
        NT.reportError?.(error, { boundary: "editor.rail", level: "debug" });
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

    // ポインターの下の、開いているドキュメントのタブの一覧と、入れる位置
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
      // 動いている途中の行でも、動き終わった位置で決める
      const before = rows.find((row) => y < top + row.offsetTop + row.offsetHeight / 2) ?? null;
      return { children, docId, before, beforeTabId: before?.dataset.tabId ?? null };
    }

    function updateDestination() {
      const next = destinationAt(drag.point);
      if (!next) return; // 一覧の外では、直前の空きを残す（離したら元に戻す）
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
      const pressure =
        Math.max(0, (point.y - (bottom - edge)) / edge) - Math.max(0, (top + edge - point.y) / edge);
      if (!pressure) {
        drag.scrollTime = null;
        return;
      }
      const elapsed = Math.min(32, time - (drag.scrollTime ?? time - 16));
      const previous = list.scrollTop;
      list.scrollTop += Math.sign(pressure) * Math.max(1, Math.abs(pressure) * elapsed * SCROLL_SPEED);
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
      drag.ghost = null; // 落としたあと、移った行まで戻す動きに使う
      end();
      if (destination) {
        clear();
        moveTabs(ids, destination.docId, destination.beforeTabId);
      }
      returnGhost(ghost, ids[0]);
    }

    // 掴んでいた行の複製を、行の今の位置まで動かして消す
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

    // ドラッグを終える（空き・複製・クラスを片付ける）。並びは変えない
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

    /** 元の並びのまま止める（Escape・ポインターを失った・描き直し）。 */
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
      // ドラッグを離したときのクリックで、行を開かない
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
      // 次に押したときには、前のドラッグのクリック止めを持ち越さない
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
          // 一覧の中で Escape: 選択を外す（ドロワーは閉じない）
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
