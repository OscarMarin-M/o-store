import { NestFactory } from '@nestjs/core';
import { AppModule } from './app/app.module';
import { ProductPhotosService } from './catalog/product-photos.service';
import { ProductsService } from './catalog/products.service';
import { DatabaseService } from './database/database.service';
import { MigrationRunner } from './database/migration-runner';
import { seedDemo } from './demo/seed-demo';
import { seedOStore } from './demo/seed-ostore';
import { MembershipsService } from './memberships/memberships.module';

/**
 * Tareas de mantenimiento que reutilizan los servicios de la API sin levantar
 * el servidor HTTP:
 *   --migrate                       aplica migraciones a platform y a cada tienda
 *   --grant-super-admin <correo>    da el rol super_admin a una cuenta existente
 *   --seed-demo <slug>              carga productos de prueba en una tienda de ropa
 *   --seed-ostore <slug>            convierte una tienda de ropa en O-store (identidad y colección)
 *   --refresh-slugs <slug>          pone a cada producto la dirección de su nombre actual
 *   --prepare-photos <slug>         crea las versiones pequeñas de las fotos que no las tienen
 */
export async function runCli(args: string[]): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    if (args[0] === '--migrate') {
      await migrateAll(app.get(DatabaseService), app.get(MigrationRunner));
    } else if (args[0] === '--grant-super-admin' && args[1]) {
      await app.get(MembershipsService).grantSuperAdmin(args[1]);
      console.log(`${args[1]} ahora es super_admin`);
    } else if (args[0] === '--seed-demo' && args[1]) {
      await seedDemo(app, args[1]);
    } else if (args[0] === '--seed-ostore' && args[1]) {
      await seedOStore(app, args[1]);
    } else if (args[0] === '--refresh-slugs' && args[1]) {
      const changed = await app.get(ProductsService).refreshSlugs(await storeId(app.get(DatabaseService), args[1]));
      console.log(`${changed} productos con dirección nueva en ${args[1]}`);
    } else if (args[0] === '--prepare-photos' && args[1]) {
      const { photos, products, missing } = await app.get(ProductPhotosService).prepareExisting(await storeId(app.get(DatabaseService), args[1]));
      console.log(`${args[1]}: ${photos} fotos preparadas en ${products} productos`);
      for (const path of missing) console.log(`  sin archivo en Storage: ${path}`);
    } else {
      throw new Error(`Comando no reconocido: ${args.join(' ')}`);
    }
  } finally {
    await app.close();
  }
}

async function storeId(database: DatabaseService, slug: string): Promise<string> {
  const store = await database.db.selectFrom('platform.stores').select('id').where('slug', '=', slug).executeTakeFirst();
  if (!store) throw new Error(`No existe la tienda ${slug}`);
  return store.id;
}

async function migrateAll(
  database: DatabaseService,
  runner: MigrationRunner,
): Promise<void> {
  const report = (target: string, applied: string[]) =>
    console.log(
      applied.length
        ? `${target}: aplicadas ${applied.join(', ')}`
        : `${target}: al día`,
    );

  report(
    'platform',
    await database.db
      .transaction()
      .execute((trx) => runner.migratePlatform(trx)),
  );

  const stores = await database.db
    .selectFrom('platform.stores')
    .select(['schemaName', 'modules', 'dbUrl'])
    .orderBy('schemaName')
    .execute();
  for (const store of stores) {
    report(
      store.schemaName,
      await database
        .forStore(store)
        .transaction()
        .execute((trx) =>
          runner.migrateTenant(trx, store.schemaName, store.modules),
        ),
    );
  }
}
