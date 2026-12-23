import { describeToolCall } from './tool-calls';

describe('describeToolCall', () => {
  it('resume una búsqueda con sus productos', () => {
    const v = describeToolCall({
      name: 'buscar_productos',
      input: { consulta: 'polera negra' },
      output: JSON.stringify([
        { name: 'Polera Cóndor', priceFrom: 120, priceTo: 120, available: true },
        { name: 'Sudadera Kitsune', priceFrom: 180, priceTo: 200, available: false },
      ]),
    });
    expect(v.title).toBe('Buscó «polera negra»: 2 productos');
    expect(v.lines).toEqual(['Polera Cóndor · Bs 120', 'Sudadera Kitsune · desde Bs 180 · agotado']);
    expect(v.empty).toBe(false);
  });

  it('si el cliente oculta su número, lo explica sin mostrar las instrucciones de Ota', () => {
    const v = describeToolCall({ name: 'pedidos_del_cliente', input: {}, output: '{"compartir_numero":true,"resultado":"Tu respuesta saldrá con un botón"}' });
    expect(v).toEqual({ title: 'No buscó pedidos', lines: ['El cliente oculta su número y tiene que compartirlo primero'], empty: true });
  });

  it('marca lo que no encontró y lo que falló', () => {
    expect(describeToolCall({ name: 'buscar_productos', input: { consulta: 'gorra' }, output: '{"resultado":"Sin productos para esa búsqueda"}' })).toEqual({
      title: 'Buscó «gorra»',
      lines: ['Sin productos para esa búsqueda'],
      empty: true,
    });
    expect(describeToolCall({ name: 'armar_carrito', input: {}, output: '{"ok":false,"error":"Talla agotada"}' }).lines).toEqual(['Talla agotada']);
    expect(describeToolCall({ name: 'ver_producto', input: {}, output: 'no es json' }).empty).toBe(true);
  });

  it('cuenta datos, pedidos y derivación en palabras', () => {
    const info = describeToolCall({
      name: 'datos_del_negocio',
      input: {},
      output: JSON.stringify({ name: 'O-store', facts: [{ label: 'Pagos', value: 'QR' }], faqs: [{ question: 'a', answer: 'b' }] }),
    });
    expect(info.lines).toEqual(['Datos: Pagos', '1 pregunta frecuente']);
    const orders = describeToolCall({ name: 'pedidos_del_cliente', input: {}, output: JSON.stringify([{ code: '#0012', statusText: 'Enviado', total: 240 }]) });
    expect(orders).toMatchObject({ title: 'Encontró 1 pedido de este número', lines: ['#0012 · Enviado · Bs 240'] });
    expect(describeToolCall({ name: 'pasar_a_persona', input: { motivo: 'Pide descuento' }, output: '{}' }).lines).toEqual(['Pide descuento']);
  });

  it('recorta listas largas', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ name: `P${i}`, price: 0 }));
    const lines = describeToolCall({ name: 'formas_de_entrega', input: {}, output: JSON.stringify(many) }).lines;
    expect(lines).toHaveLength(6);
    expect(lines[5]).toBe('y 4 más');
  });
});
