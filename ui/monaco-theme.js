/*
 * Monaco editor theme built from the M3 color roles in tokens.css, so the
 * editor follows the same palette as the rest of the page in light and dark.
 * Classic script. Exposes NT.ui.monacoTheme.
 */
(function (root) {
  "use strict";

  // Alpha suffixes for #RRGGBBAA
  const A = Object.freeze({ faint: "33", soft: "59", half: "80", strong: "99", clear: "00" });

  /**
   * @param {(role: string) => string} readRole returns "#rrggbb" for an M3 role name
   * @param {{ dark: boolean }} options
   */
  function monacoTheme(readRole, { dark }) {
    const role = (name) => {
      const value = String(readRole(name) || "").trim().toLowerCase();
      if (!/^#[0-9a-f]{6}$/.test(value)) {
        throw new Error(`--md-sys-color-${name} is not a #rrggbb color: "${value}"`);
      }
      return value;
    };
    const bare = (name) => role(name).slice(1);

    const c = {
      primary: role("primary"),
      secondary: role("secondary"),
      tertiary: role("tertiary"),
      error: role("error"),
      onSurface: role("on-surface"),
      onSurfaceVariant: role("on-surface-variant"),
      outlineVariant: role("outline-variant"),
      secondaryContainer: role("secondary-container"),
      primaryContainer: role("primary-container"),
      lowest: role("surface-container-lowest"),
      low: role("surface-container-low"),
      container: role("surface-container"),
    };

    const rules = [
      { token: "type.yaml", foreground: bare("primary"), fontStyle: "bold" },
      { token: "string.yaml", foreground: bare("on-surface") },
      { token: "string.invalid.yaml", foreground: bare("error") },
      ...["number", "number.float", "number.octal", "number.hex", "number.date"].map((token) => ({
        token: `${token}.yaml`,
        foreground: bare("secondary"),
      })),
      ...["keyword", "tag", "namespace", "meta.directive"].map((token) => ({
        token: `${token}.yaml`,
        foreground: bare("tertiary"),
      })),
      { token: "comment.yaml", foreground: bare("on-surface-variant"), fontStyle: "italic" },
      { token: "operators.yaml", foreground: bare("on-surface-variant") },
      { token: "delimiter.yaml", foreground: bare("on-surface-variant") },
    ];

    const colors = {
      "editor.background": c.lowest,
      "editor.foreground": c.onSurface,
      "editorGutter.background": c.lowest,
      "editorLineNumber.foreground": c.onSurfaceVariant,
      "editorLineNumber.activeForeground": c.primary,
      "editorCursor.foreground": c.primary,
      "editor.selectionBackground": c.secondaryContainer + A.strong,
      "editor.inactiveSelectionBackground": c.secondaryContainer + A.half,
      "editor.selectionHighlightBackground": c.secondaryContainer + A.half,
      "editor.wordHighlightBackground": c.secondaryContainer + A.soft,
      "editor.lineHighlightBackground": c.low,
      "editor.lineHighlightBorder": c.low + A.clear,
      "editorIndentGuide.background1": c.outlineVariant + A.half,
      "editorIndentGuide.activeBackground1": c.outlineVariant,
      "editorWhitespace.foreground": c.outlineVariant,
      "editorBracketMatch.background": c.primaryContainer + A.half,
      "editorBracketMatch.border": c.primary + A.half,
      "editorWidget.background": c.container,
      "editorWidget.border": c.outlineVariant,
      "editorWidget.foreground": c.onSurface,
      "editorSuggestWidget.background": c.container,
      "editorSuggestWidget.border": c.outlineVariant,
      "editorSuggestWidget.selectedBackground": c.secondaryContainer,
      "editorHoverWidget.background": c.container,
      "editorHoverWidget.border": c.outlineVariant,
      "editorError.foreground": c.error,
      "editorWarning.foreground": c.tertiary,
      "scrollbarSlider.background": c.onSurfaceVariant + A.faint,
      "scrollbarSlider.hoverBackground": c.onSurfaceVariant + A.soft,
      "scrollbarSlider.activeBackground": c.onSurfaceVariant + A.half,
      "editorOverviewRuler.border": c.lowest + A.clear,
      "editorOverviewRuler.errorForeground": c.error,
      "editorOverviewRuler.warningForeground": c.tertiary,
      "editor.findMatchBackground": c.primaryContainer,
      "editor.findMatchHighlightBackground": c.secondaryContainer + A.strong,
      "editor.findRangeHighlightBackground": c.low,
    };

    return { base: dark ? "vs-dark" : "vs", inherit: true, rules, colors };
  }

  const api = { monacoTheme };
  const NT = (root.NT = root.NT || {});
  NT.ui = Object.assign(NT.ui || {}, api);
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
