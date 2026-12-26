import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    CREATE TABLE library.shared_place_labels (
      collection_id uuid NOT NULL, personal_place_id uuid NOT NULL,
      share_item_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
      label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 200),
      PRIMARY KEY (collection_id, personal_place_id),
      FOREIGN KEY (collection_id, personal_place_id)
        REFERENCES library.collection_items(collection_id, personal_place_id) ON DELETE CASCADE
    );
    GRANT SELECT, INSERT, DELETE ON library.shared_place_labels TO place_app;
    ALTER TABLE library.personal_places ADD COLUMN copied_share_item_id uuid;
    CREATE UNIQUE INDEX personal_places_shared_item ON library.personal_places (membership_id, copied_share_item_id)
      WHERE copied_share_item_id IS NOT NULL;
    CREATE FUNCTION library.withdraw_shared_labels() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_TABLE_NAME = 'collections' THEN
        DELETE FROM library.shared_place_labels WHERE collection_id = NEW.id;
      ELSE
        DELETE FROM library.shared_place_labels
          WHERE collection_id = NEW.collection_id AND personal_place_id = NEW.personal_place_id;
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER withdraw_collection_labels AFTER UPDATE OF visibility, publication_id ON library.collections
      FOR EACH ROW WHEN (OLD.visibility IS DISTINCT FROM NEW.visibility OR OLD.publication_id IS DISTINCT FROM NEW.publication_id)
      EXECUTE FUNCTION library.withdraw_shared_labels();
    CREATE TRIGGER withdraw_item_label AFTER UPDATE OF excluded_at ON library.collection_items
      FOR EACH ROW WHEN (NEW.excluded_at IS NOT NULL) EXECUTE FUNCTION library.withdraw_shared_labels();
  `)
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql(`
    DROP TRIGGER withdraw_item_label ON library.collection_items;
    DROP TRIGGER withdraw_collection_labels ON library.collections;
    DROP FUNCTION library.withdraw_shared_labels();
    ALTER TABLE library.personal_places DROP COLUMN copied_share_item_id;
    DROP TABLE library.shared_place_labels;
  `)
}
