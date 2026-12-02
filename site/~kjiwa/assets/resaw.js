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

function inverse(a, modulus) {
  let [r0, r1] = [a % modulus, modulus];
  let [s0, s1] = [1n, 0n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  return ((s0 % modulus) + modulus) % modulus;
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

// (piece + kerf) * m - stock * n = kerf, over integers; the least m gives the least n.
export function solve(stock, piece, kerf) {
  const scale = lcm(lcm(stock.value.den, piece.value.den), kerf.value.den);
  const integer = (length) => length.value.num * (scale / length.value.den);
  const [t, d, k] = [integer(stock), integer(piece), integer(kerf)];
  const s = d + k;
  const g = gcd(s, t);
  if (k % g !== 0n) return null;

  const modulus = t / g;
  const residue = (((k / g) * inverse(s / g, modulus)) % modulus) || modulus;
  return { pieces: residue, boards: (s * residue - k) / t };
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
