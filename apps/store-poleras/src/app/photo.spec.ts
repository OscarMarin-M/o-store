import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SfPhoto } from '@o-stores/storefront-core';

@Component({ imports: [SfPhoto], template: `<img [sfPhoto]="url()" sizes="80px" alt="" />` })
class Host {
  readonly url = signal<string | null>('https://cdn/a-r1.jpg');
}

describe('sfPhoto', () => {
  it('ofrece las versiones de una foto preparada y deja igual una de antes', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const img = (fixture.nativeElement as HTMLElement).querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('srcset')).toBe('https://cdn/a-r1.640.webp 640w, https://cdn/a-r1.1200.webp 1200w, https://cdn/a-r1.2000.webp 2000w');
    expect(img.getAttribute('src')).toBe('https://cdn/a-r1.jpg');

    fixture.componentInstance.url.set('https://cdn/vieja.jpg');
    await fixture.whenStable();
    expect(img.hasAttribute('srcset')).toBe(false);
    expect(img.getAttribute('src')).toBe('https://cdn/vieja.jpg');
  });
});
