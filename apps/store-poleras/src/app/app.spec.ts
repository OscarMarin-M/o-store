import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Cart, MAX_LINE_QUANTITY, StoreContext, formatBs, readableOn } from '@o-stores/storefront-core';

// Node 26 trae un localStorage propio que, sin archivo, no existe: uno en memoria.
const memory = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
  removeItem: (k: string) => void memory.delete(k),
  clear: () => memory.clear(),
});

const line = (productId: string, variantId: string | null, priceBob: number) => ({
  productId,
  variantId,
  slug: productId,
  name: `Polera ${productId}`,
  variantLabel: variantId,
  priceBob,
  coverUrl: null,
  notes: null,
});

describe('carrito', () => {
  let cart: Cart;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [{ provide: StoreContext, useValue: { id: signal('tienda-1') } }],
    });
    cart = TestBed.inject(Cart);
    TestBed.tick();
  });

  it('junta el mismo producto y variante en una línea', () => {
    cart.add(line('a', 'M', 100));
    cart.add(line('a', 'M', 100), 2);
    cart.add(line('a', 'L', 100));
    expect(cart.lines().map((l) => [l.variantId, l.quantity])).toEqual([
      ['M', 3],
      ['L', 1],
    ]);
    expect(cart.count()).toBe(4);
  });

  it('suma en centavos y no pasa del máximo por línea', () => {
    cart.add(line('a', null, 0.1));
    cart.add(line('b', null, 0.2));
    expect(cart.subtotal()).toBe(0.3);
    cart.setQuantity(cart.lines()[0].key, 999);
    expect(cart.lines()[0].quantity).toBe(MAX_LINE_QUANTITY);
    cart.setQuantity(cart.lines()[0].key, 0);
    expect(cart.lines()).toHaveLength(1);
  });

  it('se guarda por tienda en el navegador', () => {
    cart.add(line('a', null, 50));
    TestBed.tick();
    expect(JSON.parse(localStorage.getItem('o-stores:cart:tienda-1') ?? '[]')).toHaveLength(1);
  });

  it('las líneas salen como las pide la API', () => {
    cart.add(line('a', 'M', 100), 2);
    expect(cart.items()).toEqual([{ productId: 'a', variantId: 'M', quantity: 2, notes: null, designs: [] }]);
  });

  it('una prenda con diseño propio va en su propia línea', () => {
    const design = { area: 'front', path: 'tienda-1/designs/a.png', name: 'logo.png' };
    cart.add({ ...line('a', 'M', 150), designs: [design] });
    cart.add({ ...line('a', 'M', 150), designs: [{ ...design, path: 'tienda-1/designs/b.png' }] });
    expect(cart.lines()).toHaveLength(2);
    expect(cart.items()[0].designs).toEqual([design]);
  });
});

describe('formatos de la tienda', () => {
  it('precio sin decimales cuando es redondo', () => {
    expect(formatBs(120)).toBe('Bs 120');
    expect(formatBs(15.5)).toBe('Bs 15,50');
  });

  it('texto legible sobre el color de la tienda', () => {
    expect(readableOn('#3d7f9e')).toBe('#ffffff');
    expect(readableOn('#f2c94c')).toBe('#111111');
  });
});
