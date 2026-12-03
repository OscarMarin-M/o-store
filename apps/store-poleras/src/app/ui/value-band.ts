import { ChangeDetectionStrategy, Component } from '@angular/core';
import { SpIcon, type IconName } from './icon';

interface Value {
  icon: IconName;
  title: string;
  text: string;
}

/** Lo que hace distinta a la tienda, en cuatro párrafos cortos con su marca. */
export const VALUES: Value[] = [
  {
    icon: 'needle',
    title: 'Pequeño, del lado del corazón',
    text: 'Emblemas de unos 7 cm en el pecho izquierdo. No se gritan: se reconocen de cerca, como un guiño.',
  },
  {
    icon: 'tape',
    title: 'Tu talla, sin adivinar',
    text: 'Cada prenda trae su tabla de medidas en centímetros. Compárala con una polera tuya y acierta a la primera.',
  },
  {
    icon: 'parcel',
    title: 'En La Paz o a tu departamento',
    text: 'Recógelo en La Paz o te lo mandamos por encomienda, con la empresa de transporte que prefieras.',
  },
  {
    icon: 'qr',
    title: 'Pagas con QR',
    text: 'Confirmamos tu pedido por WhatsApp y pagas desde la app de tu banco. Sin tarjetas ni cuentas que crear.',
  },
];

@Component({
  selector: 'sp-value-band',
  imports: [SpIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="band">
      @for (v of values; track v.title) {
        <li>
          <span class="mark"><sp-icon [name]="v.icon" /></span>
          <h3>{{ v.title }}</h3>
          <p>{{ v.text }}</p>
        </li>
      }
    </ul>
  `,
  styles: `
    .band {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      margin: 0;
      padding: 0;
      list-style: none;
      border-block: 1px solid var(--sp-seam);
    }
    @media (max-width: 960px) {
      .band {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    @media (max-width: 560px) {
      .band {
        grid-template-columns: 1fr;
      }
      .band li {
        display: grid;
        grid-template-columns: 40px 1fr;
        column-gap: var(--sp-space-3);
        padding: var(--sp-space-4) 0;
      }
      .band .mark {
        grid-row: span 2;
      }
    }
    li {
      display: flex;
      flex-direction: column;
      gap: var(--sp-space-2);
      padding: var(--sp-space-5) var(--sp-space-4);
    }
    li + li {
      border-left: 1px solid var(--sp-seam);
    }
    @media (max-width: 960px) {
      li:nth-child(3) {
        border-left: 0;
      }
      li:nth-child(n + 3) {
        border-top: 1px solid var(--sp-seam);
      }
    }
    @media (max-width: 560px) {
      li + li {
        border-left: 0;
        border-top: 1px solid var(--sp-seam);
      }
    }
    .mark {
      display: grid;
      place-items: center;
      width: 40px;
      height: 40px;
      border: 1px solid var(--sp-seam);
      border-radius: 999px;
      color: var(--sf-store-color-2);
    }
    // Al aparecer con el desplazamiento, el icono hace un guiño: gira y se asienta.
    @supports (animation-timeline: view()) {
      .mark {
        animation: stamp linear both;
        animation-timeline: view();
        animation-range: entry 0% entry 80%;
      }
    }
    @keyframes stamp {
      from {
        opacity: 0;
        transform: scale(0.6) rotate(-90deg);
      }
    }
    h3 {
      font-size: var(--sp-text-lg);
      font-weight: 450;
    }
    p {
      color: var(--sp-heather);
      font-size: var(--sp-text-sm);
      line-height: 1.55;
    }
  `,
})
export class SpValueBand {
  protected readonly values = VALUES;
}
