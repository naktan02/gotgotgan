import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    CREATE TABLE library.personal_places (
      membership_id uuid NOT NULL REFERENCES access.memberships(id),
      id uuid NOT NULL DEFAULT gen_random_uuid(),
      canonical_place_id uuid REFERENCES places.canonical_places(id) ON DELETE SET NULL,
      display_name text CHECK (length(btrim(display_name)) BETWEEN 1 AND 200),
      note text CHECK (length(note) <= 4000),
      created_at timestamptz NOT NULL,
      PRIMARY KEY (membership_id, id),
      CHECK (display_name IS NOT NULL OR canonical_place_id IS NOT NULL)
    );

    CREATE UNIQUE INDEX personal_places_member_canonical
      ON library.personal_places (membership_id, canonical_place_id) WHERE canonical_place_id IS NOT NULL;

    CREATE TABLE library.personal_place_sources (
      membership_id uuid NOT NULL,
      provider_key text NOT NULL CHECK (provider_key IN ('naver', 'google', 'kakao')),
      provider_place_id text NOT NULL CHECK (length(btrim(provider_place_id)) BETWEEN 1 AND 512),
      personal_place_id uuid NOT NULL,
      PRIMARY KEY (membership_id, provider_key, provider_place_id),
      FOREIGN KEY (membership_id, personal_place_id)
        REFERENCES library.personal_places(membership_id, id) ON DELETE CASCADE
    );

    ALTER TABLE visits.visit_occurrences
      ADD COLUMN personal_place_id uuid,
      ALTER COLUMN canonical_place_id DROP NOT NULL,
      ADD CHECK (num_nonnulls(canonical_place_id, personal_place_id) = 1),
      ADD FOREIGN KEY (membership_id, personal_place_id)
        REFERENCES library.personal_places(membership_id, id);
    DROP INDEX visits.visit_occurrences_member_place_time;
    CREATE INDEX visit_occurrences_member_place_time
      ON visits.visit_occurrences (membership_id, canonical_place_id, visited_at DESC, id)
      WHERE canonical_place_id IS NOT NULL;
    CREATE INDEX visit_occurrences_member_personal_time
      ON visits.visit_occurrences (membership_id, personal_place_id, visited_at DESC, id)
      WHERE personal_place_id IS NOT NULL;

    -- Preserve the actual rows, their order and the provenance reference during cutover.
    ALTER TABLE library.collection_places RENAME TO collection_items;
    ALTER TABLE library.collection_items
      ADD COLUMN membership_id uuid,
      ADD COLUMN personal_place_id uuid,
      ADD COLUMN excluded_at timestamptz;

    INSERT INTO library.personal_places (membership_id, canonical_place_id, created_at)
    SELECT c.owner_membership_id, i.canonical_place_id, min(i.added_at)
    FROM library.collection_items i JOIN library.collections c ON c.id = i.collection_id
    GROUP BY c.owner_membership_id, i.canonical_place_id;

    UPDATE library.collection_items i
    SET membership_id = c.owner_membership_id, personal_place_id = p.id
    FROM library.collections c JOIN library.personal_places p
      ON p.membership_id = c.owner_membership_id
    WHERE c.id = i.collection_id AND p.canonical_place_id = i.canonical_place_id;

    INSERT INTO library.personal_place_sources
      (membership_id, provider_key, provider_place_id, personal_place_id)
    SELECT DISTINCT i.membership_id, src.provider_key, src.provider_place_id, i.personal_place_id
    FROM library.collection_place_import_provenance src
    JOIN library.collection_items i USING (collection_id, canonical_place_id);

    DO $$
    DECLARE provenance_fk name;
    BEGIN
      SELECT conname INTO STRICT provenance_fk FROM pg_constraint
        WHERE conrelid = 'library.collection_place_import_provenance'::regclass
          AND confrelid = 'library.collection_items'::regclass;
      EXECUTE format('ALTER TABLE library.collection_place_import_provenance DROP CONSTRAINT %I', provenance_fk);
    END $$;

    ALTER TABLE library.collection_items
      DROP CONSTRAINT collection_places_pkey,
      DROP CONSTRAINT collection_places_collection_id_fkey,
      DROP CONSTRAINT collection_places_position_unique,
      ALTER COLUMN membership_id SET NOT NULL,
      ALTER COLUMN personal_place_id SET NOT NULL,
      ALTER COLUMN canonical_place_id DROP NOT NULL,
      ALTER COLUMN position DROP NOT NULL,
      ADD COLUMN legacy_order boolean GENERATED ALWAYS AS (canonical_place_id IS NOT NULL) STORED,
      ADD PRIMARY KEY (collection_id, personal_place_id),
      ADD UNIQUE (collection_id, canonical_place_id),
      ADD CONSTRAINT collection_places_position_unique
        UNIQUE (collection_id, legacy_order, position) DEFERRABLE INITIALLY IMMEDIATE,
      ADD FOREIGN KEY (collection_id, membership_id)
        REFERENCES library.collections(id, owner_membership_id) ON DELETE CASCADE,
      ADD FOREIGN KEY (membership_id, personal_place_id)
        REFERENCES library.personal_places(membership_id, id),
      ADD CHECK ((position IS NULL) = (excluded_at IS NOT NULL)),
      ADD CHECK (canonical_place_id IS NULL OR excluded_at IS NULL);

    ALTER TABLE library.collection_place_import_provenance
      ADD FOREIGN KEY (collection_id, canonical_place_id)
        REFERENCES library.collection_items(collection_id, canonical_place_id);

    DROP INDEX library.collection_places_place_collection;
    CREATE INDEX collection_places_place_collection ON library.collection_items
      (canonical_place_id, collection_id) WHERE canonical_place_id IS NOT NULL;
    CREATE INDEX personal_items_member_place_active
      ON library.collection_items (membership_id, personal_place_id)
      WHERE excluded_at IS NULL;

    -- Only the legacy interface supplies a canonical ID. Resolve its owner inside the database.
    CREATE FUNCTION library.bind_legacy_collection_place() RETURNS trigger
      LANGUAGE plpgsql AS $$
    BEGIN
      SELECT owner_membership_id INTO STRICT NEW.membership_id
      FROM library.collections WHERE id = NEW.collection_id;
      SELECT id INTO NEW.personal_place_id FROM library.personal_places
      WHERE membership_id = NEW.membership_id AND canonical_place_id = NEW.canonical_place_id;
      IF NOT FOUND THEN
        INSERT INTO library.personal_places (membership_id, canonical_place_id, created_at)
        VALUES (NEW.membership_id, NEW.canonical_place_id, NEW.added_at)
        ON CONFLICT (membership_id, canonical_place_id) WHERE canonical_place_id IS NOT NULL DO NOTHING
        RETURNING id INTO NEW.personal_place_id;
        IF NOT FOUND THEN
          SELECT id INTO STRICT NEW.personal_place_id FROM library.personal_places
          WHERE membership_id = NEW.membership_id AND canonical_place_id = NEW.canonical_place_id;
        END IF;
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER bind_legacy_collection_place BEFORE INSERT ON library.collection_items
      FOR EACH ROW WHEN (NEW.canonical_place_id IS NOT NULL)
      EXECUTE FUNCTION library.bind_legacy_collection_place();

    CREATE VIEW library.collection_places AS
      SELECT collection_id, canonical_place_id, position, added_at
      FROM library.collection_items WHERE canonical_place_id IS NOT NULL
      WITH LOCAL CHECK OPTION;

    GRANT SELECT, INSERT ON library.personal_places, library.personal_place_sources TO place_app;
    REVOKE DELETE ON library.collection_items FROM place_app;
    GRANT UPDATE (excluded_at, added_at) ON library.collection_items TO place_app;
    GRANT SELECT, INSERT, DELETE ON library.collection_places TO place_app;
    GRANT UPDATE (position) ON library.collection_places TO place_app;
  `)
}

export function down(): void {
  throw new Error('Private places have no canonical equivalent. Use a forward migration.')
}
