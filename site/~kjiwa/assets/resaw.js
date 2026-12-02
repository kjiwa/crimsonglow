// Exact zero-waste resaw: the smallest boards n and pieces m with
//   n * stock = m * piece + (m - 1) * kerf
// in rational arithmetic, so 3/32 is never rounded to 0.09375 and back.

const FRACTION = /^(\d+)\/(\d+)$/;
const MIXED = /^(\d+)(?:-|\s+)(\d+)\/(\d+)$/;
const DECIMAL = /^(\d+)(?:\.(\d*))?$|^\.(\d+)$/;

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
  return [stock, piece, kerf].map((length) => length.value.num * (scale / length.value.den));
}

// Least m > 0 with (piece + kerf) * m = kerf (mod stock), or null.
function fewestPieces(stock, piece, kerf) {
  const step = piece + kerf;
  const divisor = gcd(step, stock);
  if (kerf % divisor !== 0n) return null;

  const modulus = stock / divisor;
  const inverse = modularInverse(step / divisor, modulus);
  return (((kerf / divisor) * inverse) % modulus) || modulus;
}

function boardsFor(stock, piece, kerf, pieces) {
  return ((piece + kerf) * pieces - kerf) / stock;
}

export function solve(stockLength, pieceLength, kerfLength) {
  const [stock, piece, kerf] = wholeNumbers(stockLength, pieceLength, kerfLength);
  const pieces = fewestPieces(stock, piece, kerf);
  if (pieces === null) return null;
  return { pieces, boards: boardsFor(stock, piece, kerf, pieces) };
}

export function formatLength({ value, style }) {
  if (style === "decimal") return formatDecimal(value);
  const whole = value.num / value.den;
  const remainder = value.num % value.den;
  if (remainder === 0n) return `${whole}`;
  return whole > 0n ? `${whole}-${remainder}/${value.den}` : `${remainder}/${value.den}`;
}

// Decimal inputs only ever scale by integers, so the denominator divides a power of ten.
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
