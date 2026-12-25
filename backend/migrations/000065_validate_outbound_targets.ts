import type { MigrationBuilder } from 'node-pg-migrate'

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    ALTER TABLE transfers.outbound_transfer_items
      VALIDATE CONSTRAINT outbound_transfer_items_target_provider_place_check;
  `)
}

export function down(): void {
  throw new Error('Keep the validated outbound target constraint. Use a forward migration.')
}
