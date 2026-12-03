// Sin zod a propósito: las tiendas lo importan desde @o-stores/contracts/contact.

/**
 * Número para abrir WhatsApp (wa.me): solo cifras y con código de país. Un móvil
 * boliviano de 8 cifras (empieza por 6 o 7) recibe el 591.
 */
export function whatsappNumber(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (/^[67]\d{7}$/.test(digits)) return `591${digits}`;
  return digits.length >= 8 ? digits : null;
}

/** Enlace para abrir un chat de WhatsApp con un mensaje ya escrito (null si el número no sirve). */
export function whatsappLink(phone: string | null, text?: string): string | null {
  const number = whatsappNumber(phone);
  if (!number) return null;
  return text ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : `https://wa.me/${number}`;
}
