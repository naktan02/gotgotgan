import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder) {
  pgm.sql(`
    ALTER TABLE transfers.source_snapshot_items ADD COLUMN private_notes jsonb
      CHECK (jsonb_typeof(private_notes) = 'object'
        AND private_notes - 'note' - 'comment' = '{}'::jsonb);
    CREATE INDEX personal_sources_by_place ON library.personal_place_sources
      (membership_id, personal_place_id, provider_key, provider_place_id);
    CREATE TABLE library.personal_import_notes (
      membership_id uuid NOT NULL,
      personal_place_id uuid NOT NULL,
      provider_key text NOT NULL CHECK (provider_key IN ('naver', 'google')),
      kind text NOT NULL CHECK (kind IN ('note', 'comment')),
      body_hash bytea NOT NULL CHECK (body_hash = sha256(convert_to(body,'UTF8'))),
      body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
      recorded_at timestamptz NOT NULL,
      FOREIGN KEY (membership_id, personal_place_id)
        REFERENCES library.personal_places(membership_id, id) ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX personal_import_note_identity ON library.personal_import_notes
      (membership_id, personal_place_id, provider_key, kind, body_hash);
    GRANT SELECT, INSERT ON library.personal_import_notes TO place_app;
  `)
}

export function down(pgm: MigrationBuilder) {
  pgm.sql(`
    DROP INDEX library.personal_sources_by_place;
    DROP TABLE library.personal_import_notes;
    ALTER TABLE transfers.source_snapshot_items DROP COLUMN private_notes;
  `)
}
