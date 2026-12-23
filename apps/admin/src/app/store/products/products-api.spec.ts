import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ProductsApi } from './products-api';

/** Subida al almacén, controlada desde la prueba. */
class FakeXhr {
  static last: FakeXhr;
  upload: { onprogress?: (e: object) => void } = {};
  status = 0;
  onload?: () => void;
  onabort?: () => void;
  url = '';
  constructor() {
    FakeXhr.last = this;
  }
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader() {
    // No hace falta en la prueba.
  }
  send() {
    // La prueba decide cuándo termina.
  }
  abort() {
    this.onabort?.();
  }
}

describe('uploadPhoto', () => {
  let backend: HttpTestingController;
  let api: ProductsApi;
  const file = new File(['x'], 'gato.png', { type: 'image/png' });
  const settle = () => new Promise((ok) => setTimeout(ok));

  beforeEach(() => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    backend = TestBed.inject(HttpTestingController);
    api = TestBed.inject(ProductsApi);
  });
  afterEach(() => {
    backend.verify();
    vi.unstubAllGlobals();
  });

  it('pide sitio, sube y espera a la foto preparada', async () => {
    const progress: number[] = [];
    const upload = api.uploadPhoto('t', file, (f) => progress.push(f));
    const ask = backend.expectOne('/api/stores/t/products/image-upload');
    expect(ask.request.body).toEqual({ extension: 'png' });
    ask.flush({ path: 't/uploads/a.png', signedUrl: 'https://subir/a' });
    await settle();
    expect(FakeXhr.last.url).toBe('https://subir/a');
    FakeXhr.last.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 1 });
    FakeXhr.last.status = 200;
    FakeXhr.last.onload?.();
    await settle();
    const ready = backend.expectOne('/api/stores/t/products/image-ready');
    expect(ready.request.body).toEqual({ path: 't/uploads/a.png' });
    ready.flush({ path: 't/products/a-r1.png' });
    await expect(upload.done).resolves.toBe('t/products/a-r1.png');
    // La barra no llega al final hasta que la foto está lista.
    expect(progress).toEqual([0.9]);
  });

  it('cancelar no deja que siga, ni antes ni durante la subida', async () => {
    const early = api.uploadPhoto('t', file);
    early.abort();
    backend.expectOne('/api/stores/t/products/image-upload').flush({ path: 'p', signedUrl: 'u' });
    await expect(early.done).rejects.toMatchObject({ name: 'AbortError' });

    const late = api.uploadPhoto('t', file);
    backend.expectOne('/api/stores/t/products/image-upload').flush({ path: 'p', signedUrl: 'u' });
    await settle();
    late.abort();
    await expect(late.done).rejects.toMatchObject({ name: 'AbortError' });
  });
});
