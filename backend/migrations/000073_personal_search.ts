import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    ALTER TABLE library.personal_places
      ADD COLUMN address text CHECK (length(address) BETWEEN 1 AND 500),
      ADD COLUMN category text CHECK (length(category) BETWEEN 1 AND 300),
      ADD COLUMN location geometry(Point,4326),
      ADD COLUMN private_rating numeric(2,1) CHECK (private_rating BETWEEN 0.1 AND 5);
    GRANT UPDATE (private_rating) ON library.personal_places TO place_app;
    CREATE TABLE library.personal_place_tags (
      membership_id uuid NOT NULL, personal_place_id uuid NOT NULL,
      tag_id uuid NOT NULL REFERENCES library.tags(id) ON DELETE CASCADE,
      PRIMARY KEY (membership_id, tag_id, personal_place_id),
      FOREIGN KEY (membership_id, personal_place_id)
        REFERENCES library.personal_places(membership_id, id) ON DELETE CASCADE
    );
    GRANT SELECT, INSERT, DELETE ON library.personal_place_tags TO place_app;
    CREATE INDEX personal_places_member_location ON library.personal_places USING gist
      ((location::geography)) WHERE location IS NOT NULL;
    CREATE INDEX collection_items_member_active_collection
      ON library.collection_items (membership_id, collection_id, personal_place_id) WHERE excluded_at IS NULL;
    CREATE INDEX place_tags_member_tag ON library.place_tags (membership_id, tag_id, canonical_place_id);
    CREATE VIEW search.library_places_v1 AS
      SELECT place_id, display_name, area_label, primary_taxonomy_label, taxonomy_keys, location
      FROM search.place_documents;
    CREATE VIEW visits.library_visits_v1 AS
      SELECT membership_id, personal_place_id, canonical_place_id, visited_at FROM visits.visit_occurrences;
    GRANT SELECT ON search.library_places_v1, visits.library_visits_v1 TO place_app;
  `)
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql(`
    DROP VIEW visits.library_visits_v1, search.library_places_v1;
    DROP INDEX library.place_tags_member_tag, library.collection_items_member_active_collection,
      library.personal_places_member_location;
    DROP TABLE library.personal_place_tags;
    ALTER TABLE library.personal_places DROP COLUMN private_rating, DROP COLUMN location,
      DROP COLUMN category, DROP COLUMN address;
  `)
}
