import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder) {
  pgm.sql(`
    ALTER TABLE transfers.import_plan_items ADD COLUMN personal_choices jsonb
      CHECK (jsonb_typeof(personal_choices) = 'object');

    -- One note may be supplied by several bookmarks. Replace just the selected reference.
    CREATE FUNCTION library.import_note_key(uuid, text, text) RETURNS bytea
      LANGUAGE sql STRICT AS $$
        SELECT sha256(convert_to(jsonb_build_array($1, $2, $3)::text, 'UTF8'))
      $$;
    CREATE TABLE library.personal_import_note_refs (
      membership_id uuid NOT NULL,
      personal_place_id uuid NOT NULL,
      provider_key text NOT NULL,
      origin bytea NOT NULL,
      kind text NOT NULL,
      body_hash bytea NOT NULL,
      PRIMARY KEY (membership_id, personal_place_id, provider_key, origin, kind),
      FOREIGN KEY (membership_id, personal_place_id, provider_key, kind, body_hash)
        REFERENCES library.personal_import_notes(membership_id, personal_place_id, provider_key, kind, body_hash)
        ON DELETE CASCADE
    );
    GRANT EXECUTE ON FUNCTION library.import_note_key(uuid, text, text) TO place_app;
    GRANT SELECT, INSERT, UPDATE (body_hash), DELETE ON library.personal_import_note_refs TO place_app;
    GRANT DELETE ON library.personal_import_notes TO place_app;
    GRANT UPDATE (display_name) ON library.personal_places TO place_app;
    GRANT UPDATE (personal_choices) ON transfers.import_plan_items TO place_app;

    -- Retain older unmatched notes. Only a matching approved source can claim a note.
    INSERT INTO library.personal_import_note_refs
    SELECT DISTINCT ON (1,2,3,4,5) n.membership_id, n.personal_place_id, n.provider_key,
      library.import_note_key(r.binding_source_id, r.source_list_id, r.source_item_id),
      n.kind, n.body_hash
    FROM library.personal_import_items r
    JOIN transfers.import_plans p ON p.id = r.plan_id
    JOIN transfers.source_snapshots s ON s.id = p.snapshot_id
    JOIN transfers.source_snapshot_items item ON item.snapshot_id = p.snapshot_id
      AND item.source_list_id = r.source_list_id AND item.source_item_id = r.source_item_id
    JOIN library.personal_import_notes n ON n.membership_id = p.owner_membership_id
      AND n.personal_place_id = r.personal_place_id AND n.provider_key = s.provider_key
      AND n.body = item.private_notes ->> n.kind
    ORDER BY 1,2,3,4,5,p.updated_at DESC,p.id DESC;
  `)
}

export function down(pgm: MigrationBuilder) {
  pgm.sql(`
    REVOKE UPDATE (display_name) ON library.personal_places FROM place_app;
    REVOKE DELETE ON library.personal_import_notes FROM place_app;
    DROP TABLE library.personal_import_note_refs;
    DROP FUNCTION library.import_note_key(uuid, text, text);
    ALTER TABLE transfers.import_plan_items DROP COLUMN personal_choices;
  `)
}
