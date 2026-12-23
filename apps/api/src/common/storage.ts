/** Storage dice que el archivo no existe (según su versión, con código propio o con un 404). */
export function isMissingFile(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, status, statusCode } = error as { code?: string; status?: number; statusCode?: string };
  return code === 'NoSuchKey' || ((!code || code === '404') && (status === 404 || String(statusCode) === '404'));
}
