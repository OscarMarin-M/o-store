import type { ModuleDefinition } from './fields';

const singleCard = { field: 'kind', in: ['single'] } as const;

/**
 * Cartas coleccionables. Por ahora Yu-Gi-Oh!: otro juego se añade como opción de
 * `game` y, si sus rarezas son otras, con su propio campo condicionado al juego.
 */
export const TCG_MODULE = {
  id: 'tcg',
  label: 'Cartas TCG',
  description: 'Cartas sueltas, producto sellado y accesorios: juego, set, rareza y código de impresión.',
  table: 'tcg_products',
  form: {
    heading: 'Carta',
    icon: 'playing_cards',
    description: 'Estado, idioma y edición van como variantes, cada una con su stock y su precio.',
  },
  fields: [
    {
      key: 'game',
      label: 'Juego',
      type: 'select',
      span: 'third',
      default: 'yugioh',
      options: [{ value: 'yugioh', label: 'Yu-Gi-Oh!' }],
    },
    {
      key: 'kind',
      label: 'Tipo de producto',
      filterLabel: 'Tipo',
      type: 'select',
      span: 'third',
      default: 'single',
      filter: 'tipo',
      options: [
        { value: 'single', label: 'Carta suelta' },
        { value: 'sealed', label: 'Producto sellado' },
        { value: 'accessory', label: 'Accesorio' },
      ],
      hint: 'Sellado: sobres, cajas y decks. Accesorio: fundas, tapetes, carpetas.',
    },
    {
      key: 'cardType',
      label: 'Tipo de carta',
      type: 'select',
      span: 'third',
      filter: 'tipo_carta',
      when: singleCard,
      options: [
        { value: 'monster', label: 'Monstruo' },
        { value: 'spell', label: 'Mágica' },
        { value: 'trap', label: 'Trampa' },
      ],
    },
    {
      key: 'setName',
      label: 'Set o expansión',
      type: 'text',
      max: 120,
      span: 'half',
      hint: 'Ej.: Legend of Blue Eyes White Dragon',
    },
    {
      key: 'printCode',
      label: 'Código de impresión',
      type: 'text',
      max: 20,
      code: true,
      span: 'third',
      when: singleCard,
      hint: 'El de debajo de la imagen. Ej.: LOB-EN001',
    },
    {
      key: 'rarity',
      label: 'Rareza',
      type: 'select',
      span: 'half',
      filter: 'rareza',
      when: singleCard,
      options: [
        { value: 'common', label: 'Common' },
        { value: 'rare', label: 'Rare' },
        { value: 'super', label: 'Super Rare' },
        { value: 'ultra', label: 'Ultra Rare' },
        { value: 'secret', label: 'Secret Rare' },
        { value: 'ultimate', label: 'Ultimate Rare' },
        { value: 'ghost', label: 'Ghost Rare' },
        { value: 'starlight', label: 'Starlight Rare' },
        { value: 'collectors', label: "Collector's Rare" },
        { value: 'quarter_century', label: 'Quarter Century Secret Rare' },
        { value: 'prismatic', label: 'Prismatic Secret Rare' },
        { value: 'platinum_secret', label: 'Platinum Secret Rare' },
        { value: 'gold', label: 'Gold Rare' },
        { value: 'premium_gold', label: 'Premium Gold Rare' },
        { value: 'starfoil', label: 'Starfoil Rare' },
        { value: 'shatterfoil', label: 'Shatterfoil Rare' },
        { value: 'mosaic', label: 'Mosaic Rare' },
      ],
    },
  ],
  optionPresets: [
    { name: 'Estado', values: ['NM', 'LP', 'MP', 'HP', 'DMG'] },
    { name: 'Idioma', values: ['Español', 'Inglés', 'Japonés'] },
    { name: 'Edición', values: ['1ª edición', 'Ilimitada'] },
  ],
} as const satisfies ModuleDefinition;
