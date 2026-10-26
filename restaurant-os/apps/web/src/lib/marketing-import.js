import { marketingImportCopy as copy } from "../i18n/marketing-import-copy.js";
import { MAX_PUBLIC_ORDER_CENTS } from "@restaurant-os/money-core";
/** Bounded, deliberately conservative input parsing. No catalog writes here. */
export const IMPORT_LIMITS = Object.freeze({
  textBytes: 131072,
  items: 100,
  batch: 30,
  name: 180,
  description: 1000,
  category: 120,
});

export function importNameKey(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function unsafeImportText(value) {
  return (
    /^[\s\uFEFF]*['"]?[=+@-]/u.test(value) ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value)
  );
}

export function parseImportPrice(value) {
  const raw = String(value ?? "")
    .trim()
    .replace(/^R\$\s*/i, "");
  let decimal = raw;
  if (/^\d{1,3}(?:\.\d{3})+,\d{2}$/.test(raw))
    decimal = raw.replaceAll(".", "").replace(",", ".");
  else if (/^\d+[,\.]\d{2}$/.test(raw)) decimal = raw.replace(",", ".");
  else if (!/^\d+$/.test(raw)) return null;
  const [whole, fraction = "00"] = decimal.split(".");
  const cents = Number(whole) * 100 + Number(fraction);
  return Number.isSafeInteger(cents) &&
    cents > 0 &&
    cents <= MAX_PUBLIC_ORDER_CENTS
    ? cents
    : null;
}

function csvCells(text, delimiter) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  const pushCell = () => {
    row.push(cell.trim());
    cell = "";
    closed = false;
  };
  const pushRow = () => {
    pushCell();
    if (row.some(Boolean)) rows.push(row);
    row = [];
    if (rows.length > IMPORT_LIMITS.items + 1) throw new Error(copy("text52"));
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else cell += char;
    } else if (char === '"') {
      if (cell.trim() || closed) throw new Error(copy("text53"));
      quoted = true;
    } else if (char === delimiter) pushCell();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      pushRow();
    } else if (closed && char.trim()) throw new Error(copy("text54"));
    else cell += char;
    if (row.length > 4 || cell.length > IMPORT_LIMITS.description + 100)
      throw new Error(copy("text55"));
  }
  if (quoted) throw new Error(copy("text56"));
  if (cell || row.length) pushRow();
  return rows;
}

const aliases = {
  name: "name",
  product: "name",
  price: "price",
  category: "category",
  description: "description",
  nome: "name",
  produto: "name",
  item: "name",
  preco: "price",
  valor: "price",
  categoria: "category",
  descricao: "description",
};

export function parseMenuImport(input) {
  if (
    typeof input !== "string" ||
    new TextEncoder().encode(input).length > IMPORT_LIMITS.textBytes
  )
    throw new Error(copy("text57"));
  const text = input.replace(/^\uFEFF/, "").trim();
  if (!text) throw new Error(copy("text58"));
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delimiter =
    [";", "\t", "|"].find((candidate) => firstLine.includes(candidate)) ??
    (/(?:nome|produto|item|name|product)\s*,/i.test(firstLine) ? "," : null);
  let rows;
  if (delimiter) {
    const cells = csvCells(text, delimiter);
    const header = cells[0].map((cell) => aliases[importNameKey(cell)]);
    const hasHeader = header.includes("name") && header.includes("price");
    if (
      hasHeader &&
      (header.some((key) => !key) || new Set(header).size !== header.length)
    )
      throw new Error(copy("text59"));
    const columns = hasHeader
      ? header
      : ["name", "price", "category", "description"];
    rows = cells.slice(hasHeader ? 1 : 0).map((cellsInRow) => {
      if (cellsInRow.length < 2 || cellsInRow.length > columns.length)
        throw new Error(copy("text60"));
      return Object.fromEntries(
        columns.map((key, index) => [key, cellsInRow[index] ?? ""]),
      );
    });
  } else {
    rows = text
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => {
        const match = line
          .trim()
          .match(/^(.+?)\s+(?:R\$\s*)?(\d+(?:\.\d{3})*[,\.]\d{2})\s*$/i);
        const ambiguous = /a partir|\d+[,.]\d{2}.*\d+[,.]\d{2}/i.test(line);
        return {
          name:
            match && !ambiguous
              ? match[1].replace(/\s+[–—-]\s*$/, "").trim()
              : line.trim(),
          price: match && !ambiguous ? match[2] : "",
          category: "",
          description: "",
        };
      });
  }
  if (!rows.length || rows.length > IMPORT_LIMITS.items)
    throw new Error(copy("text61"));
  return rows.map((row, index) => ({
    id: `row-${index}`,
    name: row.name ?? "",
    price: row.price ?? "",
    category: row.category ?? "",
    description: row.description ?? "",
    selected: index < IMPORT_LIMITS.batch,
    reviewed: false,
  }));
}

export function validateImportRow(row, catalog, rows) {
  const errors = [];
  if (row.name.trim().length < 2 || row.name.length > IMPORT_LIMITS.name)
    errors.push(copy("text62"));
  if (row.description.length > IMPORT_LIMITS.description)
    errors.push(copy("text63"));
  if (row.category.length > IMPORT_LIMITS.category) errors.push(copy("text64"));
  if (
    [row.name, row.price, row.category, row.description].some(unsafeImportText)
  )
    errors.push(copy("text65"));
  if (parseImportPrice(row.price) === null) errors.push(copy("text66"));
  const key = importNameKey(row.name);
  if (key && catalog.some((product) => importNameKey(product.name) === key))
    errors.push(copy("text67"));
  if (
    key &&
    rows.some(
      (other) =>
        other.id !== row.id &&
        other.selected &&
        importNameKey(other.name) === key,
    )
  )
    errors.push(copy("text68"));
  return errors;
}

export function buildImportPayload(row, categories) {
  const priceCents = parseImportPrice(row.price);
  if (priceCents === null) throw new Error(copy("text69"));
  const category = row.category.trim()
    ? categories.find(
        (item) => importNameKey(item.name) === importNameKey(row.category),
      )
    : null;
  if (row.category.trim() && !category) throw new Error(copy("text11"));
  return Object.freeze({
    name: row.name.trim(),
    priceCents,
    ...(row.description.trim() ? { description: row.description.trim() } : {}),
    ...(category ? { categoryId: category.id } : {}),
    type: "SIMPLE",
    isActive: false,
    isAvailable: false,
  });
}
