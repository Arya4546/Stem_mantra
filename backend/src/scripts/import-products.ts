/**
 * One-off import of a saved S-One products response (JSON file) into the products tables.
 * Same code path as POST /api/integrations/products, so re-running it is safe (unchanged rows are skipped).
 *
 *   Accepted file formats:  [ {product}, … ]   |   { "products": [ … ] }   |   several S-One pages: [ { "products": [ … ] }, … ]
 *
 *   Local:       npm run products:import -- ./s-one-products.json
 *   Production:  docker cp s-one-products.json <container>:/tmp/p.json
 *                docker exec <container> node dist/scripts/import-products.js /tmp/p.json
 */
import fs from 'fs';
import { prisma } from '../database/prisma';
import { ingestProducts } from '../modules/products/products.ingest';

const CHUNK = 20;

function extract(json: unknown): unknown[] {
  if (Array.isArray(json)) {
    return json.every((x) => x && typeof x === 'object' && 'products' in x) ? json.flatMap((page) => extract(page)) : json;
  }
  if (json && typeof json === 'object' && Array.isArray((json as { products?: unknown }).products)) {
    return (json as { products: unknown[] }).products;
  }
  throw new Error('Expected an array of products or an object with a "products" array');
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) throw new Error('Usage: import-products <file.json>');
  const items = extract(JSON.parse(fs.readFileSync(file, 'utf8')));
  console.log(`Importing ${items.length} products from ${file}…`);

  const totals = { created: 0, updated: 0, unchanged: 0, failed: 0 };
  let imageProblems = 0;
  for (let i = 0; i < items.length; i += CHUNK) {
    const summary = await ingestProducts(items.slice(i, i + CHUNK));
    for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += summary[k];
    for (const r of summary.results) {
      if (!r.errors) continue;
      if (r.status !== 'failed') imageProblems++;
      console.warn(`  ${r.id ?? '?'} (${r.status}): ${r.errors.join('; ')}`);
    }
    console.log(`  ${Math.min(i + CHUNK, items.length)}/${items.length}`);
  }
  console.log(`Done: ${totals.created} created, ${totals.updated} updated, ${totals.unchanged} unchanged, ${totals.failed} failed`);
  if (imageProblems > 0 || totals.failed > 0) {
    console.warn(`⚠ ${imageProblems} product(s) have image problems and ${totals.failed} were rejected (see above). Run the same command again: finished products are skipped and only the problem ones are retried.`);
    process.exitCode = 4;
  }
  await prisma.auditLog.create({
    data: {
      action: 'import',
      entity: 'product',
      summary: `File import: ${totals.created} created, ${totals.updated} updated, ${totals.unchanged} unchanged, ${totals.failed} failed`,
    },
  });
}

main()
  .catch((err) => {
    console.error(`Import failed: ${(err as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
