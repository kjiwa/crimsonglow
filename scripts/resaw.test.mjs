import assert from "node:assert/strict";
import test from "node:test";

import {
  cutStack,
  formatLength,
  formatPercent,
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

// Sawdust, offcut and waste compare as formatted text.
const formatted = (got) => ({
  ...got,
  sawdust: formatLength(got.sawdust),
  offcut: formatLength(got.offcut),
  waste: formatPercent(got.waste),
});
const answer = (stock, piece, kerf) =>
  formatted(solve(length(stock), length(piece), length(kerf)));
const stack = (stock, piece, kerf, boards) =>
  formatted(cutStack(length(stock), length(piece), length(kerf), boards));

test("two-by-four resawn to three-quarter stock", () => {
  const expected = {
    "1/16": [7n, 13n, 12n, "3/4", "7.1%"],
    "3/32": [5n, 9n, 8n, "3/4", "10%"],
    "1/8": [4n, 7n, 6n, "3/4", "12.5%"],
    0: [1n, 2n, 1n, "0", "0%"],
  };
  for (const [kerf, [boards, pieces, cuts, sawdust, waste]] of Object.entries(expected)) {
    const expectedAnswer = { boards, pieces, cuts, sawdust, offcut: "0", waste };
    assert.deepEqual(answer("1-1/2", "3/4", kerf), expectedAnswer, kerf);
  }
});

test("takes one more cut when the kerf cannot be absorbed", () => {
  const expected = { boards: 1n, pieces: 2n, cuts: 2n, sawdust: "1/4", offcut: "0" };
  assert.deepEqual(answer("3/4", "1/4", "1/8"), { ...expected, waste: "33.3%" });
});

test("the same answer in decimals and in millimetres", () => {
  const inches = { boards: 5n, pieces: 9n, cuts: 8n, sawdust: "0.75", offcut: "0" };
  assert.deepEqual(answer("1.5", "0.75", "0.09375"), { ...inches, waste: "10%" });
  const millimetres = { boards: 11n, pieces: 20n, cuts: 19n, sawdust: "38", offcut: "0" };
  assert.deepEqual(answer("38", "19", "2"), { ...millimetres, waste: "9.1%" });
});

test("a stack of a chosen size reports what is left over", () => {
  const cases = [
    ["1-1/2", 1n, { pieces: 1n, cuts: 1n, sawdust: "3/32", offcut: "21/32", waste: "50%" }],
    ["1-1/2", 2n, { pieces: 3n, cuts: 3n, sawdust: "9/32", offcut: "15/32", waste: "25%" }],
    ["1/2", 1n, { pieces: 0n, cuts: 0n, sawdust: "0", offcut: "1/2", waste: "100%" }],
  ];
  for (const [stock, boards, expected] of cases) {
    assert.deepEqual(stack(stock, "3/4", "3/32", boards), { boards, ...expected }, `${boards}`);
  }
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

test("formats a share as a percent, and a tiny one stays nonzero", () => {
  assert.equal(formatPercent({ num: 1n, den: 3n }), "33.3%");
  assert.equal(formatPercent({ num: 1n, den: 25000n }), "0.004%");
  assert.equal(formatPercent({ num: 0n, den: 1n }), "0%");
  assert.equal(formatPercent({ num: 1n, den: 1n }), "100%");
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

// Every length as a whole number of one common unit.
function scaled(...lengths) {
  const common = lengths.reduce((product, x) => product * x.value.den, 1n);
  return lengths.map((x) => x.value.num * (common / x.value.den));
}

// The least excess over every stack up to a bound, and the least boards reaching it.
function bruteForce(t, d, k, bound) {
  let best = null;
  for (let boards = 1n; boards <= bound; boards++) {
    const pieces = (boards * t + k) / (d + k);
    if (pieces < 1n) continue;
    const excess = boards * t + k - pieces * (d + k);
    if (!best || excess < best.excess) best = { boards, pieces, excess };
  }
  return best;
}

// A chosen stack is fully accounted for, and holds as many pieces as fit.
function assertStack(stock, piece, kerf, boards) {
  const got = cutStack(stock, piece, kerf, boards);
  const [t, d, k, sawdust, offcut] = scaled(stock, piece, kerf, got.sawdust, got.offcut);
  const height = boards * t;
  assert.equal(got.pieces * d + sawdust + offcut, height);
  assert.equal(got.waste.num * height, (sawdust + offcut) * got.waste.den);
  assert.ok(offcut < d, `offcut ${offcut}, piece ${d}`);
  const needed = (pieces) => pieces * d + (pieces - 1n) * k;
  if (got.pieces > 0n) assert.ok(needed(got.pieces) <= height, `${got.pieces} do not fit`);
  assert.ok(needed(got.pieces + 1n) > height, `more than ${got.pieces} fit`);
}

// Excesses recur every (piece + kerf) / g boards, which the bound covers for these denominators.
test("answers satisfy the equation, leave the least excess and are least", () => {
  const next = random(20261201);
  const denominators = [1, 2, 3, 4, 8, 16, 32, 64];
  const pick = () => {
    const den = denominators[next(denominators.length)];
    return length(`${next(7 * den)}/${den}`);
  };

  let exact = 0;
  let wasteful = 0;
  for (let i = 0; i < 400; i++) {
    const [stock, piece, kerf] = [pick(), pick(), pick()];
    if (!isPositive(stock) || !isPositive(piece)) continue;

    const got = solve(stock, piece, kerf);
    assert.equal(got.offcut.value.num, 0n);
    assertStack(stock, piece, kerf, BigInt(next(20) + 1));
    const [t, d, k, sawdust] = scaled(stock, piece, kerf, got.sawdust);
    assert.equal(got.boards * t, got.pieces * d + sawdust);
    const excess = sawdust - (got.pieces - 1n) * k;
    assert.ok(excess >= 0n && excess <= k, `excess ${excess}, kerf ${k}`);
    assert.equal(got.cuts, excess > 0n ? got.pieces : got.pieces - 1n);
    assert.deepEqual(
      { boards: got.boards, pieces: got.pieces, excess },
      bruteForce(t, d, k, 3000n),
    );
    if (excess === 0n) exact++;
    else wasteful++;
  }
  assert.ok(exact > 20 && wasteful > 20, `exact ${exact}, wasteful ${wasteful}`);
});

test("every sawdust length formats to its exact value, whatever styles are mixed", () => {
  const inputs = ["1/3", "2/7", "1-1/2", "0.1", "0.5", "1.5"];
  for (const stock of inputs) {
    for (const piece of inputs) {
      for (const kerf of inputs) {
        const { sawdust } = solve(length(stock), length(piece), length(kerf));
        const text = formatLength(sawdust);
        assert.deepEqual(length(text).value, sawdust.value, `${stock}, ${piece}, ${kerf}: ${text}`);
      }
    }
  }
});
