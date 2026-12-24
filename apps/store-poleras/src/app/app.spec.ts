import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAX_UNITS_PER_PRODUCT } from '@o-stores/contracts/order-limits';
import { Cart, CatalogApi, CheckoutAttempt, StoreContext, formatBs, readableOn } from '@o-stores/storefront-core';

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

  it('suma en centavos y no pasa del máximo por producto', () => {
    cart.add(line('a', null, 0.1));
    cart.add(line('b', null, 0.2));
    expect(cart.subtotal()).toBe(0.3);
    cart.setQuantity(cart.lines()[0].key, 999);
    expect(cart.lines()[0].quantity).toBe(MAX_UNITS_PER_PRODUCT);
    cart.setQuantity(cart.lines()[0].key, 0);
    expect(cart.lines()).toHaveLength(1);
  });

  it('el máximo suma las tallas de un mismo producto', () => {
    cart.add(line('a', 'M', 100), 7);
    expect(cart.room('a')).toBe(3);
    cart.add(line('a', 'L', 100), 5);
    expect(cart.lines().map((l) => [l.variantId, l.quantity])).toEqual([['M', 7], ['L', 3]]);
    // Lleno: ni otra talla ni una más de las que ya están.
    cart.add(line('a', 'S', 100));
    cart.setQuantity(cart.lines()[0].key, 8);
    expect(cart.count()).toBe(10);
    // Otro producto tiene su propio máximo, y bajar una deja hueco.
    cart.add(line('b', null, 100), 2);
    cart.setQuantity(cart.lines()[0].key, 6);
    expect(cart.room('a')).toBe(1);
  });

  it('pregunta las promociones una vez por cambio y descuenta lo que responde la API', async () => {
    vi.useFakeTimers();
    try {
      const promo = { applied: [{ id: 'p', name: '2 poleras por Bs 180', times: 1, saving: 20 }], discount: 20, hint: null };
      const quote = vi.spyOn(TestBed.inject(CatalogApi), 'quotePromotions').mockResolvedValue(promo);
      cart.add(line('a', 'M', 100));
      TestBed.tick();
      cart.add(line('b', null, 100));
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(500);
      expect(quote).toHaveBeenCalledTimes(1);
      expect([cart.subtotal(), cart.discount(), cart.total()]).toEqual([200, 20, 180]);
      // Sin respuesta no se promete ningún descuento.
      quote.mockRejectedValue(new Error('sin red'));
      cart.setQuantity(cart.lines()[0].key, 2);
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(500);
      expect([cart.discount(), cart.total()]).toEqual([0, 300]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('un carrito guardado con más del máximo se puede bajar de a uno', () => {
    localStorage.setItem('o-stores:cart:tienda-2', JSON.stringify([{ ...line('a', null, 100), key: 'a/', quantity: 15 }]));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: StoreContext, useValue: { id: signal('tienda-2') } }] });
    const old = TestBed.inject(Cart);
    TestBed.tick();
    old.setQuantity('a/', 14);
    expect(old.lines()[0].quantity).toBe(14);
    old.setQuantity('a/', 15);
    expect(old.lines()[0].quantity).toBe(14);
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

describe('intento de compra', () => {
  const input = { customerName: 'Lucía', items: [{ productId: 'a', quantity: 1 }] };
  let attempt: CheckoutAttempt;

  beforeEach(() => {
    sessionStorage.clear();
    attempt = new CheckoutAttempt();
  });

  it('un reintento de lo mismo lleva la misma clave, también tras recargar la página', () => {
    const key = attempt.keyFor('t1', input);
    expect(key).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(attempt.keyFor('t1', { ...input })).toBe(key);
    expect(new CheckoutAttempt().keyFor('t1', input)).toBe(key);
  });

  it('cambia si se compra otra cosa, en otra tienda, después de comprar o pasada una hora', () => {
    const key = attempt.keyFor('t1', input);
    expect(attempt.keyFor('t1', { ...input, items: [{ productId: 'a', quantity: 2 }] })).not.toBe(key);
    const other = attempt.keyFor('t2', input);
    expect(other).not.toBe(key);
    attempt.done();
    const next = attempt.keyFor('t2', input);
    expect(next).not.toBe(other);
    expect(attempt.keyFor('t2', input, Date.now() + 61 * 60_000)).not.toBe(next);
  });
});
