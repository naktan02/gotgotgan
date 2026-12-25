import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    ALTER TABLE library.import_source_list_bindings
      ADD COLUMN one_shot_method text CHECK (
        one_shot_method IS NULL OR (import_source_kind = 'one-shot'
          AND one_shot_method IN ('shared-link', 'remote-browser'))
      );
    CREATE UNIQUE INDEX personal_import_list_identity ON library.import_source_list_bindings
      (owner_membership_id, provider_key, one_shot_method, source_list_id)
      WHERE one_shot_method IS NOT NULL;

    -- The immutable transfer plan owns the snapshot, source, order and version.
    -- Keep just the correspondence and the decision as of this import.
    CREATE TABLE library.personal_import_items (
      plan_id uuid NOT NULL,
      binding_source_id uuid NOT NULL,
      source_list_id text NOT NULL,
      source_item_id text NOT NULL,
      collection_id uuid NOT NULL,
      personal_place_id uuid NOT NULL,
      was_excluded boolean NOT NULL,
      PRIMARY KEY (plan_id, source_list_id, source_item_id),
      FOREIGN KEY (collection_id, personal_place_id)
        REFERENCES library.collection_items(collection_id, personal_place_id) ON DELETE CASCADE
    );
    CREATE INDEX personal_import_items_membership ON library.personal_import_items
      (collection_id, personal_place_id, plan_id);
    CREATE INDEX personal_import_item_identity ON library.personal_import_items
      (binding_source_id, source_list_id, source_item_id);
    GRANT SELECT, INSERT ON library.personal_import_items TO place_app;
  `)
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql(`
    DROP TABLE library.personal_import_items;
    ALTER TABLE library.import_source_list_bindings DROP COLUMN one_shot_method;
  `)
}
