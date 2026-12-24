import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Parser } from "saxen";

/**
 * Just enough of Excel's format to hand someone a workbook to fill in and to read it back, whether it
 * was saved by Excel, Google Sheets, LibreOffice or a phone. An .xlsx is a zip of XML files.
 */
export type Cell = { text: string; number?: number };
/** `rows[4][1]` is B5: places are kept, so a problem can name the row the person sees. */
export type ReadSheet = { name: string; rows: (Cell | undefined)[][] };

/** A clinic's data is a few hundred kilobytes unzipped. Far more than that is not one. */
const LARGEST = 12 * 1024 * 1024;

const local = (name: string) => name.slice(name.indexOf(":") + 1);

function walk(xml: string, on: { open?: (name: string, attribute: (name: string) => string | undefined) => void; close?: (name: string) => void; text?: (text: string) => void }) {
  let failed: Error | undefined;
  new Parser()
    .on("openTag", (name, attributes, decode) => on.open?.(local(name), (wanted) => {
      const found = Object.entries(attributes()).find(([key]) => key === wanted || (key !== "xmlns" && local(key) === wanted));
      return found && decode(found[1]);
    }))
    .on("closeTag", (name) => on.close?.(local(name)))
    .on("text", (text, decode) => on.text?.(decode(text)))
    .on("cdata", (text) => on.text?.(text))
    .on("error", (problem) => { failed ??= problem; })
    .on("warn", () => {})
    .parse(xml);
  if (failed) throw failed;
}

/** "BC12" → 54 */
const columnOf = (ref: string) => [...ref.replace(/[^A-Z]/g, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** Throws on anything that is not a workbook. */
export function readBook(bytes: Uint8Array): ReadSheet[] {
  let total = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/i.test(f.name)) return false;
      if ((total += f.originalSize) > LARGEST) throw new Error("too large");
      return true;
    },
  });
  const file = (path: string) => {
    const key = Object.keys(files).find((k) => k.toLowerCase() === path.toLowerCase());
    return key ? strFromU8(files[key]!) : null;
  };
  const book = file("xl/workbook.xml");
  if (!book) throw new Error("not a workbook");

  const shared: string[] = [];
  const strings = file("xl/sharedStrings.xml");
  if (strings) {
    let item = "", inText = false, aside = false;
    walk(strings, {
      open: (name) => { if (name === "si") item = ""; if (name === "rPh") aside = true; if (name === "t") inText = true; },
      text: (text) => { if (inText && !aside) item += text; },
      close: (name) => { if (name === "si") shared.push(item); if (name === "rPh") aside = false; if (name === "t") inText = false; },
    });
  }

  const paths = new Map<string, string>();
  walk(file("xl/_rels/workbook.xml.rels") ?? "<none/>", {
    open: (name, at) => { if (name === "Relationship") paths.set(at("Id")!, at("Target")!); },
  });
  const sheets: { name: string; path: string }[] = [];
  walk(book, {
    open: (name, at) => {
      if (name !== "sheet") return;
      const target = paths.get(at("id") ?? "") ?? `worksheets/sheet${sheets.length + 1}.xml`;
      sheets.push({ name: at("name") ?? "", path: target.startsWith("/") ? target.slice(1) : `xl/${target}` });
    },
  });
  return sheets.map(({ name, path }) => ({ name, rows: readSheet(file(path) ?? "<none/>", shared) }));
}

function readSheet(xml: string, shared: string[]): ReadSheet["rows"] {
  const rows: ReadSheet["rows"] = [];
  let row = -1, column = -1, type: string | undefined, value = "", reading = false;
  walk(xml, {
    open: (name, at) => {
      if (name === "row") { row = Number(at("r") ?? row + 2) - 1; column = -1; }
      if (name === "c") { const ref = at("r"); column = ref ? columnOf(ref) : column + 1; type = at("t"); value = ""; }
      if (name === "v" || name === "t") reading = true;
    },
    text: (text) => { if (reading) value += text; },
    close: (name) => {
      if (name === "v" || name === "t") reading = false;
      if (name !== "c" || value === "" || type === "e") return;
      const number = type === undefined || type === "n" ? Number(value) : NaN;
      const cell: Cell = type === "s" ? { text: shared[Number(value)] ?? "" } : Number.isNaN(number) ? { text: value } : { text: String(number), number };
      if (cell.text.trim()) (rows[row] ??= [])[column] = cell;
    },
  });
  return rows;
}

// ------------------------------------------------------------------ writing

export type CellLook = "head" | "hint" | "text" | "code" | "title" | "para" | "label";
export type WriteSheet = {
  name: string;
  /** `choices`: a list to pick from, written out or a range such as «'الدكاترة'!$A$3:$A$200». */
  columns: { width: number; look?: CellLook; choices?: string[] | string }[];
  rows: { cells: string[]; look?: CellLook | CellLook[]; height?: number }[];
  /** How many rows at the top stay in sight. */
  frozen?: number;
};

const LOOKS: CellLook[] = ["head", "hint", "text", "code", "title", "para", "label"];
/** Rows that are ready to be typed in: they take the column's look, and its list to pick from. */
const READY = 400;

const xml = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const letter = (i: number): string => (i >= 26 ? letter(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

// Every cell is text ("@"), so that Excel leaves "5:00 م" and "00123" the way they were typed.
const font = (more: string) => `<font>${more}<name val="Arial"/></font>`;
const fill = (rgb: string) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/></patternFill></fill>`;
const style = (fontId: number, fillId: number, vertical: string, border = 1) =>
  `<xf numFmtId="49" fontId="${fontId}" fillId="${fillId}" borderId="${border}" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="${vertical}" wrapText="1" readingOrder="2"/></xf>`;
const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><fonts count="6">${font('<sz val="11"/>')}${font('<b/><sz val="11"/><color rgb="FFFFFFFF"/>')}${font('<sz val="10"/><color rgb="FF51666F"/>')}${font('<b/><sz val="16"/><color rgb="FF0B222E"/>')}${font('<sz val="12"/><color rgb="FF0B222E"/>')}${font('<b/><sz val="11"/><color rgb="FF0B222E"/>')}</fonts>`
  + `<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill("0B222E")}${fill("F6F0E2")}${fill("E9EDEF")}</fills>`
  + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFDFE5E8"/></bottom><diagonal/></border></borders>`
  + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
  + `${style(1, 2, "center")}${style(2, 3, "top")}${style(0, 0, "top")}${style(2, 4, "top")}${style(3, 0, "center", 0)}${style(4, 0, "top", 0)}${style(5, 4, "top")}</cellXfs></styleSheet>`;

export function writeBook(sheets: WriteSheet[]): Uint8Array {
  const part = (s: WriteSheet, first: boolean) => {
    const styleOf = (look: CellLook) => LOOKS.indexOf(look) + 1;
    const rows = s.rows.map(({ cells, look, height }, r) => `<row r="${r + 1}"${height ? ` ht="${height}" customHeight="1"` : ""}>${cells.map((text, c) => {
      const own = Array.isArray(look) ? look[c] : look;
      const at = `r="${letter(c)}${r + 1}" s="${styleOf(own ?? s.columns[c]?.look ?? "text")}"`;
      return text === "" ? `<c ${at}/>` : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`;
    }).join("")}</row>`).join("");
    const lists = s.columns.flatMap(({ choices }, c) => choices ? [
      `<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${letter(c)}${(s.frozen ?? 0) + 1}:${letter(c)}${READY}"><formula1>${xml(typeof choices === "string" ? choices : `"${choices.join(",")}"`)}</formula1></dataValidation>`] : []);
    return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView rightToLeft="1"${first ? ' tabSelected="1"' : ""} workbookViewId="0"${s.frozen ? "" : ' showGridLines="0"'}>`
      + `${s.frozen ? `<pane ySplit="${s.frozen}" topLeftCell="A${s.frozen + 1}" activePane="bottomLeft" state="frozen"/>` : ""}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>`
      + `<cols>${s.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" style="${styleOf(c.look ?? "text")}" customWidth="1"/>`).join("")}</cols>`
      + `<sheetData>${rows}</sheetData>${lists.length ? `<dataValidations count="${lists.length}">${lists.join("")}</dataValidations>` : ""}</worksheet>`;
  };
  const files: Record<string, string> = {
    "[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
      + `${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": STYLES,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, part(s, i === 0)])),
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])));
}
