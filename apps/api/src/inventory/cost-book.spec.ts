import { describe, expect, it } from 'vitest';
import { runCostLedger, type LedgerMovement } from './cost-book';

const K = 'p1|v1';
const lines = new Map([
  ['buy1|p1|v1', { purchaseItemId: 'line1', unitCost: 30 }],
  ['buy2|p1|v1', { purchaseItemId: 'line2', unitCost: 25 }],
]);

/** Arma movimientos con el stock que va quedando. */
function moves(start: number, list: Partial<LedgerMovement>[]): LedgerMovement[] {
  let stock = start;
  return list.map((m) => {
    stock += m.delta ?? 0;
    return { key: K, orderId: null, purchaseId: null, reason: 'sale', delta: 0, ...m, stockAfter: stock };
  });
}

const taken = (r: ReturnType<typeof runCostLedger>, order: string) =>
  (r.orders.get(`${order}|${K}`) ?? []).map((t) => [t.layer.purchaseItemId, t.quantity]);

describe('runCostLedger (cada venta sale del lote más antiguo)', () => {
  it('vende primero el lote más antiguo y sigue con el siguiente', () => {
    const r = runCostLedger(
      moves(0, [
        { delta: 3, reason: 'purchase', purchaseId: 'buy1' },
        { delta: 5, reason: 'purchase', purchaseId: 'buy2' },
        { delta: -4, reason: 'sale', orderId: 'o1' },
      ]),
      lines,
    );
    expect(taken(r, 'o1')).toEqual([
      ['line1', 3],
      ['line2', 1],
    ]);
    expect(r.layers.map((l) => l.remaining)).toEqual([0, 4]);
  });

  it('el stock de antes de la primera compra sale primero y sin costo', () => {
    const r = runCostLedger(
      moves(2, [
        { delta: 3, reason: 'purchase', purchaseId: 'buy1' },
        { delta: -3, reason: 'sale', orderId: 'o1' },
      ]),
      lines,
    );
    expect(taken(r, 'o1')).toEqual([
      [null, 2],
      ['line1', 1],
    ]);
  });

  it('una cancelación devuelve las unidades a su lote', () => {
    const r = runCostLedger(
      moves(0, [
        { delta: 2, reason: 'purchase', purchaseId: 'buy1' },
        { delta: 2, reason: 'purchase', purchaseId: 'buy2' },
        { delta: -3, reason: 'sale', orderId: 'o1' },
        { delta: 3, reason: 'cancel', orderId: 'o1' },
        { delta: -1, reason: 'sale', orderId: 'o2' },
      ]),
      lines,
    );
    expect(taken(r, 'o1')).toEqual([]);
    expect(taken(r, 'o2')).toEqual([['line1', 1]]);
    expect(r.layers.map((l) => l.remaining)).toEqual([1, 2]);
  });

  it('quitar parte de un pedido devuelve primero lo último que se llevó', () => {
    const r = runCostLedger(
      moves(0, [
        { delta: 1, reason: 'purchase', purchaseId: 'buy1' },
        { delta: 2, reason: 'purchase', purchaseId: 'buy2' },
        { delta: -3, reason: 'sale', orderId: 'o1' },
        { delta: 1, reason: 'order_edit', orderId: 'o1' },
      ]),
      lines,
    );
    expect(taken(r, 'o1')).toEqual([
      ['line1', 1],
      ['line2', 1],
    ]);
  });

  it('la merma sale del lote más antiguo y se anota como perdida', () => {
    const r = runCostLedger(
      moves(0, [
        { delta: 2, reason: 'purchase', purchaseId: 'buy1' },
        { delta: -1, reason: 'loss' },
        { delta: 4, reason: 'restock' },
      ]),
      lines,
    );
    expect(r.lost.map((t) => [t.layer.purchaseItemId, t.quantity])).toEqual([['line1', 1]]);
    // La entrada a mano es stock sin costo, al final de la cola.
    expect(r.layers.map((l) => [l.purchaseItemId, l.remaining])).toEqual([
      ['line1', 1],
      [null, 4],
    ]);
  });

  it('anular una compra quita sus unidades sin contarlas como perdidas', () => {
    const r = runCostLedger(
      moves(0, [
        { delta: 3, reason: 'purchase', purchaseId: 'buy1' },
        { delta: 2, reason: 'purchase', purchaseId: 'buy2' },
        { delta: -2, reason: 'purchase', purchaseId: 'buy2' },
        { delta: -1, reason: 'sale', orderId: 'o1' },
      ]),
      lines,
    );
    expect(r.lost).toEqual([]);
    expect(taken(r, 'o1')).toEqual([['line1', 1]]);
    expect(r.layers.map((l) => l.remaining)).toEqual([2, 0]);
  });

  it('cada producto lleva su propia cola', () => {
    const other = 'p2|';
    const r = runCostLedger(
      [
        { key: K, delta: 2, stockAfter: 2, reason: 'purchase', orderId: null, purchaseId: 'buy1' },
        { key: other, delta: -1, stockAfter: 4, reason: 'sale', orderId: 'o1', purchaseId: null },
      ],
      lines,
    );
    expect(r.orders.get(`o1|${other}`)?.map((t) => [t.layer.purchaseItemId, t.quantity])).toEqual([[null, 1]]);
    expect(r.layers.find((l) => l.purchaseItemId === 'line1')?.remaining).toBe(2);
  });
});
