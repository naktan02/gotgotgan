import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    ALTER TABLE search.place_documents ADD COLUMN operational_status text
      CHECK (operational_status IN ('operating','temporarily-closed','permanently-closed','unknown'));
    CREATE TABLE search.catalog_projection_checkpoints (
      consumer_key text PRIMARY KEY CHECK (length(consumer_key) BETWEEN 1 AND 128),
      after_sequence bigint NOT NULL DEFAULT 0 CHECK (after_sequence >= 0),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    GRANT SELECT, INSERT, UPDATE ON search.catalog_projection_checkpoints TO place_app;
    CREATE TABLE search.catalog_projection_repairs (
      place_id uuid PRIMARY KEY REFERENCES places.canonical_places(id),
      generation uuid NOT NULL,
      requested_at timestamptz NOT NULL DEFAULT now()
    );
    GRANT SELECT, INSERT, UPDATE, DELETE ON search.catalog_projection_repairs TO place_app;
    CREATE FUNCTION search.lock_catalog_change_feed() RETURNS void
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
      AS $function$ BEGIN
        LOCK TABLE places.canonical_place_catalog_changes IN SHARE MODE;
      END $function$;
    REVOKE ALL ON FUNCTION search.lock_catalog_change_feed() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION search.lock_catalog_change_feed() TO place_app;
  `)
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql(`
    DROP FUNCTION search.lock_catalog_change_feed();
    DROP TABLE search.catalog_projection_repairs;
    DROP TABLE search.catalog_projection_checkpoints;
    ALTER TABLE search.place_documents DROP COLUMN operational_status;
  `)
}
