/*
 * js-yaml's error messages (error.reason), told to the writer in their own
 * language. This file only knows js-yaml's English wording and which message
 * key it stands for; the words themselves are in the language files
 * (locales/*.js, keys "yamlError.*"), worded for someone writing notes rather
 * than someone who knows the YAML spec: the errors a writer actually hits
 * (indentation, a missing ":", text lines left bare, a duplicated key, an
 * unclosed quote, a tab) say what to do about it.
 * A message not in the table comes back unchanged, so nothing is lost when
 * js-yaml adds one.
 * Classic script, after lib/i18n.js. Exposes NT.yamlErrors.{translate, keyOf, problemFrom}.
 */
(function (root) {
  "use strict";

  const NT = (root.NT = root.NT || {});
  const i18n = NT.i18n || (typeof module === "object" && module.exports ? require("./i18n.js") : null);

  // js-yaml message → language file key (yamlError.<key>)
  const EXACT = {
    "bad indentation of a mapping entry": "badIndentationMappingEntry",
    "bad indentation of a sequence entry": "badIndentationSequenceEntry",
    "deficient indentation": "deficientIndentation",
    "end of the stream or a document separator is expected": "endStreamOrDocumentSeparatorExpected",
    "can not read a block mapping entry; a multiline key may not be an implicit key": "canReadBlockMappingEntryMultilineKey",
    "can not read an implicit mapping pair; a colon is missed": "canReadImplicitMappingPairColonMissed",
    "a whitespace character is expected after the key-value separator within a block mapping": "whitespaceCharacterExpectedAfterKeyValueSeparator",
    "incomplete explicit mapping pair; a key node is missed; or followed by a non-tabulated empty line": "incompleteExplicitMappingPairKeyNodeMissed",
    "duplicated mapping key": "duplicatedMappingKey",
    "tab characters must not be used in indentation": "tabCharactersUsedIndentation",
    "unexpected end of the stream within a double quoted scalar": "unexpectedEndStreamWithinDoubleQuotedScalar",
    "unexpected end of the document within a double quoted scalar": "unexpectedEndStreamWithinDoubleQuotedScalar",
    "unexpected end of the stream within a single quoted scalar": "unexpectedEndStreamWithinSingleQuotedScalar",
    "unexpected end of the document within a single quoted scalar": "unexpectedEndStreamWithinSingleQuotedScalar",
    "unexpected end of the stream within a flow collection": "unexpectedEndStreamWithinFlowCollection",
    "missed comma between flow collection entries": "missedCommaBetweenFlowCollectionEntries",
    "expected the node content, but found ','": "expectedNodeContentButFound",
    "unknown escape sequence": "unknownEscapeSequence",
    "expected hexadecimal character": "expectedHexadecimalCharacter",
    "expected valid JSON character": "expectedValidJsonCharacter",
    "a line break is expected": "lineBreakExpected",
    "the stream contains non-printable characters": "streamContainsNonPrintableCharacters",
    "null byte is not allowed in input": "nullByteAllowedInput",
    "non-ASCII line breaks are interpreted as content": "nonAsciiLineBreaksAreInterpretedAs",
    "bad explicit indentation width of a block scalar; it cannot be less than one": "badExplicitIndentationWidthBlockScalarIt",
    "repeat of a chomping mode identifier": "repeatChompingModeIdentifier",
    "repeat of an indentation width identifier": "repeatIndentationWidthIdentifier",
    "alias node should not have any properties": "aliasNodeShouldHaveAnyProperties",
    "name of an alias node must contain at least one character": "nameAliasNodeContainAtLeastOne",
    "name of an anchor node must contain at least one character": "nameAnchorNodeContainAtLeastOne",
    "duplication of an anchor property": "duplicationAnchorProperty",
    "cannot merge mappings; the provided source object is unacceptable": "cannotMergeMappingsProvidedSourceObjectUnacceptable",
    "nested arrays are not supported inside keys": "nestedArraysAreSupportedInsideKeys",
    "unexpected end of the stream within a verbatim tag": "unexpectedEndStreamWithinVerbatimTag",
    "duplication of a tag property": "duplicationTagProperty",
    "named tag handle cannot contain such characters": "namedTagHandleCannotContainSuchCharacters",
    "tag suffix cannot contain exclamation marks": "tagSuffixCannotContainExclamationMarks",
    "tag suffix cannot contain flow indicator characters": "tagSuffixCannotContainFlowIndicatorCharacters",
    "directive name must not be less than one character in length": "directiveNameLessThanOneCharacterLength",
    "directives end mark is expected": "directivesEndMarkExpected",
    "duplication of %YAML directive": "duplicationYamlDirective",
    "YAML directive accepts exactly one argument": "yamlDirectiveAcceptsExactlyOneArgument",
    "ill-formed argument of the YAML directive": "illFormedArgumentYamlDirective",
    "unacceptable YAML version of the document": "unacceptableYamlVersionDocument",
    "unsupported YAML version of the document": "unsupportedYamlVersionDocument",
    "TAG directive accepts exactly two arguments": "tagDirectiveAcceptsExactlyTwoArguments",
    "ill-formed tag handle (first argument) of the TAG directive": "illFormedTagHandleFirstArgumentTag",
    "ill-formed tag prefix (second argument) of the TAG directive": "illFormedTagPrefixSecondArgumentTag",
  };

  // Messages with a name and the like after them: [start of the js-yaml message, key]. The rest goes into {detail}
  const PREFIX = [
    ["tag name cannot contain such characters: ", "tagNameCannotContainSuchCharacters"],
    ["tag name is malformed: ", "tagNameMalformed"],
    ["tag prefix is malformed: ", "tagPrefixMalformed"],
    ["unacceptable node kind for !<", "unacceptableNodeKindFor"],
    ["cannot resolve a node with !<", "cannotResolveNode"],
    ["unknown tag !<", "unknownTag"],
    ["unidentified alias ", "unidentifiedAlias"],
    ["undeclared tag handle ", "undeclaredTagHandle"],
    ["there is a previously declared suffix for ", "therePreviouslyDeclaredSuffixFor"],
    ["unknown document directive ", "unknownDocumentDirective"],
  ];

  // { key, detail } for a js-yaml message, or null when it is not one we know
  function keyOf(reason) {
    const text = String(reason ?? "");
    if (Object.prototype.hasOwnProperty.call(EXACT, text)) return { key: `yamlError.${EXACT[text]}`, detail: "" };
    for (const [english, key] of PREFIX) {
      if (text.startsWith(english)) return { key: `yamlError.${key}`, detail: text.slice(english.length) };
    }
    return null;
  }

  function translate(reason) {
    const text = String(reason ?? "");
    if (!text.trim()) return i18n.t("yamlError.unknown");
    const found = keyOf(text);
    return found ? i18n.t(found.key, { detail: found.detail }) : text;
  }

  function safeNumber(value, fallback) {
    return Number.isFinite(value) ? value : fallback;
  }

  // Turn a js-yaml error into a 1-based position clamped to the editor.
  // lineMaxColumn(line) is that line's maximum column (Monaco's getLineMaxColumn)
  function problemFrom(error, { lineCount, lineMaxColumn }) {
    const mark = error?.mark;
    const line = Math.min(Math.max(safeNumber(mark?.line, 0) + 1, 1), lineCount);
    const maxColumn = lineMaxColumn(line);
    const column = Math.min(Math.max(safeNumber(mark?.column, 0) + 1, 1), maxColumn);
    const endColumn = Math.min(maxColumn, column + 1);
    const message = translate(String(error?.reason || error?.message || "").split("\n")[0]).slice(0, 200);
    return { line, column, endColumn, message };
  }

  const api = { translate, keyOf, problemFrom };
  NT.yamlErrors = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
