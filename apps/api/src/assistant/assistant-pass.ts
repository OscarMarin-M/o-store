import { jwtVerify, SignJWT } from 'jose';

/*
 * Pases firmados entre O-stores y el asistente (JWT HS256 con el secreto
 * compartido ASSISTANT_SHARED_SECRET). Cada pase dice quién lo emite (iss), para
 * quién es (aud), para qué tienda (sid) y para qué sirve (typ):
 * - typ «admin»: el admin llama al asistente en nombre de un usuario (rol incluido).
 * - typ «event»: la API avisa al asistente de un cambio de pedido.
 * - el asistente llama a /integrations con iss «whatsapp-assistant»; para las
 *   consultas del dueño, con typ «owner» y el usuario vinculado en sub.
 */

export const OSTORES_ISSUER = 'o-stores';
export const ASSISTANT_ISSUER = 'whatsapp-assistant';

const key = (secret: string) => new TextEncoder().encode(secret);

export async function signAssistantPass(
  secret: string,
  claims: { storeId: string; typ: 'admin' | 'event'; userId?: string; role?: string; storeName?: string },
  ttlSeconds: number,
): Promise<{ token: string; expiresAt: Date }> {
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
  const token = await new SignJWT({
    sid: claims.storeId,
    typ: claims.typ,
    ...(claims.role ? { role: claims.role } : {}),
    ...(claims.storeName ? { name: claims.storeName } : {}),
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(OSTORES_ISSUER)
    .setAudience(ASSISTANT_ISSUER)
    .setSubject(claims.userId ?? 'o-stores')
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(key(secret));
  return { token, expiresAt };
}

/** Lo que dice un pase del asistente: tienda, tipo («owner» al consultar por el dueño) y usuario. */
export interface AssistantClaims {
  storeId: string;
  typ: string | null;
  userId: string | null;
}

/** Pase del asistente para las rutas de integración: sus datos, o null si no es válido. */
export async function readAssistantPass(secret: string, token: string): Promise<AssistantClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), {
      issuer: ASSISTANT_ISSUER,
      audience: OSTORES_ISSUER,
      algorithms: ['HS256'],
    });
    if (typeof payload['sid'] !== 'string') return null;
    return {
      storeId: payload['sid'],
      typ: typeof payload['typ'] === 'string' ? payload['typ'] : null,
      userId: typeof payload.sub === 'string' ? payload.sub : null,
    };
  } catch {
    return null;
  }
}

/** Pase del asistente para las rutas de integración: devuelve la tienda (sid) o null. */
export async function verifyAssistantPass(secret: string, token: string): Promise<string | null> {
  return (await readAssistantPass(secret, token))?.storeId ?? null;
}
