/*
 * The menu from a tab's or document's ⋮. Opening, placing, closing and key
 * handling (↑↓ Home End Esc Tab) happen here. The caller builds the items
 * (their labels and what selecting them does). place computes the position:
 * right edge aligned to the anchor, stopped by gutter at the screen edge,
 * and above the anchor when it does not fit below.
 * A button that opens a menu (aria-haspopup="menu"), like ⋮, toggles on each
 * press. A press does not close it; the click that follows calls open, which
 * closes it when the anchor is the same one. Other anchors (a tab opened by
 * right click, for example) close on press like anywhere else.
 * Dependencies come through create: menu (#context-menu), icon (builds an
 * SVG from a name and class), t (text; the default when no label is given).
 * Classic script. Exposes NT.menu.{create, place}.
 */
(function (root) {
  "use strict";

  // Space between the screen edge and the menu
  const GUTTER = 8;
  // Space between the anchor and the menu
  const GAP = 6;

  // Place just below the anchor. Align the right edge with the anchor's, and
  // move inward when it would overflow. Put it above when it does not fit
  // below, and stop at the top edge when it does not fit there either.
  function place(anchorRect, menuRect, viewport) {
    let left = anchorRect.right - menuRect.width;
    let top = anchorRect.bottom + GAP;

    left = Math.max(GUTTER, Math.min(left, viewport.width - menuRect.width - GUTTER));

    if (top + menuRect.height > viewport.height - GUTTER) {
      top = anchorRect.top - menuRect.height - GAP;
    }
    top = Math.max(GUTTER, top);

    return { left: Math.round(left), top: Math.round(top) };
  }

  function create({ menu, icon, t = (key) => key }) {
    // What opened the menu. Also where focus goes back after closing
    let returnFocus = null;
    const doc = menu.ownerDocument || root.document;
    const view = doc.defaultView || root;

    function open(anchor, items, label = t("menu.label")) {
      // Pressing the ⋮ of the open menu again closes it
      if (!menu.hidden && anchor === returnFocus) {
        close();
        return;
      }

      close({ restoreFocus: false });
      returnFocus = anchor;
      menu.setAttribute("aria-label", label);
      menu.replaceChildren();

      for (const item of items) {
        const button = doc.createElement("button");
        button.type = "button";
        button.className = `menu-item${item.danger ? " danger" : ""}`;
        button.setAttribute("role", "menuitem");
        button.tabIndex = -1;

        if (item.disabled) {
          button.disabled = true;
          if (item.title) button.title = item.title;
        }

        button.append(icon(item.iconName ?? "note", item.iconClass ? `icon ${item.iconClass}` : "icon"));
        const text = doc.createElement("span");
        text.textContent = item.label;
        button.append(text);

        button.addEventListener("click", () => {
          if (item.disabled) return;
          close();
          item.onSelect?.();
        });

        menu.append(button);
      }

      menu.hidden = false;
      anchor.setAttribute("aria-expanded", "true");
      position(anchor);

      doc.addEventListener("pointerdown", handlePointerDown, true);
      view.addEventListener("resize", closeOnViewportChange);
      view.addEventListener("scroll", closeOnViewportChange, true);

      menu.querySelector(".menu-item:not(:disabled)")?.focus();
    }

    function position(anchor) {
      const { left, top } = place(
        anchor.getBoundingClientRect(),
        menu.getBoundingClientRect(),
        { width: view.innerWidth, height: view.innerHeight }
      );
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    }

    function close({ restoreFocus = true } = {}) {
      if (menu.hidden) return;

      menu.hidden = true;
      menu.replaceChildren();
      returnFocus?.setAttribute("aria-expanded", "false");

      doc.removeEventListener("pointerdown", handlePointerDown, true);
      view.removeEventListener("resize", closeOnViewportChange);
      view.removeEventListener("scroll", closeOnViewportChange, true);

      if (restoreFocus) {
        // The tab's ⋮ does not take focus, so return it to that tab
        const target = returnFocus?.classList?.contains("tab-more")
          ? returnFocus.parentElement?.querySelector(".tab")
          : returnFocus;
        target?.focus();
      }
      returnFocus = null;
    }

    function handlePointerDown(event) {
      if (menu.contains(event.target)) return;
      const anchor = returnFocus;
      // A press on the main button over ⋮ does not close it. The following click's open closes it
      if (
        event.button === 0 &&
        anchor?.getAttribute?.("aria-haspopup") === "menu" &&
        (event.target === anchor || anchor.contains?.(event.target))
      ) {
        return;
      }
      close({ restoreFocus: event.target !== anchor });
    }

    function closeOnViewportChange() {
      close({ restoreFocus: false });
    }

    function handleKeydown(event) {
      const items = [...menu.querySelectorAll(".menu-item:not(:disabled)")];
      if (items.length === 0) return;

      const currentIndex = items.indexOf(doc.activeElement);

      if (event.key === "ArrowDown") {
        event.preventDefault();
        items[(currentIndex + 1) % items.length].focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        items[(currentIndex - 1 + items.length) % items.length].focus();
      } else if (event.key === "Home") {
        event.preventDefault();
        items[0].focus();
      } else if (event.key === "End") {
        event.preventDefault();
        items[items.length - 1].focus();
      } else if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else if (event.key === "Tab") {
        close({ restoreFocus: false });
      }
    }

    function isOpen() {
      return !menu.hidden;
    }

    function bindEvents() {
      menu.addEventListener("keydown", handleKeydown);
    }

    return { open, close, isOpen, bindEvents };
  }

  const api = { create, place };
  const NT = (root.NT = root.NT || {});
  NT.menu = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
