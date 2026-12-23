import { Directive, computed, input } from '@angular/core';
import { photoSrcset } from '@o-stores/contracts/photos';

/**
 * Foto de producto: el navegador descarga la versión que le hace falta según `sizes`
 * (el ancho del hueco) y la pantalla. Poner siempre `sizes`: sin él supone todo el ancho.
 *
 *   <img [sfPhoto]="p.coverUrl" sizes="(max-width: 700px) 50vw, 300px" alt="" />
 */
@Directive({
  selector: 'img[sfPhoto]',
  // `srcset` antes que `src`: así no empieza a bajar el original.
  host: { '[attr.srcset]': 'srcset()', '[attr.src]': 'sfPhoto()' },
})
export class SfPhoto {
  readonly sfPhoto = input.required<string | null>();
  protected readonly srcset = computed(() => photoSrcset(this.sfPhoto()));
}
