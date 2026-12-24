import { z } from 'zod';
import { reservedColorIssue } from './colors';
import { listQuerySchema, type Page } from './lists';
import { STORE_MODULES, productModulesSchema, type ProductModules } from './modules';

// ---- Roles ----

export const ROLES = ['super_admin', 'store_owner', 'store_staff'] as const;
export type Role = (typeof ROLES)[number];

/** Roles que se asignan dentro de una tienda (super_admin es de plataforma). */
export const STORE_ROLES = ['store_owner', 'store_staff'] as const;
export type StoreRole = (typeof STORE_ROLES)[number];

// ---- Esquemas de entrada (validan en la API y en los formularios) ----

const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Color hexadecimal de 6 dígitos, por ejemplo #1a2b3c');

/** Color de marca (principal o secundario): además, no puede confundirse con uno reservado. */
const brandColor = hexColor.superRefine((value, ctx) => {
  const issue = reservedColorIssue(value);
  if (issue?.level === 'blocked') ctx.addIssue({ code: 'custom', message: issue.message });
});

const modules = z
  .array(z.enum(STORE_MODULES))
  .transform((list) => [...new Set(list)]);

export const createStoreSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  slug: z
    .string()
    .regex(
      /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/,
      'De 3 a 40 caracteres: minúsculas, números y guiones; empieza con letra',
    ),
  modules: modules.default([]),
  /** Vacíos = DEFAULT_STORE_PRIMARY y un tono parecido. */
  colorPrimary: brandColor.optional(),
  colorAccent: brandColor.optional(),
});
export type CreateStoreInput = z.infer<typeof createStoreSchema>;

/** Usuario de una red social, sin @: o.store. Vacío = sin red. */
const socialHandle = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim().replace(/^@/, '') || null : v),
  z.string().regex(/^[A-Za-z0-9._]{1,30}$/, 'Solo letras, números, punto y guion bajo. Ej.: o.store').nullable(),
);

export const updateStoreSchema = z.strictObject({
  name: z.string().trim().min(1).max(80).optional(),
  logoPath: z.string().max(300).nullable().optional(),
  /** Icono cuadrado de la pestaña del navegador. */
  iconPath: z.string().max(300).nullable().optional(),
  /** Frase corta que acompaña al nombre: "Guiños para los que entienden". */
  tagline: z.preprocess((v) => (typeof v === 'string' ? v.trim() || null : v), z.string().max(120).nullable()).optional(),
  instagram: socialHandle.optional(),
  tiktok: socialHandle.optional(),
  /** WhatsApp de la tienda: el cliente le escribe desde su pedido. */
  whatsapp: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim() || null : v),
    z.string().regex(/^\+?[0-9][0-9 ()-]{5,19}$/, 'Solo números, espacios y +. Ej.: 71234567').nullable(),
  ).optional(),
  colorPrimary: brandColor.optional(),
  colorAccent: brandColor.optional(),
  colorBackground: hexColor.optional(),
  theme: z.record(z.string(), z.unknown()).optional(),
});
export type UpdateStoreInput = z.infer<typeof updateStoreSchema>;

export const setStoreEnabledSchema = z.strictObject({ enabled: z.boolean() });
export type SetStoreEnabledInput = z.infer<typeof setStoreEnabledSchema>;

export const setStoreModulesSchema = z.strictObject({ modules });
export type SetStoreModulesInput = z.infer<typeof setStoreModulesSchema>;

/**
 * Opciones de una tienda que activa la plataforma (no son módulos de producto).
 * 'team': Equipo, para que el dueño dé acceso a más personas.
 * 'assistant': WhatsApp con Ota (servicio aparte, whatsapp-assistant).
 */
export const STORE_FEATURES = ['team', 'assistant', 'assistant_owner'] as const;
export type StoreFeature = (typeof STORE_FEATURES)[number];
export const STORE_FEATURE_INFO: Record<StoreFeature, { label: string; description: string }> = {
  team: {
    label: 'Equipo',
    description: 'El dueño puede invitar a más personas (dueños o personal). Sin esto, solo administran quienes asignes tú.',
  },
  assistant: {
    label: 'WhatsApp con Ota',
    description: 'Bandeja de WhatsApp y asistente Ota que responde consultas, arma carritos y avisa de los pedidos. Es un producto de pago aparte.',
  },
  assistant_owner: {
    label: 'Ota para el dueño',
    description: 'El dueño consulta su tienda escribiendo a Ota por WhatsApp: ventas, pedidos y stock. Solo lectura. Necesita «WhatsApp con Ota».',
  },
};

export const setStoreFeaturesSchema = z.strictObject({
  features: z.array(z.enum(STORE_FEATURES)).transform((list) => [...new Set(list)]),
});
export type SetStoreFeaturesInput = z.infer<typeof setStoreFeaturesSchema>;

const domain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(localhost|([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$/,
    'Dominio sin protocolo ni puerto, por ejemplo tienda.com',
  );

export const createDomainSchema = z.strictObject({
  domain,
  isPrimary: z.boolean().default(false),
});
export type CreateDomainInput = z.infer<typeof createDomainSchema>;

export const updateDomainSchema = z.strictObject({
  /** false: deja de ser el principal y el subdominio de la plataforma vuelve a serlo. */
  isPrimary: z.boolean().optional(),
  /** Solo lo aplica un super_admin. Quitar la verificación también le quita el principal. */
  verified: z.boolean().optional(),
});
export type UpdateDomainInput = z.infer<typeof updateDomainSchema>;

export const logoUploadSchema = z.strictObject({
  extension: z.enum(['png', 'jpg', 'jpeg', 'webp']),
});
export type LogoUploadInput = z.infer<typeof logoUploadSchema>;

export const addMemberSchema = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email({ error: 'Escribe un correo válido. Ej.: ana@gmail.com' })),
  role: z.enum(STORE_ROLES),
});
export type AddMemberInput = z.infer<typeof addMemberSchema>;

export const updateMemberSchema = z.strictObject({ role: z.enum(STORE_ROLES) });
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

// ---- Respuestas de la API ----

export interface StoreDto {
  id: string;
  slug: string;
  name: string;
  enabled: boolean;
  modules: string[];
  /** Opciones activadas por la plataforma (ver STORE_FEATURES). */
  features: StoreFeature[];
  schemaName: string;
  /** Subdominio incluido: <slug>.<dominio de la plataforma>. Siempre activo. */
  platformDomain: string;
  logoPath: string | null;
  logoUrl: string | null;
  iconPath: string | null;
  iconUrl: string | null;
  tagline: string | null;
  instagram: string | null;
  tiktok: string | null;
  whatsapp: string | null;
  colorPrimary: string;
  colorAccent: string;
  colorBackground: string;
  theme: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface StoreDomainDto {
  id: string;
  storeId: string;
  domain: string;
  isPrimary: boolean;
  verified: boolean;
  /** Registro TXT que el dueño debe crear para verificar el dominio. */
  verificationName: string;
  verificationValue: string;
  createdAt: string;
}

export interface MemberDto {
  id: string;
  userId: string;
  email: string | null;
  role: StoreRole;
  /** Aún no ha entrado nunca (invitación sin aceptar). */
  pending: boolean;
  createdAt: string;
}

export interface MembershipDto {
  storeId: string | null;
  role: Role;
}

/** Configuración pública para los front (GET /api/public/config). */
export interface ClientConfigDto {
  supabaseUrl: string;
  supabasePublishableKey: string;
}

export interface MeDto {
  id: string;
  email: string | null;
  /** Nombre de la cuenta, si lo tiene (las de Google lo traen). */
  name: string | null;
  isSuperAdmin: boolean;
  memberships: MembershipDto[];
}

export interface LogoUploadDto {
  bucket: string;
  path: string;
  token: string;
  signedUrl: string;
}

/** Lo que una tienda pública necesita para pintarse; sin datos internos. */
export interface PublicStoreDto {
  id: string;
  slug: string;
  name: string;
  /**
   * Dirección canónica: el dominio propio principal (verificado) o, si no hay,
   * el subdominio de la plataforma. Si el host pedido es otro, la tienda
   * redirige aquí con un 302 (server.ts de la tienda).
   */
  primaryDomain: string;
  modules: string[];
  logoUrl: string | null;
  /** Favicon; si no hay, la tienda usa el logo. */
  iconUrl: string | null;
  tagline: string | null;
  /** Usuarios sin @. */
  instagram: string | null;
  tiktok: string | null;
  whatsapp: string | null;
  colorPrimary: string;
  colorAccent: string;
  colorBackground: string;
  theme: Record<string, unknown>;
}

// ---- Catálogo ----

export const CURRENCIES = ['BOB', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const PRODUCT_STATUSES = ['draft', 'active', 'archived'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

const productCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{0,39}$/, 'Letras, números y guiones, hasta 40 caracteres');

const money = z.number({ error: 'Escribe un importe, por ejemplo 120 o 15,50' }).min(0, 'No puede ser negativo').max(9_999_999_999.99).multipleOf(0.01, 'Máximo dos decimales');
const stock = z.number({ error: 'Escribe un número entero, 0 o más' }).int('Debe ser un número entero').min(0, 'No puede ser negativo');

export const variantInputSchema = z.strictObject({
  /** Valores en el orden de optionNames: ["M", "Negro"]. */
  optionValues: z.array(z.string().trim().min(1).max(40)).min(1).max(3),
  /** null = usa el precio del producto. */
  price: money.nullable().default(null),
  stock: stock.default(0),
  /** Stock que mostraba el formulario al abrirse (ver productInputSchema.stockBase). */
  stockBase: stock.optional(),
});
export type VariantInput = z.infer<typeof variantInputSchema>;

/** Fotos por producto: alcanza para 6 colores con 2 fotos cada uno, y algunas más. */
export const MAX_PRODUCT_IMAGES = 24;

export const productInputSchema = z
  .strictObject({
    name: z.string().trim().min(1, 'Escribe el nombre').max(160),
    /** Vacío = se genera con el prefijo de la tienda. */
    code: productCode.optional(),
    description: z.string().trim().max(5000).nullable().default(null),
    price: money,
    /** Oferta: «precio antes», tachado en la tienda. Misma moneda que el precio; mayor que él y que el de cada variante. */
    compareAtPrice: money.nullable().default(null),
    priceCurrency: z.enum(CURRENCIES).default('BOB'),
    /** Solo cuenta si el producto no tiene variantes ni es bajo pedido. */
    stock: stock.default(0),
    /**
     * Al editar: stock que mostraba el formulario al abrirse. Si no se tocó, se
     * conserva el de la base (pudo venderse algo mientras tanto); si se tocó y
     * la base también cambió, la API responde 409 en vez de pisar la venta.
     */
    stockBase: stock.optional(),
    /** Se fabrica al comprar: no lleva stock y nunca se agota. */
    madeToOrder: z.boolean().default(false),
    status: z.enum(PRODUCT_STATUSES).default('draft'),
    categoryId: z.uuid().nullable().default(null),
    /** Rutas en Storage; la primera es la portada. */
    images: z.array(z.string().max(300)).max(MAX_PRODUCT_IMAGES, `Hasta ${MAX_PRODUCT_IMAGES} fotos`).default([]),
    /** Color (u otro valor de la opción de fotos) que muestra cada foto: { ruta: "Negro" }. Sin entrada, vale para todos. */
    imageValues: z.record(z.string().max(300), z.string().trim().min(1).max(40)).default({}),
    optionNames: z.array(z.string().trim().min(1).max(30)).max(3).default([]),
    variants: z.array(variantInputSchema).max(100).default([]),
    /** Datos propios de los módulos de la tienda (ver modules/). */
    modules: productModulesSchema,
  })
  .superRefine((p, ctx) => {
    const names = p.optionNames.map((n) => n.toLowerCase());
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: 'custom', path: ['optionNames'], message: 'Las opciones no pueden repetirse' });
    }
    const seen = new Set<string>();
    p.variants.forEach((v, i) => {
      if (v.optionValues.length !== p.optionNames.length) {
        ctx.addIssue({ code: 'custom', path: ['variants', i], message: 'Cada variante necesita un valor por opción' });
      }
      const key = v.optionValues.map((x) => x.toLowerCase()).join('\u0000');
      if (seen.has(key)) {
        ctx.addIssue({ code: 'custom', path: ['variants', i], message: 'Esta combinación está repetida' });
      }
      seen.add(key);
    });
    if (p.compareAtPrice !== null) {
      const highest = Math.max(p.price, ...p.variants.map((v) => v.price ?? p.price));
      if (p.compareAtPrice <= highest) {
        ctx.addIssue({
          code: 'custom',
          path: ['compareAtPrice'],
          message: highest > p.price ? 'Debe ser mayor que el precio de cada variante' : 'Debe ser mayor que el precio',
        });
      }
    }
    if (p.optionNames.length && !p.variants.length) {
      ctx.addIssue({ code: 'custom', path: ['variants'], message: 'Añade al menos una variante o quita las opciones' });
    }
  });
export type ProductInput = z.infer<typeof productInputSchema>;

// ---- Importar productos ----

/**
 * Importar productos desde una hoja de cálculo. El admin lee el archivo y arma los
 * productos; la API los revisa con las mismas reglas que el formulario y los guarda.
 * Viajan por lotes: el admin puede enseñar el avance y ninguna petición es enorme.
 */

/** Productos por petición. */
export const IMPORT_BATCH = 50;

export const importProductSchema = z.strictObject({
  /** Fila de la hoja donde empieza, para señalarla. */
  row: z.number().int().min(1),
  /** Categoría por su nombre: ["Poleras", "Anime"]. Vacío = sin categoría. */
  category: z.array(z.string().trim().min(1).max(80)).max(2).default([]),
  product: productInputSchema,
});
export type ImportProductInput = z.infer<typeof importProductSchema>;

export const importProductsSchema = z.strictObject({
  /** true = solo revisar; no guarda nada. */
  dryRun: z.boolean(),
  products: z.array(importProductSchema).min(1).max(IMPORT_BATCH),
});
export type ImportProductsInput = z.infer<typeof importProductsSchema>;

/** ready = se puede importar; created = guardado; exists = ya estaba (se salta); error = no se puede. */
export type ImportStatus = 'ready' | 'created' | 'exists' | 'error';

export interface ImportResultDto {
  row: number;
  name: string;
  status: ImportStatus;
  /** Por qué no se importa (exists, error). */
  message: string | null;
  code: string | null;
  productStatus: ProductStatus | null;
}

export interface ImportProductsDto {
  results: ImportResultDto[];
  /** Categorías que no existían: «Poleras › Anime». Se crean al importar. */
  newCategories: string[];
}

/** Campos por los que se puede ordenar la lista de productos. */
export const PRODUCT_SORTS = ['updatedAt', 'name', 'code', 'stock'] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export const productListQuerySchema = listQuerySchema(PRODUCT_SORTS, {
  sort: 'updatedAt',
  dir: 'desc',
}).extend({
  status: z.enum(PRODUCT_STATUSES).optional(),
  /** Id de categoría (incluye sus subcategorías) o 'none' para los que no tienen. */
  categoryId: z.union([z.uuid(), z.literal('none')]).optional(),
});
export type ProductListQuery = z.infer<typeof productListQuerySchema>;

export const productImageUploadSchema = z.strictObject({
  extension: z.enum(['png', 'jpg', 'jpeg', 'webp']),
});
export type ProductImageUploadInput = z.infer<typeof productImageUploadSchema>;

export const productImageReadySchema = z.strictObject({ path: z.string().max(200) });
export type ProductImageReadyInput = z.infer<typeof productImageReadySchema>;

export const updateStoreSettingsSchema = z.strictObject({
  currency: z.enum(CURRENCIES).optional(),
  /** Horas que espera un pedido online sin pagar antes de cancelarse; null = no vence. */
  unpaidOrderHours: z.number().int('Un número entero de horas').min(1, 'Al menos 1 hora').max(720, 'Máximo 720 horas (30 días)').nullable().optional(),
  productCodePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,8}$/, 'De 1 a 8 letras o números, sin espacios')
    .optional(),
});
export type UpdateStoreSettingsInput = z.infer<typeof updateStoreSettingsSchema>;

export interface StoreSettingsDto {
  currency: Currency;
  productCodePrefix: string;
  unpaidOrderHours: number | null;
}

export interface ProductVariantDto {
  id: string;
  code: string;
  optionValues: string[];
  price: number | null;
  stock: number;
}

export interface ProductImageDto {
  path: string;
  url: string;
}

export interface ProductDto {
  id: string;
  code: string;
  name: string;
  slug: string;
  description: string | null;
  price: number;
  compareAtPrice: number | null;
  priceCurrency: Currency;
  stock: number;
  madeToOrder: boolean;
  status: ProductStatus;
  categoryId: string | null;
  images: ProductImageDto[];
  /** Ver ProductInput.imageValues. */
  imageValues: Record<string, string>;
  optionNames: string[];
  variants: ProductVariantDto[];
  /** Un objeto por módulo activo de la tienda, con todos sus campos. */
  modules: ProductModules;
  createdAt: string;
  updatedAt: string;
}

export interface ProductListItemDto {
  id: string;
  code: string;
  name: string;
  status: ProductStatus;
  price: number;
  compareAtPrice: number | null;
  priceCurrency: Currency;
  /** Stock del producto o suma de sus variantes. */
  totalStock: number;
  madeToOrder: boolean;
  variantCount: number;
  categoryId: string | null;
  coverUrl: string | null;
  updatedAt: string;
}

export type ProductListDto = Page<ProductListItemDto>;

/** Dónde subir una foto; después se avisa a `image-ready` con esta misma ruta. */
export interface ProductImageUploadDto {
  path: string;
  signedUrl: string;
}

/** Foto con sus versiones pequeñas (`photos.ts`): la ruta que se guarda en el producto. */
export interface ProductImageReadyDto {
  path: string;
}

/** Tipo de cambio oficial: 1 USD = rate BOB. */
export interface ExchangeRateDto {
  base: 'USD';
  quote: 'BOB';
  rate: number;
  /** De dónde salió: 'bcb' (tipo oficial del Banco Central) o 'manual' (USD_BOB_RATE, respaldo). */
  source: string;
  fetchedAt: string;
}

export const setProductStatusSchema = z.strictObject({ status: z.enum(PRODUCT_STATUSES) });
export type SetProductStatusInput = z.infer<typeof setProductStatusSchema>;

// ---- Categorías ----

const categorySlug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Solo minúsculas, números y guiones, sin espacios')
  .max(80);

/** Dos niveles: categoría y subcategoría (parentId apunta a una de primer nivel). */
export const categoryInputSchema = z.strictObject({
  name: z.string().trim().min(1, 'Escribe el nombre').max(80),
  /** Vacío = se genera desde el nombre. */
  slug: categorySlug.optional(),
  parentId: z.uuid().nullable().default(null),
});
export type CategoryInput = z.infer<typeof categoryInputSchema>;

/** Nuevo orden de las categorías hermanas (mismo padre), de primera a última. */
export const reorderCategoriesSchema = z.strictObject({
  ids: z.array(z.uuid()).min(1).max(500),
});
export type ReorderCategoriesInput = z.infer<typeof reorderCategoriesSchema>;

export interface CategoryDto {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  position: number;
  /** Productos no archivados asignados directamente a esta categoría. */
  productCount: number;
}
export * from './codes';
export * from './colors';
export * from './lists';
export * from './errors';
export * from './modules';
export * from './customers';
export * from './order-number';
export * from './orders';
export * from './returns';
export * from './expenses';
export * from './plans';
export * from './promotions';
export * from './promotion-text';
export * from './order-limits';
export * from './inventory';
export * from './purchases';
export * from './designs';
export * from './photos';
export * from './delivery';
export * from './storefront';
export * from './emblems';
export * from './blank-prices';
export * from './emblem-svg';
export * from './garments';
export * from './payments';
export * from './variants';
export * from './offers';
export * from './reports';
export * from './order-messages';
export * from './assistant';
export * from './cart-link';
export * from './http-security';

// ---- Migraciones pendientes (Plataforma, solo super_admin) ----

export interface PendingMigrationsSchemaDto {
  /** `platform` o `tenant_<slug>`. */
  schema: string;
  /** Nombre de la tienda; null para platform. */
  storeName: string | null;
  /** Claves como en schema_migrations: `tenant/base/0012_counter_and_stock.sql`. */
  pending: string[];
}

export interface PendingMigrationsDto {
  /** Solo los esquemas con algo pendiente. */
  schemas: PendingMigrationsSchemaDto[];
  /** Comando que junta todo en db/sql-editor/pendiente.sql; null si no falta nada. */
  command: string | null;
}
