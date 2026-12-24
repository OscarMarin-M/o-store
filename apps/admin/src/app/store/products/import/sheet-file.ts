/**
 * Lee la primera hoja de un .xlsx, un .csv o lo copiado de Excel, en el navegador y
 * sin librerías: un .xlsx es un zip con XML dentro, y el navegador ya sabe
 * descomprimir (DecompressionStream) y leer XML (DOMParser).
 */

/** Los números de Excel llegan como número; lo demás, como texto. */
export type Cell = string | number;
export type Sheet = Cell[][];

export const MAX_SHEET_BYTES = 5 * 1024 * 1024;
/** Tope de cada pieza ya descomprimida: un zip pequeño puede esconder uno enorme. */
const MAX_UNZIPPED = 60 * 1024 * 1024;

/** Error con un texto para la persona. */
export class SheetError extends Error {}

export async function readSheetFile(file: File): Promise<Sheet> {
  if (file.size > MAX_SHEET_BYTES) throw new SheetError('El archivo pesa más de 5 MB. Quita las imágenes o divídelo en dos.');
  return readSheet(new Uint8Array(await file.arrayBuffer()));
}

export async function readSheet(bytes: Uint8Array): Promise<Sheet> {
  // Se mira el contenido, no la extensión: «PK» es un zip y D0CF11E0 el Excel antiguo.
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsx(bytes);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new SheetError('Es un Excel antiguo (.xls) o tiene contraseña. Ábrelo y guárdalo como «Libro de Excel (.xlsx)» sin contraseña.');
  }
  return readText(decode(bytes));
}

/** Excel en español guarda el CSV en Windows-1252 si no se elige UTF-8. */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** CSV o texto pegado. El separador es el que más aparece en la primera línea: tabulador, «;» o «,». */
export function readText(text: string): Sheet {
  text = text.replace(/^\uFEFF/, '').replace(/^sep=.\r?\n/i, '');
  if (text.includes('\u0000')) throw new SheetError('Ese archivo no es una hoja de cálculo. Usa .xlsx o .csv.');
  const first = text.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '');
  const separator = ['\t', ';', ','].reduce((best, s) => (first.split(s).length > first.split(best).length ? s : best));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === separator) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell.replace(/\r$/, '')]);
  return rows;
}

// ---- .xlsx ----

async function readXlsx(bytes: Uint8Array): Promise<Sheet> {
  const zip = openZip(bytes);
  const workbook = await zip.xml('xl/workbook.xml');
  if (!workbook) throw new SheetError('Ese archivo no es una hoja de cálculo. Usa .xlsx o .csv.');

  // La primera hoja que no esté oculta; su archivo se busca por su relación (r:id).
  const sheets = all(workbook, 'sheet');
  const sheet = sheets.find((s) => !/hidden/i.test(s.getAttribute('state') ?? '')) ?? sheets[0];
  const id = sheet && Array.from(sheet.attributes).find((a) => a.localName === 'id' && a.name !== 'sheetId')?.value;
  const rels = await zip.xml('xl/_rels/workbook.xml.rels');
  const target = rels && all(rels, 'Relationship').find((r) => r.getAttribute('Id') === id)?.getAttribute('Target');
  const path = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target}`) : 'xl/worksheets/sheet1.xml';
  const [data, strings] = await Promise.all([zip.xml(path), zip.xml('xl/sharedStrings.xml')]);
  if (!data) throw new SheetError('No se pudo leer la hoja. Guárdala de nuevo como .xlsx y vuelve a intentarlo.');
  const shared = strings ? all(strings, 'si').map(richText) : [];

  const out: Sheet = [];
  for (const r of all(data, 'row')) {
    // Las filas vacías no están en el archivo: se rellenan para no perder el número de fila.
    const at = Number(r.getAttribute('r') ?? out.length + 1) - 1;
    if (at > 100_000) break;
    while (out.length < at) out.push([]);
    const row: Cell[] = [];
    for (const c of all(r, 'c')) {
      const column = columnIndex(c.getAttribute('r')) ?? row.length;
      while (row.length < column) row.push('');
      row[column] = cellValue(c, shared);
    }
    out[at] = row;
  }
  return out;
}

function cellValue(c: Element, shared: string[]): Cell {
  const type = c.getAttribute('t') ?? 'n';
  if (type === 'inlineStr') return richText(c);
  const value = all(c, 'v')[0]?.textContent ?? '';
  if (type === 's') return shared[Number(value)] ?? '';
  // Un error de fórmula (#N/A) se deja como texto para señalarlo en su fila.
  if (type !== 'n' || value === '') return value;
  const n = Number(value);
  return Number.isFinite(n) ? n : value;
}

/** Texto de una celda; el furigana japonés (rPh) no forma parte de él. */
const richText = (e: Element): string =>
  all(e, 't')
    .filter((t) => t.parentElement?.localName !== 'rPh')
    .map((t) => t.textContent ?? '')
    .join('');

/** Sin mirar el prefijo: algunos programas escriben <x:row>. */
const all = (node: Document | Element, name: string): Element[] => Array.from(node.getElementsByTagNameNS('*', name));

/** "AB12" → 27. */
function columnIndex(ref: string | null): number | null {
  const letters = ref?.match(/^[A-Z]{1,3}/)?.[0];
  return letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : null;
}

interface Zip {
  xml(name: string): Promise<Document | null>;
}

/** Índice del zip (está al final) para sacar cada pieza por su nombre. */
function openZip(bytes: Uint8Array): Zip {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const broken = () => new SheetError('El archivo está dañado o incompleto. Guárdalo de nuevo como .xlsx.');
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw broken();
  const entries = new Map<string, { method: number; size: number; offset: number }>();
  try {
    let at = view.getUint32(end + 16, true);
    for (let i = view.getUint16(end + 10, true); i > 0; i--) {
      const nameLength = view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      entries.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), offset: view.getUint32(at + 42, true) });
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
  } catch {
    throw broken();
  }
  return {
    async xml(name) {
      const e = entries.get(name);
      if (!e) return null;
      try {
        const start = e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
        const raw = bytes.subarray(start, start + e.size);
        const doc = new DOMParser().parseFromString(e.method === 0 ? new TextDecoder().decode(raw) : await inflate(raw), 'application/xml');
        if (doc.getElementsByTagName('parsererror').length) throw broken();
        return doc;
      } catch (error) {
        throw error instanceof SheetError ? error : broken();
      }
    },
  };
}

async function inflate(raw: Uint8Array): Promise<string> {
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  // Si los datos están mal, el fallo sale al leer; aquí solo se evita que quede sin atender.
  const sent = writer.write(raw as BufferSource).then(() => writer.close());
  sent.catch(() => undefined);
  const reader = stream.readable.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > MAX_UNZIPPED) {
      await reader.cancel();
      throw new SheetError('La hoja es demasiado grande. Divídela en varios archivos.');
    }
    text += decoder.decode(value, { stream: true });
  }
}
