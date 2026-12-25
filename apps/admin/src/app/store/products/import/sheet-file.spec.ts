import { TEMPLATE } from './import-table';
import { SheetError, readSheet, readSheetFile, readText } from './sheet-file';
import { writeXlsx } from './sheet-write';

/** Hecho con openpyxl (comprimido, textos compartidos): una hoja oculta y «Ñandú», con las filas 3 y 4 vacías. */
const EXCEL =
  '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' +
  'AgAAhxIAAAAA';

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
const utf8 = (text: string) => new TextEncoder().encode(text);

describe('leer hojas de cálculo', () => {
  it('lee un .xlsx de verdad: hoja visible, números, huecos y tildes', async () => {
    expect(await readSheet(bytes(EXCEL))).toEqual([
      ['Nombre', 'Precio', 'Talla'],
      ['Polera Ñandú & Co', 120.5, 'M'],
      [],
      [],
      ['Taza', 45, '', 'última'],
    ]);
  });

  it('lee la plantilla que escribe el admin', async () => {
    const xlsx = writeXlsx('Productos', TEMPLATE.rows, TEMPLATE.widths);
    expect(await readSheet(xlsx)).toEqual(TEMPLATE.rows);
  });

  it('lee CSV con «;», comillas, saltos dentro de una celda y tildes de Windows', async () => {
    const csv = 'Nombre;Precio\r\n"Taza ""Ñ""; grande\nroja";"12,5"\r\n';
    const windows = Uint8Array.from([...csv].map((c) => (c === 'Ñ' ? 0xd1 : c.charCodeAt(0))));
    const expected = [['Nombre', 'Precio'], ['Taza "Ñ"; grande\nroja', '12,5']];
    expect(await readSheet(windows)).toEqual(expected);
    expect(await readSheet(utf8('\uFEFF' + csv))).toEqual(expected);
  });

  it('lee lo pegado de Excel y un CSV con comas', () => {
    expect(readText('Nombre\tPrecio\nTaza, roja\t45')).toEqual([['Nombre', 'Precio'], ['Taza, roja', '45']]);
    expect(readText('sep=,\nNombre,Precio\nTaza,45\n')).toEqual([['Nombre', 'Precio'], ['Taza', '45']]);
  });

  it('explica lo que no puede leer', async () => {
    await expect(readSheet(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0]))).rejects.toThrow(/Excel antiguo/);
    await expect(readSheet(bytes(EXCEL).slice(0, 900))).rejects.toThrow(/dañado/);
    await expect(readSheet(Uint8Array.from([0x89, 0x50, 0, 0]))).rejects.toThrow(SheetError);
    await expect(readSheetFile({ size: 5 * 1024 * 1024 + 1 } as File)).rejects.toThrow(/5 MB/);
  });
});
