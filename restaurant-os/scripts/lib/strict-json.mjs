const MAX_JSON_DEPTH = 128;
const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/uy;

/**
 * Parses JSON only after a bounded lexical walk proves that every object key
 * is unique. Native JSON.parse silently keeps the last duplicate, which can
 * hide a secret or replace a signed field before schema validation.
 */
export function parseStrictJson(text) {
  if (typeof text !== "string") fail();
  let cursor = 0;

  function whitespace() {
    while (
      text[cursor] === " " ||
      text[cursor] === "\t" ||
      text[cursor] === "\r" ||
      text[cursor] === "\n"
    ) {
      cursor += 1;
    }
  }

  function value(depth) {
    if (depth > MAX_JSON_DEPTH) fail();
    whitespace();
    const token = text[cursor];
    if (token === "{") return object(depth + 1);
    if (token === "[") return array(depth + 1);
    if (token === '"') {
      string();
      return;
    }
    if (token === "t") return literal("true");
    if (token === "f") return literal("false");
    if (token === "n") return literal("null");
    NUMBER.lastIndex = cursor;
    const match = NUMBER.exec(text);
    if (match === null) fail();
    cursor = NUMBER.lastIndex;
  }

  function object(depth) {
    cursor += 1;
    whitespace();
    const keys = new Set();
    if (text[cursor] === "}") {
      cursor += 1;
      return;
    }
    while (cursor < text.length) {
      whitespace();
      if (text[cursor] !== '"') fail();
      const key = string();
      if (keys.has(key)) duplicate();
      keys.add(key);
      whitespace();
      if (text[cursor] !== ":") fail();
      cursor += 1;
      value(depth);
      whitespace();
      if (text[cursor] === "}") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") fail();
      cursor += 1;
    }
    fail();
  }

  function array(depth) {
    cursor += 1;
    whitespace();
    if (text[cursor] === "]") {
      cursor += 1;
      return;
    }
    while (cursor < text.length) {
      value(depth);
      whitespace();
      if (text[cursor] === "]") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") fail();
      cursor += 1;
    }
    fail();
  }

  function string() {
    const start = cursor;
    cursor += 1;
    while (cursor < text.length) {
      const code = text.charCodeAt(cursor);
      if (code === 0x22) {
        cursor += 1;
        try {
          return JSON.parse(text.slice(start, cursor));
        } catch {
          fail();
        }
      }
      if (code < 0x20) fail();
      if (code === 0x5c) {
        cursor += 1;
        const escape = text[cursor];
        if ('"\\/bfnrt'.includes(escape)) {
          cursor += 1;
          continue;
        }
        if (
          escape !== "u" ||
          !/^[0-9a-fA-F]{4}$/u.test(text.slice(cursor + 1, cursor + 5))
        ) {
          fail();
        }
        cursor += 5;
        continue;
      }
      cursor += 1;
    }
    fail();
  }

  function literal(expected) {
    if (text.slice(cursor, cursor + expected.length) !== expected) fail();
    cursor += expected.length;
  }

  whitespace();
  value(0);
  whitespace();
  if (cursor !== text.length) fail();
  try {
    return JSON.parse(text);
  } catch {
    fail();
  }
}

function fail() {
  const error = new SyntaxError("STRICT_JSON_INVALID");
  error.code = "STRICT_JSON_INVALID";
  throw error;
}

function duplicate() {
  const error = new SyntaxError("STRICT_JSON_DUPLICATE_KEY");
  error.code = "STRICT_JSON_DUPLICATE_KEY";
  throw error;
}
