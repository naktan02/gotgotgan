import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    ALTER TABLE search.place_documents ADD COLUMN attributions jsonb NOT NULL DEFAULT '[]'::jsonb
      CHECK (jsonb_typeof(attributions)='array' AND jsonb_array_length(attributions)<=10);
    COMMENT ON COLUMN search.place_documents.attributions IS
      'Public source labels and links derived only from the facts selected in this canonical profile revision.';
  `)
}

export function down(): void {
  throw new Error('Catalog attribution migration is forward-only.')
}
