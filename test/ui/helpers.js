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
      const child =
        typeof node === "string" ? Object.assign(new FakeElement("#text", this.ownerDocument), { _text: node }) : node;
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

  dispatch(type) {
    for (const handler of this.listeners[type] || []) handler({ type, target: this });
  }

  click() {
    this.clicked = (this.clicked || 0) + 1;
    this.dispatch("click");
  }

  focus() {
    this.focused = true;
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
    createElement: (tag) => new FakeElement(tag, doc),
    createElementNS: (_ns, tag) => new FakeElement(tag, doc),
  };
  doc.documentElement = new FakeElement("html", doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement.append(doc.body);
  return doc;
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
