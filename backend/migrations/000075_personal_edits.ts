import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    ALTER TABLE library.personal_places ADD COLUMN private_revision uuid NOT NULL DEFAULT gen_random_uuid();
    GRANT UPDATE (note, address, category, location) ON library.personal_places TO place_app;
    CREATE FUNCTION library.refresh_private_revision() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      NEW.private_revision := gen_random_uuid();
      RETURN NEW;
    END $$;
    CREATE TRIGGER refresh_private_revision BEFORE UPDATE OF display_name, note, address, category, location, private_rating
      ON library.personal_places FOR EACH ROW EXECUTE FUNCTION library.refresh_private_revision();
    CREATE INDEX personal_tags_by_place ON library.personal_place_tags(membership_id, personal_place_id, tag_id);
  `)
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql(`
    DROP INDEX library.personal_tags_by_place;
    DROP TRIGGER refresh_private_revision ON library.personal_places;
    DROP FUNCTION library.refresh_private_revision();
    REVOKE UPDATE (note, address, category, location) ON library.personal_places FROM place_app;
    ALTER TABLE library.personal_places DROP COLUMN private_revision;
  `)
}
