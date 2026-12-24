export interface Target {
  type: 'category' | 'product';
  id: string;
  name: string;
}

export interface Piece {
  quantity: number;
  scope: 'all' | 'selected';
  targets: Target[];
}

/** Lo que entra en una pieza, dicho corto: «poleras», «Polera Kitsune o Luna». */
function pieceText(p: Piece): string {
  if (p.scope === 'all') return p.quantity === 1 ? 'lo que elijas' : 'productos';
  const names = p.targets.map((t) => (t.type === 'category' ? t.name.toLocaleLowerCase('es') : t.name));
  if (!names.length) return '…';
  return names.length <= 2 ? names.join(' o ') : 'productos elegidos';
}

const whole = new Intl.NumberFormat('es-BO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** Nombre que se propone: «2 poleras por Bs 180», «Poleras + sudaderas por Bs 250». */
export function suggestedName(pieces: readonly Piece[], price: number | null): string {
  const text = pieces.map((p) => (p.quantity > 1 ? `${p.quantity} ${pieceText(p)}` : pieceText(p))).join(' + ');
  return `${text.charAt(0).toLocaleUpperCase('es')}${text.slice(1)} por ${price ? `Bs ${whole.format(price)}` : 'Bs …'}`.slice(0, 80);
}
