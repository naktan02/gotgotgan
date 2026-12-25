import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.noTransaction()
  pgm.sql(`
    CREATE INDEX CONCURRENTLY search_place_documents_name_trgm
      ON search.place_documents USING gin (lower(normalize(display_name, NFKC)) gin_trgm_ops);
  `)
}

export function down(): void {
  throw new Error('Catalog name search index migration is forward-only.')
}
