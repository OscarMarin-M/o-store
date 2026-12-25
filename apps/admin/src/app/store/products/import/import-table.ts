import {
  importProductSchema,
  variantCode,
  type Currency,
  type ImportProductInput,
  type ProductStatus,
} from '@o-stores/contracts';
import type { Cell, Sheet } from './sheet-file';

/**
 * De filas de una hoja a productos. Una fila es un producto o una de sus tallas o
 * colores; las que comparten código (o nombre, si no hay código) van juntas. Lo que
 * no se entiende se devuelve con su fila, y lo demás se puede importar igual.
 */

export const MAX_IMPORT_ROWS = 2000;
/** Filas que empiezan así son los ejemplos de la plantilla: no se importan. */
export const EXAMPLE_PREFIX = 'Ejemplo:';

type Field = 'name' | 'code' | 'category' | 'price' | 'compareAtPrice' | 'currency' | 'stock' | 'description';

/** Cómo puede venir escrito cada encabezado (sin tildes ni mayúsculas). */
const HEADERS: Record<Field, string[]> = {
  name: ['nombre', 'producto', 'nombre del producto', 'articulo', 'titulo'],
  code: ['codigo', 'sku', 'referencia', 'ref', 'cod'],
  category: ['categoria', 'coleccion', 'rubro'],
  price: ['precio', 'precio de venta', 'precio venta', 'precio bs', 'pvp', 'precio unitario'],
  compareAtPrice: ['precio antes', 'precio anterior', 'antes', 'precio normal', 'precio regular'],
  currency: ['moneda'],
  stock: ['stock', 'cantidad', 'existencias', 'unidades', 'inventario'],
  description: ['descripcion', 'detalle', 'detalles'],
};
/** Columnas que dan una opción del producto, y el nombre con que queda. */
const OPTION_HEADERS: Record<string, string> = { talla: 'Talla', tallas: 'Talla', color: 'Color', colores: 'Color' };

const CURRENCY_WORDS: Record<string, Currency> = {
  bs: 'BOB', 'bs.': 'BOB', bob: 'BOB', bolivianos: 'BOB', boliviano: 'BOB',
  usd: 'USD', $us: 'USD', us$: 'USD', dolares: 'USD', dolar: 'USD',
};

export interface ImportIssue {
  row: number;
  /** Producto al que afecta, si se sabe. */
  name: string | null;
  message: string;
}

export interface ParsedImport {
  products: ImportProductInput[];
  issues: ImportIssue[];
  /** Encabezados que no se reconocen: se avisa y se ignoran. */
  ignoredColumns: string[];
  /** Filas de ejemplo de la plantilla que se saltaron. */
  examples: number;
}

/** El archivo entero no sirve (sin encabezados, vacío, demasiado largo). */
export class ImportTableError extends Error {}

const text = (cell: Cell | undefined) => String(cell ?? '').replace(/\u00a0/g, ' ').trim();
const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const headerKey = (cell: Cell) => plain(text(cell)).replace(/[*:]+$/, '').replace(/\s*\((bs\.?|bob|opcional)\)$/, '').trim();

/**
 * Importe escrito como sea: 120, «120,50», «1.200,50», «1,200.50», «Bs 120».
 * Con un solo separador y tres cifras detrás son miles: un precio no lleva tres decimales.
 */
export function readAmount(cell: Cell): number | null {
  // Excel guarda 120.1 como 120.09999999999999: se redondea ese ruido, no un tercer decimal escrito.
  if (typeof cell === 'number') return Math.abs(cell * 100 - Math.round(cell * 100)) < 1e-6 ? Math.round(cell * 100) / 100 : null;
  let s = cell.replace(/\u00a0/g, ' ').trim().replace(/^bs\.?\s*/i, '').replace(/\s*bs\.?$/i, '').replace(/\s/g, '');
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  else if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(s)) s = s.replace(/,/g, '');
  else s = s.replace(',', '.');
  return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : null;
}

interface Row {
  row: number;
  cells: Record<Field, Cell>;
  options: string[];
}

export function readImportTable(sheet: Sheet, defaults: { currency: Currency; status: ProductStatus }): ParsedImport {
  const head = sheet.findIndex((r) => r.some((c) => HEADERS.name.includes(headerKey(c))));
  if (head < 0) {
    throw new ImportTableError(
      sheet.some((r) => r.some((c) => text(c)))
        ? 'No encontramos la columna «Nombre». La primera fila debe llevar los nombres de las columnas: Nombre, Precio, Stock…'
        : 'La hoja está vacía.',
    );
  }

  const columns = {} as Partial<Record<Field, number>>;
  const optionColumns: { index: number; name: string }[] = [];
  const ignoredColumns: string[] = [];
  sheet[head].forEach((cell, index) => {
    const key = headerKey(cell);
    if (!key) return;
    const field = (Object.keys(HEADERS) as Field[]).find((f) => HEADERS[f].includes(key));
    const custom = /^opcion:?\s+(.+)$/.exec(key) && text(cell).replace(/^\S+\s+/, '').slice(0, 30);
    const option = OPTION_HEADERS[key] ?? custom;
    if (field && columns[field] === undefined) columns[field] = index;
    else if (option && !field && !optionColumns.some((o) => plain(o.name) === plain(option))) optionColumns.push({ index, name: option });
    else ignoredColumns.push(text(cell));
  });
  if (columns.price === undefined) throw new ImportTableError('Falta la columna «Precio».');
  if (optionColumns.length > 3) throw new ImportTableError('Un producto admite hasta 3 opciones (talla, color y otra). Quita alguna columna.');

  const body = sheet.slice(head + 1);
  let examples = 0;
  const rows: Row[] = [];
  body.forEach((r, i) => {
    if (!r.some((c) => text(c))) return;
    const cell = (index: number | undefined): Cell => (index === undefined ? '' : (r[index] ?? ''));
    if (plain(text(cell(columns.name))).startsWith(plain(EXAMPLE_PREFIX))) {
      examples++;
      return;
    }
    rows.push({
      row: head + i + 2,
      cells: Object.fromEntries((Object.keys(HEADERS) as Field[]).map((f) => [f, cell(columns[f])])) as Row['cells'],
      options: optionColumns.map((o) => text(cell(o.index))),
    });
  });
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new ImportTableError(`La hoja tiene ${rows.length} filas y se admiten ${MAX_IMPORT_ROWS} por archivo. Divídela en varios.`);
  }

  const issues: ImportIssue[] = [];
  const groups = groupRows(rows, issues);
  const products: ImportProductInput[] = [];
  for (const group of groups) {
    const built = buildProduct(group, optionColumns.map((o) => o.name), defaults);
    if (built.issues.length) issues.push(...built.issues);
    else if (built.product) products.push(built.product);
  }
  issues.sort((a, b) => a.row - b.row);
  return { products, issues, ignoredColumns, examples };
}

/** Junta las filas de un mismo producto. Sin nombre ni código, la fila sigue al producto de arriba. */
function groupRows(rows: Row[], issues: ImportIssue[]): Row[][] {
  const groups = new Map<string, Row[]>();
  let last: Row[] | null = null;
  for (const r of rows) {
    const name = plain(text(r.cells.name));
    const code = text(r.cells.code).toUpperCase();
    if (!name && !code) {
      if (last && r.options.some(Boolean)) last.push(r);
      else issues.push({ row: r.row, name: null, message: 'Falta el nombre' });
      continue;
    }
    const key = code ? `c:${code}` : `n:${name}`;
    const group = groups.get(key);
    if (group) group.push(r);
    else groups.set(key, [r]);
    last = groups.get(key) as Row[];
  }
  return [...groups.values()];
}

function buildProduct(
  rows: Row[],
  optionNames: string[],
  defaults: { currency: Currency; status: ProductStatus },
): { product: ImportProductInput | null; issues: ImportIssue[] } {
  const issues: ImportIssue[] = [];
  const first = rows[0];
  const name = text(rows.find((r) => text(r.cells.name))?.cells.name);
  const fail = (row: number, message: string) => {
    if (!issues.some((i) => i.row === row && i.message === message)) issues.push({ row, name: name || null, message });
  };

  /** Un dato del producto escrito en varias filas debe ser el mismo en todas. */
  const shared = (field: Field, label: string): Cell => {
    const filled = rows.filter((r) => text(r.cells[field]));
    const other = filled.find((r) => plain(text(r.cells[field])) !== plain(text(filled[0].cells[field])));
    if (other) fail(other.row, `${label} no coincide con ${label === 'El nombre' ? 'el' : 'lo'} de la fila ${filled[0].row}, y es el mismo producto`);
    return filled[0]?.cells[field] ?? '';
  };
  const amount = (r: Row, field: 'price' | 'compareAtPrice', label: string): number | null => {
    if (!text(r.cells[field])) return null;
    const value = readAmount(r.cells[field]);
    if (value === null) fail(r.row, `${label} «${text(r.cells[field])}» no es un importe. Escribe solo el número, p. ej. 120 o 120,50`);
    return value;
  };

  shared('name', 'El nombre');
  const code = text(first.cells.code).toUpperCase();
  const category = text(shared('category', 'La categoría')).split(/\s*[>›/]\s*/).filter(Boolean);
  if (category.length > 2) fail(first.row, 'La categoría admite dos niveles: «Poleras > Anime»');
  const currencyText = text(shared('currency', 'La moneda'));
  const currency = currencyText ? CURRENCY_WORDS[plain(currencyText)] : defaults.currency;
  if (!currency) fail(first.row, `No conocemos la moneda «${currencyText}». Usa Bs o USD`);

  // Solo cuentan las opciones que este producto usa: una taza puede no tener talla.
  const used = optionNames.flatMap((option, i) => (rows.some((r) => r.options[i]) ? [{ option, i }] : []));
  for (const { option, i } of used) {
    for (const r of rows) if (!r.options[i]) fail(r.row, `Falta ${option.toLowerCase()}: otra fila de este producto sí la tiene`);
  }
  if (!used.length && rows.length > 1) {
    fail(rows[1].row, `Se repite (ya está en la fila ${first.row}). Si son tallas o colores, llena esas columnas`);
  }

  // «Bajo pedido» en Stock: se fabrica al comprar y no lleva stock.
  const onDemand = rows.filter((r) => /^(bajo|a) pedido$/.test(plain(text(r.cells.stock))));
  const madeToOrder = onDemand.length > 0;
  if (madeToOrder && onDemand.length < rows.length) {
    fail(rows.find((r) => !onDemand.includes(r))?.row ?? first.row, '«Bajo pedido» vale para el producto entero: escríbelo en todas sus filas');
  }
  const stocks = rows.map((r) => {
    if (madeToOrder || !text(r.cells.stock)) return 0;
    const n = readAmount(r.cells.stock);
    if (n === null || !Number.isInteger(n)) fail(r.row, `El stock «${text(r.cells.stock)}» debe ser un número entero, p. ej. 12`);
    return n ?? 0;
  });

  const prices = rows.map((r) => amount(r, 'price', 'El precio'));
  // El precio del producto es el primero escrito; cada talla con otro precio guarda el suyo.
  const price = prices.find((p) => p !== null) ?? null;
  if (price === null && !issues.some((i) => i.message.startsWith('El precio «'))) fail(first.row, 'Falta el precio');
  const compareAtPrice = rows.map((r) => amount(r, 'compareAtPrice', 'El precio antes')).find((p) => p !== null) ?? null;
  if (issues.length) return { product: null, issues };

  const variants = used.length
    ? rows.map((r, i) => ({
        optionValues: used.map((u) => r.options[u.i]),
        price: prices[i] === null || prices[i] === price ? null : prices[i],
        stock: stocks[i],
      }))
    : [];
  const codes = new Map<string, number>();
  variants.forEach((v, i) => {
    const key = variantCode('X', v.optionValues);
    const same = codes.get(key);
    if (same !== undefined) fail(rows[i].row, `${v.optionValues.join(' / ')} se repite (ya está en la fila ${same})`);
    else codes.set(key, rows[i].row);
  });
  if (issues.length) return { product: null, issues };

  // Lo demás lo comprueban las mismas reglas que el formulario y la API.
  const parsed = importProductSchema.safeParse({
    row: first.row,
    category,
    product: {
      name,
      ...(code ? { code } : {}),
      description: text(rows.find((r) => text(r.cells.description))?.cells.description) || null,
      price,
      compareAtPrice,
      priceCurrency: currency,
      stock: used.length ? 0 : stocks[0],
      madeToOrder,
      status: defaults.status,
      optionNames: used.map((u) => u.option),
      variants,
    },
  });
  if (parsed.success) return { product: parsed.data, issues };
  for (const issue of parsed.error.issues) {
    const at = issue.path.indexOf('variants');
    const variant = at >= 0 ? issue.path[at + 1] : undefined;
    fail(typeof variant === 'number' ? rows[variant].row : first.row, `${fieldLabel(issue.path)}${issue.message}`);
  }
  return { product: null, issues };
}

const FIELD_LABELS: Record<string, string> = {
  name: 'Nombre', code: 'Código', category: 'Categoría', price: 'Precio', compareAtPrice: 'Precio antes',
  stock: 'Stock', description: 'Descripción', optionValues: 'Talla, color u opción',
};
const fieldLabel = (path: PropertyKey[]) => {
  const key = [...path].reverse().find((p) => typeof p === 'string' && p in FIELD_LABELS) as string | undefined;
  return key ? `${FIELD_LABELS[key]}: ` : '';
};

/** Plantilla con ejemplos que el importador se salta. */
export const TEMPLATE: { rows: Sheet; widths: number[] } = {
  rows: [
    ['Nombre', 'Precio', 'Stock', 'Talla', 'Color', 'Categoría', 'Código', 'Precio antes', 'Descripción'],
    [`${EXAMPLE_PREFIX} Polera Kitsune`, 120, 4, 'M', 'Negro', 'Poleras > Anime', '', '', 'Algodón peinado con emblema en el pecho'],
    [`${EXAMPLE_PREFIX} Polera Kitsune`, 120, 6, 'L', 'Negro', 'Poleras > Anime', '', '', ''],
    [`${EXAMPLE_PREFIX} Taza Totoro`, 45, 10, '', '', 'Tazas', 'TAZA-01', 60, ''],
    [`${EXAMPLE_PREFIX} Polera a tu gusto`, 150, 'Bajo pedido', '', '', 'Poleras', '', '', ''],
  ],
  widths: [32, 10, 13, 8, 12, 20, 12, 13, 44],
};
