import { formatLength, isPositive, multiply, parseLength, parseLengths, solve } from "./resaw.js";

const form = document.getElementById("resaw");
const results = document.getElementById("results");
const COLUMNS = 6;

const fields = Object.fromEntries(
  ["stock", "piece", "kerfs"].map((name) => {
    const input = document.getElementById(name);
    const note = document.getElementById(`${name}-note`);
    return [name, { input, note, hint: note.textContent }];
  }),
);

function notLength(text) {
  return `"${text}" is not a length. Use a fraction such as 3/4 or a decimal such as 0.75.`;
}

function readThickness(field) {
  const text = field.input.value.trim();
  if (text === "") return { error: "Enter a thickness." };
  const length = parseLength(text);
  if (!length) return { error: notLength(text) };
  if (!isPositive(length)) return { error: "Must be greater than zero." };
  return { length };
}

function readKerfs(field) {
  const { lengths, invalid } = parseLengths(field.input.value);
  if (invalid !== undefined) return { error: notLength(invalid) };
  if (lengths.length === 0) return { error: "Enter at least one kerf." };
  return { lengths };
}

function show(field, error) {
  if (error) field.input.setAttribute("aria-invalid", "true");
  else field.input.removeAttribute("aria-invalid");
  const text = error ?? field.hint;
  if (field.note.textContent !== text) field.note.textContent = text;
}

function cell(tag, text, colSpan) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (colSpan) node.colSpan = colSpan;
  return node;
}

function row(...cells) {
  const tr = document.createElement("tr");
  tr.append(...cells);
  return tr;
}

function resultRow(stock, piece, kerf) {
  const label = cell("th", kerf.text);
  label.scope = "row";
  const answer = solve(stock, piece, kerf);
  return row(
    label,
    cell("td", answer.boards.toString()),
    cell("td", formatLength(multiply(stock, answer.boards))),
    cell("td", answer.pieces.toString()),
    cell("td", answer.cuts.toString()),
    cell("td", formatLength(answer.sawdust)),
  );
}

function update() {
  const stock = readThickness(fields.stock);
  const piece = readThickness(fields.piece);
  const kerfs = readKerfs(fields.kerfs);
  show(fields.stock, stock.error);
  show(fields.piece, piece.error);
  show(fields.kerfs, kerfs.error);

  if (stock.error || piece.error || kerfs.error) {
    results.replaceChildren(row(cell("td", "Fix the fields above to see results.", COLUMNS)));
    return;
  }
  results.replaceChildren(
    ...kerfs.lengths.map((kerf) => resultRow(stock.length, piece.length, kerf)),
  );
}

form.addEventListener("input", update);
update();
