// Sin Angular: lo usa el server.ts de cada tienda.

/** Lo que puede ser un dominio. Lo demás ni se pregunta a la API. */
const DOMAIN = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;

/**
 * De qué tienda es un dominio, recordado un minuto porque cada visita lo necesita;
 * null si no es de ninguna. Si la API no responde, una tienda ya conocida sigue
 * abierta; un dominio nunca visto lanza el error. Recuerda un máximo de dominios:
 * cualquiera puede mandar miles inventados y no deben llenar la memoria.
 */
export function storeLookup<T>(
  find: (host: string) => Promise<T | null>,
  { ttl = 60_000, max = 1_000, now = Date.now }: { ttl?: number; max?: number; now?: () => number } = {},
): (host: string) => Promise<T | null> {
  const known = new Map<string, { at: number; store: T | null }>();
  return async (host) => {
    if (!DOMAIN.test(host)) return null;
    const hit = known.get(host);
    if (hit && now() - hit.at < ttl) return hit.store;
    let store: T | null;
    try {
      store = await find(host);
    } catch (error) {
      if (hit?.store) return hit.store;
      throw error;
    }
    // Al volver a entrar queda como el más reciente; sobra siempre el más antiguo.
    known.delete(host);
    known.set(host, { at: now(), store });
    if (known.size > max) known.delete(known.keys().next().value as string);
    return store;
  };
}
