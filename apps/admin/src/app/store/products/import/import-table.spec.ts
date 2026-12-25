import { EXAMPLE_PREFIX, ImportTableError, TEMPLATE, readAmount, readImportTable } from './import-table';
import type { Sheet } from './sheet-file';

const read = (...rows: Sheet) => readImportTable(rows, { currency: 'BOB', status: 'draft' });
const problems = (...rows: Sheet) => read(...rows).issues.map((i) => `${i.row}: ${i.message}`);

describe('leer importes', () => {
  it.each([
    [120, 120], [120.09999999999999, 120.1], ['120,5', 120.5], ['120.50', 120.5], ['Bs 1.200,50', 1200.5], ['1,200.50', 1200.5],
    ['1.200', 1200], ['1,200', 1200], ['1.200.000', 1200000], ['35 Bs.', 35], ['1 200', 1200], ['0', 0],
  ])('%s → %d', (cell, amount) => expect(readAmount(cell)).toBe(amount));
  it.each(['', 'gratis', '-5', '12,345,6', '$us 15', '1.2.3', '#N/A', 12.345])('%s no es un importe', (cell) => expect(readAmount(cell)).toBeNull());
});

describe('de filas a productos', () => {
  it('junta las tallas por nombre y guarda aparte el precio que cambia', () => {
    const { products, issues } = read(
      ['Producto', 'Precio (Bs)', 'Talla', 'Color', 'Cantidad', 'Categoría'],
      ['Polera Kitsune', 120, 'M', 'Negro', 4, 'Poleras > Anime'],
      ['Taza', '45,50', '', '', '10', ''],
      ['polera  kitsune', 130, 'XL', 'Negro', 2, ''],
    );
    expect(issues).toEqual([]);
    expect(products).toMatchObject([
      {
        row: 2,
        category: ['Poleras', 'Anime'],
        product: {
          name: 'Polera Kitsune', price: 120, status: 'draft', priceCurrency: 'BOB', stock: 0, optionNames: ['Talla', 'Color'],
          variants: [{ optionValues: ['M', 'Negro'], price: null, stock: 4 }, { optionValues: ['XL', 'Negro'], price: 130, stock: 2 }],
        },
      },
      { row: 3, category: [], product: { name: 'Taza', price: 45.5, stock: 10, optionNames: [], variants: [] } },
    ]);
  });

  it('una fila sin nombre sigue al producto de arriba (celdas combinadas)', () => {
    const { products } = read(['Nombre', 'Precio', 'Talla', 'Stock'], ['Polera', 120, 'S', 1], ['', '', 'M', 2], [], ['', '', 'L', 3]);
    expect(products).toHaveLength(1);
    expect(products[0].product.variants.map((v) => [v.optionValues[0], v.stock, v.price])).toEqual([['S', 1, null], ['M', 2, null], ['L', 3, null]]);
  });

  it('dos productos con el mismo nombre se distinguen por su código', () => {
    const { products } = read(['Nombre', 'Código', 'Precio'], ['Sobre', 'yug-1', 50], ['Sobre', 'YUG-2', 60]);
    expect(products.map((p) => p.product.code)).toEqual(['YUG-1', 'YUG-2']);
  });

  it('entiende bajo pedido, dólares, otras opciones y encabezados más abajo', () => {
    const { products, ignoredColumns } = read(
      ['Lista de precios 2026'],
      [],
      ['NOMBRE *', 'PRECIO', 'Moneda', 'Stock', 'Opción: Edición', 'Proveedor'],
      ['Carta', 15, '$us', 'Bajo pedido', 'Primera', 'Juan'],
    );
    expect(ignoredColumns).toEqual(['Proveedor']);
    expect(products[0]).toMatchObject({ row: 4, product: { priceCurrency: 'USD', madeToOrder: true, optionNames: ['Edición'], variants: [{ optionValues: ['Primera'] }] } });
  });

  it('señala cada problema con su fila y deja pasar lo demás', () => {
    const head = ['Nombre', 'Precio', 'Stock', 'Talla', 'Categoría', 'Precio antes', 'Moneda'];
    expect(
      problems(
        head,
        ['Bien', 10, 1],
        ['Sin precio', '', 1],
        ['', 10, 1],
        ['Medio', 10, 1.5],
        ['Raro', 'diez', 1],
        ['Doble', 10, 1],
        ['Doble', 10, 1],
        ['Talla suelta', 10, 1, 'M'],
        ['Talla suelta', 10, 1, ''],
        ['Repetida', 10, 1, 'M'],
        ['Repetida', 10, 1, 'm'],
        ['Oferta', 10, 1, '', '', 8],
        ['Honda', 10, 1, '', 'A > B > C'],
        ['Euro', 10, 1, '', '', '', 'EUR'],
        ['Dos', 10, 1, 'S', 'Poleras'],
        ['Dos', 10, 1, 'M', 'Tazas'],
      ),
    ).toEqual([
      '3: Falta el precio',
      '4: Falta el nombre',
      '5: El stock «1.5» debe ser un número entero, p. ej. 12',
      '6: El precio «diez» no es un importe. Escribe solo el número, p. ej. 120 o 120,50',
      '8: Se repite (ya está en la fila 7). Si son tallas o colores, llena esas columnas',
      '10: Falta talla: otra fila de este producto sí la tiene',
      '12: m se repite (ya está en la fila 11)',
      '13: Precio antes: Debe ser mayor que el precio',
      '14: La categoría admite dos niveles: «Poleras > Anime»',
      '15: No conocemos la moneda «EUR». Usa Bs o USD',
      '17: La categoría no coincide con lo de la fila 16, y es el mismo producto',
    ]);
  });

  it('explica cuando el archivo entero no sirve', () => {
    expect(() => read(['a', 'b'], [1, 2])).toThrow(/columna «Nombre»/);
    expect(() => read(['Nombre'], ['x'])).toThrow(/«Precio»/);
    expect(() => read([])).toThrow(new ImportTableError('La hoja está vacía.'));
    expect(() => read(['Nombre', 'Precio'], ...Array.from({ length: 2001 }, (_, i) => [`P${i}`, 1]))).toThrow(/2001 filas/);
  });

  it('se salta los ejemplos de la plantilla, pero la plantilla se entiende', () => {
    expect(read(...TEMPLATE.rows)).toMatchObject({ products: [], issues: [], ignoredColumns: [], examples: 4 });
    const filled = TEMPLATE.rows.map((r) => r.map((c) => (typeof c === 'string' ? c.replace(`${EXAMPLE_PREFIX} `, '') : c)));
    const { products, issues } = read(...filled);
    expect(issues).toEqual([]);
    expect(products.map((p) => p.product.variants.length)).toEqual([2, 0, 0]);
  });
});
