import { contactName, contactReach } from './contact-label';

describe('cómo se muestra quien escribe', () => {
  it('con teléfono, igual que siempre', () => {
    expect(contactName({ name: 'Ana', phone: '59172097731', username: null })).toBe('Ana');
    expect(contactName({ name: null, phone: '59172097731', username: 'ana.lp' })).toBe('+591 72097731');
    expect(contactReach({ phone: '59172097731', username: 'ana.lp' })).toBe('+591 72097731');
  });

  it('si oculta su número, por su usuario; y nunca queda en blanco', () => {
    expect(contactName({ name: null, phone: null, username: 'ana.lp' })).toBe('@ana.lp');
    expect(contactReach({ phone: null, username: 'ana.lp' })).toBe('@ana.lp, número oculto');
    expect(contactName({ name: null, phone: null, username: null })).toBe('Cliente sin nombre');
    expect(contactReach({ phone: null, username: null })).toBe('Número oculto');
  });
});
