import { z } from 'zod';
import type { OtaProductCardDto, OtaProductDto } from './assistant';
import type { Currency } from './index';
import type { SizeGuideDto } from './modules/size-guides';
import type { ModuleData } from './modules/fields';

/*
 * Catálogo de la tienda pública. Sin datos internos (stock exacto, borradores,
 * costos): solo lo que el cliente necesita para elegir y comprar.
 */

/** Orden del catálogo, con nombres que la tienda puede poner en la URL. */
export const STOREFRONT_SORTS = ['new', 'price_asc', 'price_desc', 'name'] as const;
export type StorefrontSort = (typeof STOREFRONT_SORTS)[number];

export const STOREFRONT_PAGE_SIZE = 24;

/** Lista por cursor: la tienda pide "los siguientes" (scroll infinito), sin números de página. */
export const storefrontQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  /** Slug de categoría (incluye sus subcategorías). */
  category: z.string().trim().max(80).optional(),
  sort: z.enum(STOREFRONT_SORTS).default('new'),
  /** Solo productos en oferta (con «precio antes»). */
  sale: z.stringbool().optional(),
  /** El nextCursor de la página anterior; vacío = la primera. */
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(60).default(STOREFRONT_PAGE_SIZE),
});
export type StorefrontQuery = z.infer<typeof storefrontQuerySchema>;

export interface CursorPage<T> {
  items: T[];
  /** null = no hay más. */
  nextCursor: string | null;
}

/** Tarjeta de producto en la lista. */
export interface ProductCardDto {
  id: string;
  slug: string;
  name: string;
  /** Precio más bajo en BOB (con variantes de distinto precio, "desde"). */
  priceFrom: number;
  /** Precio más alto en BOB; igual a priceFrom si no varía. */
  priceTo: number;
  /** Oferta: «precio antes» en BOB, para tacharlo; null = sin oferta. */
  compareAtBob: number | null;
  coverUrl: string | null;
  /** Segunda foto, para mostrarla al pasar el cursor. */
  hoverUrl: string | null;
  /** Hay algo que comprar (stock o bajo pedido). */
  available: boolean;
  categoryId: string | null;
}

export interface PublicVariantDto {
  id: string;
  /** En el orden de optionNames. */
  optionValues: string[];
  priceBob: number;
  available: boolean;
  /** Cuántas quedan si son pocas (3 o menos); null = hay de sobra o es bajo pedido. */
  fewLeft: number | null;
}

/** Un dato de módulo listo para mostrar: "Corte: Unisex". */
export interface PublicModuleFieldDto {
  key: string;
  label: string;
  /** Texto para mostrar (etiquetas de opciones, unidades, listas unidas). */
  text: string;
}

export interface PublicProductDto {
  id: string;
  slug: string;
  code: string;
  name: string;
  description: string | null;
  images: string[];
  /** Valor de la opción de fotos (p. ej. el color) de cada foto, en el orden de images; null = vale para todos. */
  imageValues: (string | null)[];
  /** Precio base en BOB y el original (si era en dólares, para mostrarlo también). */
  priceBob: number;
  price: number;
  /** Oferta: «precio antes» en BOB, para tacharlo; null = sin oferta. */
  compareAtBob: number | null;
  currency: Currency;
  optionNames: string[];
  variants: PublicVariantDto[];
  /** Sin variantes: disponibilidad del producto. */
  available: boolean;
  fewLeft: number | null;
  madeToOrder: boolean;
  category: { name: string; slug: string; parent: { name: string; slug: string } | null } | null;
  /** Datos de módulos con valor, listos para mostrar, en el orden de su definición. */
  details: PublicModuleFieldDto[];
  /** Datos de módulos en crudo (personalizable, zonas…) para que la tienda decida. */
  modules: Partial<Record<string, ModuleData>>;
  /** Guía de tallas del producto, si el módulo de ropa la tiene. */
  sizeGuide: Omit<SizeGuideDto, 'id' | 'productCount' | 'updatedAt'> | null;
  /** Promociones vigentes en las que entra este producto. */
  promotions: { name: string; endsOn: string | null }[];
}

/** Ota lee el catálogo: si una respuesta deja de tener lo que necesita, no compila aquí. */
type Has<Need, Full extends Need> = Full;
export type OtaReadsCatalog = [Has<OtaProductCardDto, ProductCardDto>, Has<OtaProductDto, PublicProductDto>];

export interface PublicCategoryDto {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  /** Productos publicados en ella y sus subcategorías. */
  productCount: number;
}

/** Umbral para avisar "quedan pocas". */
export const FEW_LEFT = 3;
