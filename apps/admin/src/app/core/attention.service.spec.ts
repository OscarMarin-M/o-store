import { DOCUMENT } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import type { OrderNewsDto } from '@o-stores/contracts';
import { AssistantApi } from '../store/whatsapp/assistant-api';
import { AttentionService } from './attention.service';
import { OrderAlerts, newsText } from './order-alerts.service';
import { StoresService } from './stores.service';
import { AdminTitleStrategy } from './title.strategy';
import { ToastService } from './toast.service';

const news = (id: string, extra: Partial<OrderNewsDto> = {}): OrderNewsDto => ({
  id,
  kind: 'order',
  orderId: `pedido-${id}`,
  number: 42,
  customerName: 'Lucía Mamani',
  total: 240,
  ...extra,
});

/** formatMoney usa espacio duro entre «Bs» y la cifra. */
const plain = (text: string) => text.replace(/\u00a0/g, ' ');

describe('avisos de pedidos', () => {
  let backend: HttpTestingController;
  let attention: AttentionService;
  let toasts: ToastService;
  let stop: () => void;
  let hidden: boolean;

  beforeEach(() => {
    vi.useFakeTimers();
    // jsdom no trae localStorage en este entorno.
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    });
    hidden = false;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AssistantApi, useValue: {} },
        { provide: StoresService, useValue: { stores: () => [{ id: 'a', name: 'O-store' }] } },
      ],
    });
    vi.spyOn(TestBed.inject(DOCUMENT), 'hidden', 'get').mockImplementation(() => hidden);
    backend = TestBed.inject(HttpTestingController);
    attention = TestBed.inject(AttentionService);
    toasts = TestBed.inject(ToastService);
    stop = attention.watch();
  });

  afterEach(() => {
    stop();
    backend.verify();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** Responde la consulta pendiente de una tienda y devuelve el `since` que llevaba. */
  async function answer(list: OrderNewsDto[], checkedAt = '2026-12-22T15:00:00.000Z', store = 'a'): Promise<string | null> {
    const req = backend.expectOne((r) => r.url === `/api/stores/${store}/orders/attention`);
    req.flush({ toReview: 0, toPrepare: 2, checkedAt, news: list });
    await vi.advanceTimersByTimeAsync(0);
    return req.request.params.get('since');
  }
  const texts = () => toasts.toasts().map((t) => plain(t.text));
  function look(isHidden: boolean): void {
    hidden = isHidden;
    TestBed.inject(DOCUMENT).dispatchEvent(new Event('visibilitychange'));
  }

  it('al entrar no avisa de lo que ya estaba; después, una sola vez de cada novedad', async () => {
    void attention.refresh('a');
    expect(await answer([news('1')])).toBeNull();
    expect(texts()).toEqual([]);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(await answer([news('1'), news('2')], '2026-12-22T15:00:30.000Z')).toBe('2026-12-22T15:00:00.000Z');
    expect(texts()).toEqual(['Pedido nuevo #0042: Lucía Mamani, Bs 240,00']);
    expect(toasts.toasts()[0].link?.commands).toEqual(['/tienda', 'a', 'pedidos', 'pedido-2']);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(await answer([news('2')])).toBe('2026-12-22T15:00:30.000Z');
    expect(TestBed.inject(OrderAlerts).arrived()).toBe(1);
  });

  it('con la pestaña oculta lo dice el título y el aviso espera a que se vuelva', async () => {
    const title = TestBed.inject(Title);
    TestBed.inject(AdminTitleStrategy).setCount(2);
    void attention.refresh('a');
    await answer([]);
    look(true);
    await vi.advanceTimersByTimeAsync(30_000);
    await answer([news('1')]);
    expect(texts()).toEqual([]);
    expect(title.getTitle()).toBe('(2) Pedido nuevo #0042 · O-stores');

    await vi.advanceTimersByTimeAsync(30_000);
    await answer([news('2', { kind: 'proof', number: 40 })]);
    look(false);
    expect(texts()).toEqual(['1 pedido nuevo y 1 comprobante por revisar']);
    expect(title.getTitle()).toBe('(2) O-stores');
  });

  it('al volver pregunta al momento, salvo que acabe de preguntar', async () => {
    void attention.refresh('a');
    await answer([]);
    look(false);
    backend.expectNone(() => true);
    await vi.advanceTimersByTimeAsync(6_000);
    look(false);
    await answer([]);
  });

  it('un fallo de red se calla y la próxima vuelta sigue desde el mismo punto', async () => {
    void attention.refresh('a');
    await answer([]);
    await vi.advanceTimersByTimeAsync(30_000);
    backend.expectOne(() => true).error(new ProgressEvent('error'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await answer([news('1')])).toBe('2026-12-22T15:00:00.000Z');
    expect(texts()).toHaveLength(1);
  });

  it('al cambiar de tienda empieza de cero y descarta lo de la anterior', async () => {
    void attention.refresh('a');
    await answer([]);
    look(true);
    await vi.advanceTimersByTimeAsync(30_000);
    await answer([news('1')]);
    void attention.refresh('b');
    expect(await answer([news('9')], undefined, 'b')).toBeNull();
    look(false);
    expect(texts()).toEqual([]);
  });

  it('sin ver Pedidos o al cerrar sesión no pregunta', async () => {
    void attention.refresh('a', false, { orders: false, whatsapp: false });
    await vi.advanceTimersByTimeAsync(60_000);
    backend.expectNone(() => true);
    void attention.refresh('a', false, { orders: true, whatsapp: false });
    await answer([]);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    look(false);
    backend.expectNone(() => true);
    expect(attention.total()).toBe(0);
  });

  it('recuerda si se silenció', () => {
    const alerts = TestBed.inject(OrderAlerts);
    expect(alerts.sound()).toBe(true);
    alerts.toggleSound();
    expect(alerts.sound()).toBe(false);
    expect(localStorage.getItem('os:order-sound')).toBe('off');
  });

  it('escribe cada aviso según lo que pasó', () => {
    expect(newsText([news('1', { kind: 'proof' })])).toBe('Lucía Mamani envió el comprobante del pedido #0042');
    expect(newsText([news('1'), news('2')])).toBe('2 pedidos nuevos');
    expect(newsText([news('1', { kind: 'proof' }), news('2', { kind: 'proof' })])).toBe('2 comprobantes por revisar');
  });
});
