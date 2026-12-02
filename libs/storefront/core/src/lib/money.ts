const bob = new Intl.NumberFormat('es-BO', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const bobFixed = new Intl.NumberFormat('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "Bs 120" o "Bs 15,50": sin decimales cuando son redondos, como en una etiqueta de precio. */
export function formatBs(amount: number): string {
  return `Bs ${Number.isInteger(amount) ? bob.format(amount) : bobFixed.format(amount)}`;
}
