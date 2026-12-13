"use strict";
// Minimal DOM and NT fakes for ui/ tests. No dependencies.

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.className = "";
    this.hidden = false;
    this.dataset = {};
    this._text = "";
    this.focused = false;
  }

  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join("");
  }

  set textContent(value) {
    this.children = [];
    this._text = String(value);
  }

  append(...nodes) {
    for (const node of nodes) {
      // Like the real DOM, moving a DocumentFragment moves only its contents
      if (node instanceof FakeElement && node.tagName === "#FRAGMENT") {
        const children = [...node.children];
        node.children = [];
        this.append(...children);
        continue;
      }
      const child =
        typeof node === "string" ? Object.assign(new FakeElement("#text", this.ownerDocument), { _text: node }) : node;
      // Like the real DOM, an element under another parent is removed from it before being appended
      if (child.parentNode) child.remove();
      child.parentNode = this;
      this.children.push(child);
    }
  }

  replaceChildren(...nodes) {
    this.children = [];
    this._text = "";
    this.append(...nodes);
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
  }

  hasAttribute(name) {
    return Object.hasOwn(this.attributes, name);
  }

  addEventListener(type, handler) {
    (this.listeners[type] ||= []).push(handler);
  }

  dispatch(type, init = {}) {
    const event = {
      type,
      target: this,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
      ...init,
    };
    for (const handler of this.listeners[type] || []) handler(event);
    return event;
  }

  click() {
    this.clicked = (this.clicked || 0) + 1;
    this.dispatch("click");
  }

  focus() {
    this.focused = true;
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }

  /** Simple selectors only: a tag name ("button") or a class (".item"). */
  matches(selector) {
    if (selector.startsWith(".")) return this.className.split(/\s+/).includes(selector.slice(1));
    return this.tagName === selector.toUpperCase();
  }

  closest(selector) {
    for (let node = this; node; node = node.parentNode) {
      if (node.matches?.(selector)) return node;
    }
    return null;
  }

  get classList() {
    const self = this;
    const names = () => self.className.split(/\s+/).filter(Boolean);
    return {
      contains: (name) => names().includes(name),
      add(...added) {
        const next = new Set(names());
        for (const name of added) next.add(name);
        self.className = [...next].join(" ");
      },
      remove(...removed) {
        const next = new Set(names());
        for (const name of removed) next.delete(name);
        self.className = [...next].join(" ");
      },
    };
  }

  /** Element children only (text nodes have the tag name #text). */
  elementChildren() {
    return this.children.filter((child) => child.tagName !== "#TEXT");
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  get lastElementChild() {
    return this.elementChildren().at(-1) ?? null;
  }

  get parentElement() {
    return this.parentNode;
  }

  get nextElementSibling() {
    const siblings = this.parentNode?.elementChildren() ?? [];
    const index = siblings.indexOf(this);
    return index < 0 ? null : (siblings[index + 1] ?? null);
  }

  get previousElementSibling() {
    const siblings = this.parentNode?.elementChildren() ?? [];
    const index = siblings.indexOf(this);
    return index <= 0 ? null : (siblings[index - 1] ?? null);
  }

  insertBefore(node, reference) {
    node.remove();
    const index = reference ? this.children.indexOf(reference) : -1;
    if (index < 0) this.children.push(node);
    else this.children.splice(index, 0, node);
    node.parentNode = this;
    return node;
  }

  /** Set `.rect` in a test to give the element a size and position. */
  getBoundingClientRect() {
    return this.rect ?? { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }

  setPointerCapture(pointerId) {
    this.pointerCapture = pointerId;
  }

  releasePointerCapture(pointerId) {
    if (this.pointerCapture === pointerId) this.pointerCapture = null;
  }

  querySelector(selector) {
    return this.all().find((node) => node !== this && node.matches(selector)) || null;
  }

  querySelectorAll(selector) {
    return this.all().filter((node) => node !== this && node.matches(selector));
  }

  contains(node) {
    return this.all().includes(node);
  }

  attachShadow() {
    this.shadowRoot = new FakeElement("#shadow-root", this.ownerDocument);
    return this.shadowRoot;
  }

  /** Depth-first list of this element and its descendants. */
  all() {
    return [this, ...this.children.flatMap((c) => c.all())];
  }

  find(predicate) {
    return this.all().find(predicate) || null;
  }
}

function createDocument() {
  const doc = {
    listeners: {},
    createElement: (tag) => new FakeElement(tag, doc),
    createElementNS: (_ns, tag) => new FakeElement(tag, doc),
    createDocumentFragment: () => new FakeElement("#fragment", doc),
    getElementById: (id) => doc.documentElement.all().find((node) => node.id === id) || null,
    addEventListener(type, handler) {
      (doc.listeners[type] ||= []).push(handler);
    },
    dispatch(type, init = {}) {
      const event = {
        type,
        target: doc,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...init,
      };
      for (const handler of doc.listeners[type] || []) handler(event);
      return event;
    },
  };
  doc.documentElement = new FakeElement("html", doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement.append(doc.body);
  doc.activeElement = doc.body;
  doc.defaultView = createEventTarget();
  return doc;
}

/** A window-like target for code that listens on `document.defaultView`. */
function createEventTarget() {
  return {
    listeners: {},
    addEventListener(type, handler) {
      (this.listeners[type] ||= []).push(handler);
    },
    dispatch(type, init = {}) {
      const event = {
        type,
        target: this,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {},
        ...init,
      };
      for (const handler of this.listeners[type] || []) handler(event);
      return event;
    },
  };
}

/** Installs a fake NT error API (Task A1 interface) and records reportError calls. */
function installFakeNT() {
  const reports = [];
  class AppError extends Error {
    constructor(code, message, { cause, retryable = false, boundary } = {}) {
      super(message);
      this.name = "AppError";
      this.code = code;
      this.cause = cause;
      this.retryable = retryable;
      this.boundary = boundary;
    }
  }
  const ErrorCode = Object.freeze(
    Object.fromEntries(
      [
        "STORAGE_READ",
        "STORAGE_WRITE",
        "STORAGE_QUOTA",
        "CONTEXT_INVALIDATED",
        "HOST_UNAVAILABLE",
        "HOST_TIMEOUT",
        "PROTOCOL",
        "TIMEOUT",
        "RENDER",
        "UNKNOWN",
      ].map((c) => [c, c])
    )
  );
  const toAppError = (error, fallbackCode = "UNKNOWN", boundary) =>
    error instanceof AppError
      ? error
      : new AppError(fallbackCode, error?.message || String(error), { cause: error, boundary });
  const reportError = (error, options = {}) => {
    const appError = toAppError(error, "UNKNOWN", options.boundary);
    reports.push({ error: appError, options });
    return appError;
  };
  globalThis.NT = Object.assign(globalThis.NT || {}, { AppError, ErrorCode, toAppError, reportError });
  return { reports, AppError };
}

module.exports = { FakeElement, createDocument, installFakeNT };
