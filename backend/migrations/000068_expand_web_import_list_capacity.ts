import type { MigrationBuilder } from 'node-pg-migrate'

function setListLimit(pgm: MigrationBuilder, limit: 500 | 2000) {
  pgm.sql(`
    ALTER TABLE transfers.web_import_acquisition_items
      DROP CONSTRAINT web_import_acquisition_items_item_count_check,
      ADD CONSTRAINT web_import_acquisition_items_item_count_check
        CHECK (item_count BETWEEN 0 AND ${limit});
  `)
}

export function up(pgm: MigrationBuilder): void {
  setListLimit(pgm, 2000)
}

export function down(pgm: MigrationBuilder): void {
  // Reject rollback while larger lists exist. Never truncate a member's results.
  setListLimit(pgm, 500)
}
