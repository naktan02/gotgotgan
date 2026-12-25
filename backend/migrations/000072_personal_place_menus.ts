import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    CREATE TABLE library.personal_place_menus (
      membership_id uuid NOT NULL,
      personal_place_id uuid NOT NULL,
      label_key text NOT NULL CHECK (length(label_key) BETWEEN 1 AND 160),
      label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 160),
      confirmed_at timestamptz NOT NULL,
      PRIMARY KEY (membership_id, label_key, personal_place_id),
      FOREIGN KEY (membership_id, personal_place_id)
        REFERENCES library.personal_places (membership_id, id) ON DELETE CASCADE
    );
    CREATE INDEX personal_place_menus_by_place
      ON library.personal_place_menus (membership_id, personal_place_id);
    GRANT SELECT, INSERT, UPDATE, DELETE ON library.personal_place_menus TO place_app;
  `)
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql('DROP TABLE library.personal_place_menus')
}
