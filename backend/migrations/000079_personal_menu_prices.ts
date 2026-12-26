import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql('ALTER TABLE library.personal_place_menus ADD COLUMN price_krw integer CHECK (price_krw >= 0)')
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql('ALTER TABLE library.personal_place_menus DROP COLUMN price_krw')
}
