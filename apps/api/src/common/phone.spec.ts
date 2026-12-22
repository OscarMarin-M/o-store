import { describe, expect, it } from 'vitest';
import { phoneTail } from './phone';

describe('phoneTail', () => {
  it('el mismo número, escrito de cualquier forma, da lo mismo', () => {
    for (const phone of ['71234567', '7123-4567', '+591 71234567', '(591) 712 34 567', '0059171234567']) {
      expect(phoneTail(phone)).toBe('71234567');
    }
  });

  it('sin dígitos suficientes no se compara', () => {
    for (const phone of [null, undefined, '', 'sin teléfono', '12345']) expect(phoneTail(phone)).toBeNull();
  });

  it('acepta un fijo de 7 dígitos', () => {
    expect(phoneTail('2441234')).toBe('2441234');
  });
});
