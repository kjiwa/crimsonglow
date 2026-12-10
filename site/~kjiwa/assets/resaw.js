// Resaw: what a stack of n boards yields in m pieces,
//   n * stock = m * piece + sawdust + offcut
// the share of the stack that is waste (sawdust and offcut), and the smallest n
// with the least excess, which leaves no offcut. All are in rational arithmetic,
// so 3/32 is never rounded to 0.09375 and back.

const FRACTION = /^(\d+)\/(\d+)$/;
const MIXED = /^(\d+)(?:-|\s+)(\d+)\/(\d+)$/;
const DECIMAL = /^(\d+)(?:\.(\d*))?$|^\.(\d+)$/;
// Significant digits keep a tiny share from showing as 0%.
const PERCENT = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
  maximumSignificantDigits: 2,
  roundingPriority: "morePrecision",
});

function gcd(a, b) {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function lcm(a, b) {
  return (a / gcd(a, b)) * b;
}

function rational(num, den) {
  const g = gcd(num, den);
  return { num: num / g, den: den / g };
}

function modularInverse(a, modulus) {
  let [remainder, divisor] = [a % modulus, modulus];
  let [coefficient, previous] = [1n, 0n];
  while (divisor !== 0n) {
    const quotient = remainder / divisor;
    [remainder, divisor] = [divisor, remainder - quotient * divisor];
    [coefficient, previous] = [previous, coefficient - quotient * previous];
  }
  return ((coefficient % modulus) + modulus) % modulus;
}

export function parseLength(text) {
  const s = text.trim().replace(/"$/, "").trim();
  let match = s.match(FRACTION);
  if (match) {
    const den = BigInt(match[2]);
    return den === 0n ? null : { value: rational(BigInt(match[1]), den), style: "fraction" };
  }
  match = s.match(MIXED);
  if (match) {
    const den = BigInt(match[3]);
    if (den === 0n) return null;
    return {
      value: rational(BigInt(match[1]) * den + BigInt(match[2]), den),
      style: "fraction",
    };
  }
  match = s.match(DECIMAL);
  if (match) {
    const digits = match[2] ?? match[3] ?? "";
    const whole = match[1] ?? "0";
    return {
      value: rational(BigInt(whole + digits), 10n ** BigInt(digits.length)),
      style: "decimal",
    };
  }
  return null;
}

// Comma-separated lengths: { lengths: [{ text, value, style }] } or { invalid: entry }.
export function parseLengths(text) {
  const lengths = [];
  for (const entry of text.split(",")) {
    const trimmed = entry.trim();
    if (trimmed === "") continue;
    const length = parseLength(trimmed);
    if (!length) return { invalid: trimmed };
    lengths.push({ text: trimmed, ...length });
  }
  return { lengths };
}

export function isPositive(length) {
  return length.value.num > 0n;
}

export function multiply(length, count) {
  return { ...length, value: rational(length.value.num * count, length.value.den) };
}

function wholeNumbers(stock, piece, kerf) {
  const scale = lcm(lcm(stock.value.den, piece.value.den), kerf.value.den);
  const whole = (length) => length.value.num * (scale / length.value.den);
  return [whole(stock), whole(piece), whole(kerf), scale];
}

// Least m > 0 with (piece + kerf) * m = kerf - excess (mod stock), for the least excess.
function fewestPieces(stock, piece, kerf) {
  const step = piece + kerf;
  const divisor = gcd(step, stock);
  const excess = kerf % divisor;
  const modulus = stock / divisor;
  const inverse = modularInverse(step / divisor, modulus);
  const residue = (((kerf - excess) / divisor) * inverse) % modulus;
  return { pieces: residue || modulus, excess };
}

function boardsFor(stock, piece, kerf, pieces, excess) {
  return ((piece + kerf) * pieces - kerf + excess) / stock;
}

// What is left after the last whole piece takes one more cut, and any of it past the kerf is offcut.
function sawStack(height, piece, kerf) {
  const pieces = (height + kerf) / (piece + kerf);
  if (pieces === 0n) return { pieces, cuts: 0n, sawdust: 0n, offcut: height };
  const left = height - pieces * piece - (pieces - 1n) * kerf;
  const lastKerf = left < kerf ? left : kerf;
  return {
    pieces,
    cuts: left === 0n ? pieces - 1n : pieces,
    sawdust: (pieces - 1n) * kerf + lastKerf,
    offcut: left - lastKerf,
  };
}

export function cutStack(stockLength, pieceLength, kerfLength, boards) {
  const [stock, piece, kerf, scale] = wholeNumbers(stockLength, pieceLength, kerfLength);
  const height = boards * stock;
  const { pieces, cuts, sawdust, offcut } = sawStack(height, piece, kerf);
  return {
    boards,
    pieces,
    cuts,
    sawdust: { value: rational(sawdust, scale), style: kerfLength.style },
    offcut: { value: rational(offcut, scale), style: stockLength.style },
    waste: rational(sawdust + offcut, height),
  };
}

export function solve(stockLength, pieceLength, kerfLength) {
  const [stock, piece, kerf] = wholeNumbers(stockLength, pieceLength, kerfLength);
  const { pieces, excess } = fewestPieces(stock, piece, kerf);
  const boards = boardsFor(stock, piece, kerf, pieces, excess);
  return cutStack(stockLength, pieceLength, kerfLength, boards);
}

// A decimal expansion ends only when the denominator's prime factors are 2 and 5.
function terminates(den) {
  for (const factor of [2n, 5n]) {
    while (den % factor === 0n) den /= factor;
  }
  return den === 1n;
}

// Sawdust and offcut take an input's style but not always a denominator a decimal can write.
export function formatLength({ value, style }) {
  if (style === "decimal" && terminates(value.den)) return formatDecimal(value);
  const whole = value.num / value.den;
  const remainder = value.num % value.den;
  if (remainder === 0n) return `${whole}`;
  return whole > 0n ? `${whole}-${remainder}/${value.den}` : `${remainder}/${value.den}`;
}

export function formatPercent({ num, den }) {
  return PERCENT.format(Number(num) / Number(den));
}

function formatDecimal({ num, den }) {
  let scale = 1n;
  let places = 0;
  while (scale % den !== 0n) {
    scale *= 10n;
    places += 1;
  }
  const digits = (num * (scale / den)).toString().padStart(places + 1, "0");
  if (places === 0) return digits;
  return `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}
