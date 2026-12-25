import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    ALTER TABLE search.place_documents ADD COLUMN is_visible boolean NOT NULL DEFAULT true;
    COMMENT ON COLUMN search.place_documents.is_visible IS
      'Search projection visibility; retired and redirected identities remain hidden without deleting evidence.';

    CREATE FUNCTION search.guard_catalog_identity_insert() RETURNS trigger
      LANGUAGE plpgsql SET search_path = pg_catalog
      AS $function$
      DECLARE identity_status text;
      BEGIN
        -- Canonical row first, then the Search tuple, including INSERT ON CONFLICT.
        SELECT status INTO identity_status FROM places.canonical_places WHERE id=NEW.place_id FOR SHARE;
        IF FOUND OR NEW.canonical_profile_revision IS NOT NULL THEN
          NEW.is_visible := NEW.is_visible AND COALESCE(identity_status='active',false);
        END IF;
        RETURN NEW;
      END
      $function$;
    REVOKE ALL ON FUNCTION search.guard_catalog_identity_insert() FROM PUBLIC;
    CREATE TRIGGER guard_catalog_identity_insert BEFORE INSERT ON search.place_documents
      FOR EACH ROW EXECUTE FUNCTION search.guard_catalog_identity_insert();

    CREATE FUNCTION search.preserve_hidden_catalog_identity() RETURNS trigger
      LANGUAGE plpgsql SET search_path = pg_catalog
      AS $function$ BEGIN
        -- No Places lock here: metadata updates already own the Search tuple.
        NEW.is_visible := OLD.is_visible AND NEW.is_visible;
        RETURN NEW;
      END $function$;
    REVOKE ALL ON FUNCTION search.preserve_hidden_catalog_identity() FROM PUBLIC;
    CREATE TRIGGER preserve_hidden_catalog_identity BEFORE UPDATE ON search.place_documents
      FOR EACH ROW EXECUTE FUNCTION search.preserve_hidden_catalog_identity();

    CREATE FUNCTION search.hide_inactive_catalog_identity() RETURNS trigger
      LANGUAGE plpgsql SET search_path = pg_catalog
      AS $function$ BEGIN
        UPDATE search.place_documents SET is_visible=false WHERE place_id=NEW.id AND is_visible;
        RETURN NEW;
      END $function$;
    REVOKE ALL ON FUNCTION search.hide_inactive_catalog_identity() FROM PUBLIC;
    CREATE TRIGGER hide_inactive_catalog_identity AFTER UPDATE OF status ON places.canonical_places
      FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status<>'active')
      EXECUTE FUNCTION search.hide_inactive_catalog_identity();

    UPDATE search.place_documents AS document SET is_visible=false
      FROM places.canonical_places AS place WHERE place.id=document.place_id AND place.status<>'active';
  `)
}

export function down(): void {
  throw new Error('Restore catalog visibility with a forward migration.')
}
