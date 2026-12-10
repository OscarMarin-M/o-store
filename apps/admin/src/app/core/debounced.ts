/** Busca después de una pausa al escribir y solo cuenta la última respuesta. */
export function debounced<T>(load: (q: string) => Promise<T>, apply: (value: T) => void, delay = 250) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest = 0;
  return (q: string) => {
    clearTimeout(timer);
    const id = ++latest;
    timer = setTimeout(() => {
      load(q).then(
        (value) => id === latest && apply(value),
        () => undefined,
      );
    }, delay);
  };
}
