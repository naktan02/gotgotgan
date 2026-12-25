import type { MigrationBuilder } from 'node-pg-migrate'

function methods(pgm: MigrationBuilder, files: boolean) {
  const allowed = "'shared-link', 'remote-browser'" + (files ? ", 'member-capture'" : '')
  pgm.sql(`
    ALTER TABLE transfers.import_sources
      DROP CONSTRAINT import_sources_acquisition_method_check,
      DROP CONSTRAINT import_sources_authorization_basis_check,
      DROP CONSTRAINT import_sources_check,
      ADD CONSTRAINT import_sources_acquisition_method_check CHECK (acquisition_method IN (${allowed})),
      ADD CONSTRAINT import_sources_authorization_basis_check CHECK (authorization_basis IN (
        'link-possession', 'interactive-provider-session'${files ? ", 'member-submission'" : ''}
      )),
      ADD CONSTRAINT import_sources_check CHECK (
        (source_kind IN ('verified-connection','legacy-reference')
          AND (source_kind = 'verified-connection') = (connection_id IS NOT NULL)
          AND acquisition_method IS NULL AND authorization_basis IS NULL)
        OR (source_kind = 'one-shot' AND connection_id IS NULL
          AND acquisition_method IS NOT NULL AND authorization_basis IS NOT NULL
          AND ((acquisition_method = 'shared-link' AND authorization_basis = 'link-possession')
            OR (acquisition_method = 'remote-browser' AND authorization_basis = 'interactive-provider-session')
            ${files ? "OR (acquisition_method = 'member-capture' AND authorization_basis = 'member-submission')" : ''}
          ))
      );
    -- The original unnamed check references two columns. Discover its generated name by column.
    DO $$
    DECLARE binding_check name;
    BEGIN
      SELECT conname INTO STRICT binding_check
        FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
        WHERE c.conrelid = 'library.import_source_list_bindings'::regclass
          AND c.contype = 'c' AND a.attname = 'one_shot_method';
      EXECUTE format('ALTER TABLE library.import_source_list_bindings DROP CONSTRAINT %I', binding_check);
    END $$;
    ALTER TABLE library.import_source_list_bindings
      ADD CONSTRAINT import_source_list_bindings_one_shot_method_check CHECK (
        one_shot_method IS NULL OR (import_source_kind = 'one-shot' AND one_shot_method IN (${allowed}))
      );
  `)
}

export function up(pgm: MigrationBuilder) { methods(pgm, true) }
export function down(pgm: MigrationBuilder) { methods(pgm, false) }
