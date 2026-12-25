import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    CREATE INDEX personal_places_member_created
      ON library.personal_places (membership_id, created_at DESC, id DESC);
    CREATE INDEX collection_items_review
      ON library.collection_items (collection_id, personal_place_id) WHERE excluded_at IS NOT NULL;
  `)
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql(`
    DROP INDEX library.collection_items_review;
    DROP INDEX library.personal_places_member_created;
  `)
}
