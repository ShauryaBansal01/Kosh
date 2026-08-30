/**
 * A CSV reader, written rather than installed.
 *
 * CLAUDE.md says ask before adding a dependency, and this is forty lines against
 * a transitive tree. It handles what a real finance export actually contains:
 * quoted fields, commas and newlines inside them, doubled quotes as an escape,
 * CRLF from Excel, and a UTF-8 BOM — which Excel writes by default and which
 * silently corrupts the first header name if nobody strips it.
 *
 * What it does not do is type anything. Every field arrives as a string and is
 * converted by src/ingest/parse.ts, where a bad value becomes a reported problem
 * instead of a NaN that reaches a money column.
 */

export type CsvRecord = {
  /** 1-based physical line the record began on, for error messages. */
  readonly line: number;
  readonly fields: Readonly<Record<string, string>>;
};

function splitRecords(text: string): { line: number; cells: string[] }[] {
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let field = "";
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let pending = false;

  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  for (let i = start; i < text.length; i++) {
    const char = text[i]!;

    if (quoted) {
      if (char !== '"') {
        if (char === "\n") line++;
        field += char;
        continue;
      }
      // A doubled quote is one literal quote; a single one closes the field.
      if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
      }
      continue;
    }

    if (char === '"' && field === "") {
      quoted = true;
      pending = true;
      continue;
    }
    if (char === ",") {
      cells.push(field);
      field = "";
      pending = true;
      continue;
    }
    if (char === "\r") continue;
    if (char === "\n") {
      if (pending || field !== "") {
        cells.push(field);
        records.push({ line: recordLine, cells });
      }
      cells = [];
      field = "";
      pending = false;
      line++;
      recordLine = line;
      continue;
    }
    field += char;
    pending = true;
  }

  if (pending || field !== "") {
    cells.push(field);
    records.push({ line: recordLine, cells });
  }

  return records;
}

export type CsvParse =
  | { readonly ok: true; readonly records: readonly CsvRecord[] }
  | { readonly ok: false; readonly error: string };

/**
 * `required` names the columns this file cannot be read without. Extra columns
 * are kept and ignored, so an export carrying more than Kosh needs still loads
 * rather than being refused for being generous.
 */
export function parseCsv(text: string, required: readonly string[]): CsvParse {
  const records = splitRecords(text);
  const head = records[0];

  if (head === undefined) return { ok: false, error: "file is empty" };

  const header = head.cells.map((cell) => cell.trim());
  const missing = required.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    return { ok: false, error: `missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}` };
  }

  const rows: CsvRecord[] = [];
  for (const record of records.slice(1)) {
    // A short row is padded rather than refused: a trailing empty column is the
    // single most common thing a spreadsheet drops, and the field parsers will
    // reject the resulting blank far more usefully than "wrong column count".
    const fields: Record<string, string> = {};
    header.forEach((column, index) => {
      fields[column] = (record.cells[index] ?? "").trim();
    });
    rows.push({ line: record.line, fields });
  }

  return { ok: true, records: rows };
}
