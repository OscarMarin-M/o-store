import type { ConversationContactDto } from '@o-stores/contracts';

/** +591 72097731 */
export function formatPhone(digits: string): string {
  return digits.startsWith('591') && digits.length === 11 ? `+591 ${digits.slice(3)}` : `+${digits}`;
}

type Reach = Pick<ConversationContactDto, 'phone' | 'username'>;

/** Por dónde se le conoce: su teléfono o, si lo oculta en WhatsApp, su nombre de usuario. */
export function contactReach({ phone, username }: Reach): string {
  if (phone) return formatPhone(phone);
  return username ? `@${username}, número oculto` : 'Número oculto';
}

/** Cómo llamarlo en la lista y en la cabecera del chat. */
export function contactName(contact: ConversationContactDto): string {
  return contact.name || (contact.phone ? formatPhone(contact.phone) : contact.username ? `@${contact.username}` : 'Cliente sin nombre');
}
