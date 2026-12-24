import { suggestedName, type Piece } from './promotion-name';

const piece = (quantity: number, ...names: string[]): Piece => ({
  quantity,
  scope: 'selected',
  targets: names.map((name) => ({ type: 'category', id: name, name })),
});

describe('nombre propuesto de una promoción', () => {
  it('por cantidad y combo, como lo leería el cliente', () => {
    expect(suggestedName([piece(2, 'Poleras')], 180)).toBe('2 poleras por Bs 180');
    expect(suggestedName([piece(1, 'Polera'), piece(1, 'Sudadera')], 250.5)).toBe('Polera + sudadera por Bs 250,5');
    expect(suggestedName([{ ...piece(3), scope: 'all' }], 200)).toBe('3 productos por Bs 200');
  });

  it('respeta el nombre de un producto y no se alarga con muchos', () => {
    const luna: Piece = { quantity: 2, scope: 'selected', targets: [{ type: 'product', id: 'x', name: 'Polera Luna' }] };
    expect(suggestedName([luna], null)).toBe('2 Polera Luna por Bs …');
    expect(suggestedName([piece(2, 'Poleras', 'Tazas', 'Gorras')], 90)).toBe('2 productos elegidos por Bs 90');
  });
});
