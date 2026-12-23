/*
 * «De dónde salió»: cada consulta que hizo Ota, contada en palabras. El motor
 * guarda la entrada y la salida de cada herramienta tal cual (JSON); aquí se
 * resume lo que importa para fiarse de la respuesta o corregirla.
 */

export interface ToolCall {
  name: string;
  input: unknown;
  output: string;
}

export interface ToolCallView {
  title: string;
  lines: string[];
  /** La consulta falló o no encontró nada. */
  empty: boolean;
}

const MAX_LINES = 6;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const bs = (v: unknown): string => (typeof v === 'number' ? `Bs ${v.toLocaleString('es-BO', { maximumFractionDigits: 2 })}` : '');

function parse(output: string): unknown {
  try {
    return JSON.parse(output);
  } catch {
    return output;
  }
}

/** Hasta MAX_LINES líneas y, si hay más, cuántas faltan. */
function cap(lines: string[]): string[] {
  const shown = lines.filter(Boolean);
  if (shown.length <= MAX_LINES) return shown;
  return [...shown.slice(0, MAX_LINES - 1), `y ${shown.length - MAX_LINES + 1} más`];
}

export function describeToolCall(call: ToolCall): ToolCallView {
  const input = isObj(call.input) ? call.input : {};
  const out = parse(call.output);
  const problem = isObj(out) ? text(out['error']) || text(out['resultado']) : '';
  const list = Array.isArray(out) ? out.filter(isObj) : null;

  switch (call.name) {
    case 'buscar_productos': {
      const query = text(input['consulta']).trim();
      const title = query ? `Buscó «${query}»` : 'Revisó el catálogo';
      if (!list) return { title, lines: [problem || 'Sin resultados'], empty: true };
      return {
        title: `${title}: ${list.length} ${list.length === 1 ? 'producto' : 'productos'}`,
        lines: cap(
          list.map((p) => {
            const price = p['priceFrom'] === p['priceTo'] ? bs(p['priceFrom']) : `desde ${bs(p['priceFrom'])}`;
            return [text(p['name']), price, p['available'] === false ? 'agotado' : ''].filter(Boolean).join(' · ');
          }),
        ),
        empty: false,
      };
    }
    case 'ver_producto': {
      if (!isObj(out) || out['error']) return { title: 'Buscó un producto', lines: [problem || 'No lo encontró'], empty: true };
      const variants = Array.isArray(out['variants']) ? out['variants'].filter(isObj) : [];
      const available = variants.filter((v) => v['disponible'] !== false);
      return {
        title: `Revisó «${text(out['name'])}»`,
        lines: cap([
          variants.length ? `${available.length} de ${variants.length} variantes disponibles` : '',
          ...available.map((v) => [text(v['opciones']), bs(v['precio'])].filter(Boolean).join(' · ')),
        ]),
        empty: false,
      };
    }
    case 'formas_de_entrega': {
      if (!list?.length) return { title: 'Consultó las entregas', lines: [problem || 'No hay formas de entrega'], empty: true };
      return {
        title: 'Consultó las entregas',
        lines: cap(list.map((d) => [text(d['name']), typeof d['price'] === 'number' && d['price'] > 0 ? bs(d['price']) : 'gratis'].join(' · '))),
        empty: false,
      };
    }
    case 'datos_del_negocio': {
      if (!isObj(out) || out['error']) return { title: 'Consultó los datos de la tienda', lines: [problem || 'No se pudieron leer'], empty: true };
      const facts = Array.isArray(out['facts']) ? out['facts'].filter(isObj).map((f) => text(f['label'])) : [];
      const faqs = Array.isArray(out['faqs']) ? out['faqs'].length : 0;
      return {
        title: 'Consultó los datos de la tienda',
        lines: [facts.length ? `Datos: ${facts.join(', ')}` : '', faqs ? `${faqs} ${faqs === 1 ? 'pregunta frecuente' : 'preguntas frecuentes'}` : ''].filter(Boolean),
        empty: false,
      };
    }
    case 'pedidos_del_cliente': {
      if (isObj(out) && out['compartir_numero']) {
        return { title: 'No buscó pedidos', lines: ['El cliente oculta su número y tiene que compartirlo primero'], empty: true };
      }
      if (!list?.length) return { title: 'Buscó pedidos de este número', lines: [problem || 'Sin pedidos'], empty: true };
      return {
        title: `Encontró ${list.length} ${list.length === 1 ? 'pedido' : 'pedidos'} de este número`,
        lines: cap(list.map((o) => [text(o['code']), text(o['statusText']) || text(o['status']), bs(o['total'])].filter(Boolean).join(' · '))),
        empty: false,
      };
    }
    case 'armar_carrito': {
      if (!isObj(out) || out['ok'] !== true) return { title: 'Intentó armar un enlace de compra', lines: [problem || 'No se pudo armar'], empty: true };
      return { title: 'Armó un enlace de compra', lines: [text(out['summary']), text(out['url'])].filter(Boolean), empty: false };
    }
    case 'pasar_a_persona':
      return { title: 'Pasó la conversación al equipo', lines: [text(input['motivo'])].filter(Boolean), empty: false };
    default:
      return { title: call.name, lines: [problem].filter(Boolean), empty: Boolean(problem) };
  }
}
