import assert from "node:assert/strict";
import test from "node:test";

import {
  formatLength,
  isPositive,
  multiply,
  parseLength,
  parseLengths,
  solve,
} from "../site/~kjiwa/assets/resaw.js";

const length = (text) => {
  const parsed = parseLength(text);
  assert.ok(parsed, `${text} should parse`);
  return parsed;
};

test("parses fractions, mixed numbers and decimals to reduced rationals", () => {
  const cases = {
    "3/32": [3n, 32n, "fraction"],
    "1-1/2": [3n, 2n, "fraction"],
    "1 1/2": [3n, 2n, "fraction"],
    '3/4"': [3n, 4n, "fraction"],
    "2/4": [1n, 2n, "fraction"],
    "1.5": [3n, 2n, "decimal"],
    ".75": [3n, 4n, "decimal"],
    "38": [38n, 1n, "decimal"],
    "0": [0n, 1n, "decimal"],
  };
  for (const [text, [num, den, style]] of Object.entries(cases)) {
    const { value, style: got } = length(text);
    assert.deepEqual([value.num, value.den, got], [num, den, style], text);
  }
});

test("rejects text that is not a length", () => {
  for (const text of ["", "abc", "-1", "1/0", "1-1/0", "1..5", "1/2/3", "3/", "1,5"]) {
    assert.equal(parseLength(text), null, text);
  }
});

test("parses a comma-separated list and names the first bad entry", () => {
  const { lengths } = parseLengths("1/16, 3/32 ,, 1/8");
  assert.deepEqual(
    lengths.map((entry) => entry.text),
    ["1/16", "3/32", "1/8"],
  );
  assert.deepEqual(parseLengths("1/16, abc, def"), { invalid: "abc" });
  assert.deepEqual(parseLengths(" , "), { lengths: [] });
});

test("two-by-four resawn to three-quarter stock", () => {
  const expected = { "1/16": [7n, 13n], "3/32": [5n, 9n], "1/8": [4n, 7n], 0: [1n, 2n] };
  for (const [kerf, [boards, pieces]] of Object.entries(expected)) {
    assert.deepEqual(solve(length("1-1/2"), length("3/4"), length(kerf)), { boards, pieces }, kerf);
  }
});

test("reports no solution when the kerf cannot be absorbed", () => {
  assert.equal(solve(length("3/4"), length("1/4"), length("1/8")), null);
});

test("the same answer in decimals and in millimetres", () => {
  assert.deepEqual(solve(length("1.5"), length("0.75"), length("0.09375")), {
    boards: 5n,
    pieces: 9n,
  });
  assert.deepEqual(solve(length("38"), length("19"), length("2")), { boards: 11n, pieces: 20n });
});

test("formats in the style of the input", () => {
  assert.equal(formatLength(multiply(length("1-1/2"), 5n)), "7-1/2");
  assert.equal(formatLength(multiply(length("1-1/2"), 4n)), "6");
  assert.equal(formatLength(multiply(length("1/16"), 12n)), "3/4");
  assert.equal(formatLength(multiply(length("3/32"), 0n)), "0");
  assert.equal(formatLength(multiply(length("1.5"), 5n)), "7.5");
  assert.equal(formatLength(multiply(length("0.09375"), 8n)), "0.75");
  assert.equal(formatLength(multiply(length("3"), 6n)), "18");
  assert.equal(formatLength(length("0.05")), "0.05");
});

test("positivity", () => {
  assert.equal(isPositive(length("0")), false);
  assert.equal(isPositive(length("1/64")), true);
});

// A seeded generator keeps the property run reproducible.
function random(seed) {
  let state = seed;
  return (below) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
}

function scaled(stock, piece, kerf) {
  const common = stock.value.den * piece.value.den * kerf.value.den;
  const integer = (x) => x.value.num * (common / x.value.den);
  return [integer(stock), integer(piece), integer(kerf)];
}

function exact(stock, piece, kerf, boards, pieces) {
  const [t, d, k] = scaled(stock, piece, kerf);
  return boards * t === pieces * d + (pieces - 1n) * k;
}

// The least pieces, up to a bound, whose total is a whole number of boards.
function bruteForce(stock, piece, kerf, bound) {
  const [t, d, k] = scaled(stock, piece, kerf);
  for (let pieces = 1n; pieces <= bound; pieces++) {
    const total = pieces * d + (pieces - 1n) * k;
    if (total % t === 0n && total >= t) return { boards: total / t, pieces };
  }
  return null;
}

test("answers satisfy the equation, are least, and null means none exists", () => {
  const next = random(20261201);
  const denominators = [1, 2, 3, 4, 8, 16, 32, 64];
  const pick = () => {
    const den = denominators[next(denominators.length)];
    return length(`${next(7 * den)}/${den}`);
  };

  let solved = 0;
  let unsolved = 0;
  for (let i = 0; i < 400; i++) {
    const [stock, piece, kerf] = [pick(), pick(), pick()];
    if (!isPositive(stock) || !isPositive(piece)) continue;

    const smallest = bruteForce(stock, piece, kerf, 4000n);

    const got = solve(stock, piece, kerf);
    if (got === null) {
      assert.equal(smallest, null);
      unsolved++;
    } else {
      assert.ok(exact(stock, piece, kerf, got.boards, got.pieces));
      assert.ok(got.boards >= 1n && got.pieces >= 1n);
      if (got.pieces <= 4000n) assert.deepEqual(got, smallest);
      solved++;
    }
  }
  assert.ok(solved > 20 && unsolved > 20, `solved ${solved}, unsolved ${unsolved}`);
});
