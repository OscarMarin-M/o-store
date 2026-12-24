import { storeLookup } from '@o-stores/storefront-core/store-lookup';

// Función de storefront-core (la librería no tiene objetivo de pruebas propio).
describe('de qué tienda es un dominio', () => {
  /** Una API de mentira que apunta lo que le preguntan, con un reloj que se mueve a mano. */
  function setup(max = 1_000) {
    const asked: string[] = [];
    const state = { time: 0, down: false };
    const lookup = storeLookup(
      async (host: string) => {
        asked.push(host);
        if (state.down) throw new Error('sin conexión');
        return host.endsWith('.com.bo') ? { host } : null;
      },
      { ttl: 60, max, now: () => state.time },
    );
    return { asked, state, lookup };
  }

  it('pregunta una vez por minuto, también por los que no son de nadie', async () => {
    const { asked, state, lookup } = setup();
    expect(await lookup('tienda.com.bo')).toEqual({ host: 'tienda.com.bo' });
    expect(await lookup('malo.example')).toBeNull();
    await lookup('tienda.com.bo');
    await lookup('malo.example');
    expect(asked).toEqual(['tienda.com.bo', 'malo.example']);
    state.time = 60;
    await lookup('tienda.com.bo');
    expect(asked).toHaveLength(3);
  });

  it('si la API cae, la tienda conocida sigue y un dominio nuevo falla', async () => {
    const { state, lookup } = setup();
    await lookup('tienda.com.bo');
    await lookup('malo.example');
    Object.assign(state, { time: 1_000, down: true });
    expect(await lookup('tienda.com.bo')).toEqual({ host: 'tienda.com.bo' });
    await expect(lookup('malo.example')).rejects.toThrow('sin conexión');
    await expect(lookup('nueva.com.bo')).rejects.toThrow('sin conexión');
  });

  it('no pregunta por lo que no puede ser un dominio', async () => {
    const { asked, lookup } = setup();
    for (const host of ['', '../api', 'a b.com', 'usuario@tienda.com.bo', '[::1]', 'x'.repeat(300)]) {
      expect(await lookup(host)).toBeNull();
    }
    expect(asked).toEqual([]);
  });

  it('miles de dominios inventados no llenan la memoria: olvida los más antiguos', async () => {
    const { asked, lookup } = setup(2);
    for (const host of ['a.com.bo', 'b.com.bo', 'c.com.bo']) await lookup(host);
    await lookup('c.com.bo');
    expect(asked).toHaveLength(3);
    await lookup('a.com.bo');
    expect(asked).toHaveLength(4);
  });
});
