import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { runner as runMigrations } from 'node-pg-migrate'
import { escapeIdentifier, escapeLiteral } from 'pg'

import databaseRuntime from '../../../../deploy/database-runtime.json' with { type: 'json' }

import {
  startTransferOperationsPostgresDatabase,
  transferOperationDigest,
  transferOperationEvidence,
  transferOperationId,
} from './transfer-operations-postgres-fixture.mjs'

async function verifyLegacyUpgrade(importSourceKind) {
  const { at } = transferOperationEvidence
  const legacyMemberId = transferOperationId(10)
  const legacyConnectionId = transferOperationId(11)
  const legacyCollectionId = transferOperationId(12)
  const legacyPlaceId = transferOperationId(13)
  const legacyTransferId = transferOperationId(14)
  const secondLegacyPlaceId = transferOperationId(15)
  const legacyReadyConnectionId = transferOperationId(16)
  const legacyReadyObservationId = transferOperationId(17)
  const legacySnapshotId = transferOperationId(18)
  const legacyImportSourceId = importSourceKind === 'verified-connection'
    ? legacyReadyConnectionId
    : transferOperationId(19)
  const expectedSourceConnectionId = importSourceKind === 'verified-connection'
    ? legacyReadyConnectionId
    : null
  const legacySourceListId = 'legacy-source-list'
  const legacySourceItemId = 'legacy-source-item'

  const beforePrepare = async (administratorClient) => {
    const migrationRole = escapeIdentifier(databaseRuntime.roles.migration)
    const runtimeRole = escapeIdentifier(databaseRuntime.roles.runtime)
    const databaseName = escapeIdentifier(databaseRuntime.database)
    // Build the pre-cutover schema directly; later migrations may intentionally forbid down.
    await administratorClient.query(`
      CREATE ROLE ${migrationRole} NOLOGIN NOINHERIT;
      COMMENT ON ROLE ${migrationRole} IS ${escapeLiteral('place.database-role.v1:migration')};
      CREATE ROLE ${runtimeRole} NOLOGIN NOINHERIT;
      COMMENT ON ROLE ${runtimeRole} IS ${escapeLiteral('place.database-role.v1:runtime')};
      GRANT CREATE ON DATABASE ${databaseName} TO ${migrationRole};
      CREATE EXTENSION IF NOT EXISTS postgis;
      CREATE EXTENSION IF NOT EXISTS pg_trgm;
    `)
    await administratorClient.query(`SET ROLE ${migrationRole}`)
    try {
      const migrateThrough = (count) => runMigrations({
        dbClient: administratorClient,
        dir: fileURLToPath(new URL('../../../migrations', import.meta.url)),
        ignorePattern: 'README.md',
        direction: 'up',
        count,
        timestamp: true,
        migrationsTable: 'applied_migrations',
        migrationsSchema: 'place_migrations',
        createMigrationsSchema: true,
        checkOrder: true,
        singleTransaction: true,
        advisoryLockMode: 'fail',
        logger: { info() {}, warn() {}, error() {} },
      })
      await migrateThrough(41)
      assert.equal((await administratorClient.query(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'transfers' AND table_name = 'outbound_transfer_items'
             AND column_name = 'target_provider_place_id'
         ) AS present`,
      )).rows[0].present, false)

      await administratorClient.query(
        `INSERT INTO access.memberships (
           id, issuer, subject, status, authority_role, product_tier, user_grade,
           created_at, updated_at
         ) VALUES ($1::uuid,'https://identity.example.test','stage10-upgrade','active','member',
           'standard','unclassified',$2::timestamptz,$2::timestamptz)`,
        [legacyMemberId, at],
      )
      await administratorClient.query(
        'INSERT INTO places.canonical_places (id) VALUES ($1::uuid),($2::uuid)',
        [legacyPlaceId, secondLegacyPlaceId],
      )
      await administratorClient.query(
        `INSERT INTO library.collections (
           id, owner_membership_id, name, visibility, created_at, updated_at
         ) VALUES ($1::uuid,$2::uuid,'업그레이드 목록','private',$3::timestamptz,$3::timestamptz)`,
        [legacyCollectionId, legacyMemberId, at],
      )
      await administratorClient.query(
        `INSERT INTO library.collection_places (
           collection_id, canonical_place_id, position, added_at
         ) VALUES ($1::uuid,$2::uuid,0,$3::timestamptz)`,
        [legacyCollectionId, legacyPlaceId, at],
      )
      await administratorClient.query(
        `INSERT INTO transfers.provider_connections (
           id, owner_membership_id, provider_key, label, auth_method, state,
           action_required, created_at, updated_at
         ) VALUES ($1::uuid,$2::uuid,'naver','기존 연결','browser-session','action-required',
           'complete-authorization',$3::timestamptz,$3::timestamptz)`,
        [legacyConnectionId, legacyMemberId, at],
      )
      await administratorClient.query(
        `INSERT INTO transfers.provider_connections (
           id, owner_membership_id, provider_key, label, auth_method, state,
           action_required, last_verified_at, created_at, updated_at
         ) VALUES ($1::uuid,$2::uuid,'naver','기존 검증 연결','browser-session','ready',
           NULL,$3::timestamptz,$3::timestamptz,$3::timestamptz)`,
        [legacyReadyConnectionId, legacyMemberId, at],
      )
      await administratorClient.query(
        `INSERT INTO transfers.connection_observations (
           observation_id, connection_id, expected_connection_revision, observed_state,
           action_required, observed_at, observation_fingerprint
         ) VALUES ($1::uuid,$2::uuid,1,'ready',NULL,$3::timestamptz,$4)`,
        [legacyReadyObservationId, legacyReadyConnectionId, at,
          transferOperationDigest('legacy-observation')],
      )
      await administratorClient.query(
        `INSERT INTO transfers.source_snapshots (
           id, owner_membership_id, connection_id, provider_key, source_revision,
           content_digest, observed_at, captured_at
         ) VALUES ($1::uuid,$2::uuid,$3::uuid,'naver','legacy-source-revision',$4,
           $5::timestamptz,$5::timestamptz)`,
        [legacySnapshotId, legacyMemberId, legacyReadyConnectionId,
          transferOperationDigest('legacy-source-snapshot'), at],
      )
      await administratorClient.query(
        `INSERT INTO library.collection_import_provenance (
           collection_id, owner_membership_id, provider_key, source_connection_reference,
           source_list_id, source_name_snapshot, source_position,
           first_imported_at, last_imported_at
         ) VALUES ($1::uuid,$2::uuid,'naver',$3::uuid,$4,'기존 원본 목록',0,
           $5::timestamptz,$5::timestamptz)`,
        [legacyCollectionId, legacyMemberId, legacyImportSourceId, legacySourceListId, at],
      )
      await administratorClient.query(
        `INSERT INTO library.import_source_list_bindings (
           provider_key, source_connection_reference, source_list_id, owner_membership_id,
           collection_id, source_name_snapshot, source_position,
           first_bound_at, last_materialized_at
         ) VALUES ('naver',$1::uuid,$2,$3::uuid,$4::uuid,'기존 원본 목록',0,
           $5::timestamptz,$5::timestamptz)`,
        [legacyImportSourceId, legacySourceListId, legacyMemberId, legacyCollectionId, at],
      )
      await administratorClient.query(
        `INSERT INTO library.collection_place_import_provenance (
           collection_id, canonical_place_id, provider_key, source_connection_reference,
           source_list_id, source_item_id, provider_place_id,
           first_imported_at, last_imported_at
         ) VALUES ($1::uuid,$2::uuid,'naver',$3::uuid,$4,$5,'legacy-provider-place',
           $6::timestamptz,$6::timestamptz)`,
        [legacyCollectionId, legacyPlaceId, legacyImportSourceId,
          legacySourceListId, legacySourceItemId, at],
      )
      await administratorClient.query(
        `INSERT INTO transfers.outbound_transfers (
           id, owner_membership_id, connection_id, provider_key, collection_id,
           collection_version, selection_kind, plan_digest, target_kind, target_name,
           state, item_count, created_at, updated_at
         ) VALUES ($1::uuid,$2::uuid,$3::uuid,'naver',$4::uuid,'legacy-revision','all',$5,
           'new-list','기존 미리보기','draft',1,$6::timestamptz,$6::timestamptz)`,
        [legacyTransferId, legacyMemberId, legacyConnectionId, legacyCollectionId,
          transferOperationDigest('legacy-plan'), at],
      )
      await administratorClient.query(
        `INSERT INTO transfers.outbound_transfer_items (
           transfer_id, canonical_place_id, source_position, preview_status
         ) VALUES ($1::uuid,$2::uuid,0,'add')`,
        [legacyTransferId, legacyPlaceId],
      )

      // An 'add' without a target must block the upgrade without rewriting the old evidence.
      await assert.rejects(migrateThrough(65), { code: '23514' })
      assert.deepEqual((await administratorClient.query(
        'SELECT preview_status FROM transfers.outbound_transfer_items WHERE transfer_id = $1',
        [legacyTransferId],
      )).rows, [{ preview_status: 'add' }])
      // Change the synthetic row to a valid preview for the successful upgrade case.
      await administratorClient.query(
        "UPDATE transfers.outbound_transfer_items SET preview_status = 'unresolved' WHERE transfer_id = $1",
        [legacyTransferId],
      )
    } finally {
      await administratorClient.query('RESET ROLE')
    }
  }
  const fixture = await startTransferOperationsPostgresDatabase(
    'gotgotgan-transfer-operation-migration', { beforePrepare },
  )
  const { database, transfersModule } = fixture

  try {
    const migration = await database.pool.query(
      `SELECT to_regclass('transfers.operations')::text AS operations,
              to_regclass('transfers.connector_capture_manifests')::text AS manifests,
              to_regclass('transfers.outbound_execution_grants')::text AS outbound_grants,
              EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'transfers' AND table_name = 'connection_observations'
                  AND column_name = 'account_fingerprint'
              ) AS has_account_fingerprint`,
    )
    assert.deepEqual(migration.rows[0], {
      operations: 'transfers.operations',
      manifests: 'transfers.connector_capture_manifests',
      outbound_grants: 'transfers.outbound_execution_grants',
      has_account_fingerprint: true,
    })

    const personal = await database.pool.query(
      `SELECT i.membership_id, i.canonical_place_id, source.provider_place_id
       FROM library.collection_items i
       JOIN library.personal_place_sources source USING (membership_id, personal_place_id)
       WHERE i.collection_id = $1`, [legacyCollectionId],
    )
    assert.deepEqual(personal.rows, [{
      membership_id: legacyMemberId, canonical_place_id: legacyPlaceId,
      provider_place_id: 'legacy-provider-place',
    }])

    await database.administratorClient.query('SET ROLE place_owner')
    try {
      const upgradedLegacy = (await database.administratorClient.query(
        `SELECT item.preview_status, item.target_provider_place_id,
                constraint_row.convalidated
         FROM transfers.outbound_transfer_items AS item
         CROSS JOIN pg_constraint AS constraint_row
         WHERE item.transfer_id = $1::uuid
           AND constraint_row.conname = 'outbound_transfer_items_target_provider_place_check'`,
        [legacyTransferId],
      )).rows[0]
      assert.deepEqual(upgradedLegacy, {
        preview_status: 'unresolved',
        target_provider_place_id: null,
        convalidated: true,
      })
      assert.deepEqual((await database.administratorClient.query(
        `SELECT source.id AS import_source_id,
                source.source_kind,
                source.connection_id,
                snapshot.import_source_id AS snapshot_import_source_id,
                snapshot.import_source_kind AS snapshot_import_source_kind,
                collection_provenance.import_source_id AS collection_import_source_id,
                collection_provenance.import_source_kind AS collection_import_source_kind,
                collection_provenance.source_connection_reference
                  AS collection_source_connection_reference,
                binding.import_source_id AS binding_import_source_id,
                binding.import_source_kind AS binding_import_source_kind,
                binding.source_connection_reference AS binding_source_connection_reference,
                place_provenance.import_source_id AS place_import_source_id,
                place_provenance.import_source_kind AS place_import_source_kind,
                place_provenance.source_connection_reference AS place_source_connection_reference,
                place_provenance.owner_membership_id AS place_owner_membership_id,
                place_provenance.collection_id,
                place_provenance.canonical_place_id,
                place_provenance.source_list_id,
                place_provenance.source_item_id,
                place_provenance.provider_place_id,
                collection_provenance.source_name_snapshot,
                collection_provenance.source_position,
                collection_provenance.first_imported_at,
                collection_provenance.last_imported_at
         FROM transfers.import_sources AS source
         JOIN transfers.source_snapshots AS snapshot ON snapshot.id = $2::uuid
         JOIN library.collection_import_provenance AS collection_provenance
           ON collection_provenance.collection_id = $3::uuid
         JOIN library.import_source_list_bindings AS binding
           ON binding.provider_key = 'naver'
          AND binding.import_source_id = source.id
          AND binding.source_list_id = $4
         JOIN library.collection_place_import_provenance AS place_provenance
           ON place_provenance.provider_key = 'naver'
          AND place_provenance.import_source_id = source.id
          AND place_provenance.source_list_id = $4
          AND place_provenance.source_item_id = $5
         WHERE source.id = $1::uuid`,
        [legacyImportSourceId, legacySnapshotId, legacyCollectionId,
          legacySourceListId, legacySourceItemId],
      )).rows, [{
        import_source_id: legacyImportSourceId,
        source_kind: importSourceKind,
        connection_id: expectedSourceConnectionId,
        snapshot_import_source_id: legacyReadyConnectionId,
        snapshot_import_source_kind: 'verified-connection',
        collection_import_source_id: legacyImportSourceId,
        collection_import_source_kind: importSourceKind,
        collection_source_connection_reference: expectedSourceConnectionId,
        binding_import_source_id: legacyImportSourceId,
        binding_import_source_kind: importSourceKind,
        binding_source_connection_reference: expectedSourceConnectionId,
        place_import_source_id: legacyImportSourceId,
        place_import_source_kind: importSourceKind,
        place_source_connection_reference: expectedSourceConnectionId,
        place_owner_membership_id: legacyMemberId,
        collection_id: legacyCollectionId,
        canonical_place_id: legacyPlaceId,
        source_list_id: legacySourceListId,
        source_item_id: legacySourceItemId,
        provider_place_id: 'legacy-provider-place',
        source_name_snapshot: '기존 원본 목록',
        source_position: 0,
        first_imported_at: new Date(at),
        last_imported_at: new Date(at),
      }])
      assert.deepEqual((await database.administratorClient.query(
        `SELECT
           (SELECT count(*)::int FROM library.collections) AS collections,
           (SELECT count(*)::int FROM library.collection_items) AS collection_places,
           (SELECT count(*)::int FROM library.collection_import_provenance) AS collection_sources,
           (SELECT count(*)::int FROM library.import_source_list_bindings) AS source_bindings,
           (SELECT count(*)::int FROM library.collection_place_import_provenance) AS place_sources,
           (SELECT count(*)::int FROM transfers.provider_connections) AS connections`,
      )).rows, [{
        collections: 1,
        collection_places: 1,
        collection_sources: 1,
        source_bindings: 1,
        place_sources: 1,
        connections: 2,
      }])
      await assert.rejects(
        database.administratorClient.query(
          `INSERT INTO transfers.outbound_transfer_items (
             transfer_id, canonical_place_id, source_position, preview_status
           ) VALUES ($1::uuid,$2::uuid,1,'add')`,
          [legacyTransferId, secondLegacyPlaceId],
        ),
        { code: '23514' },
      )
      assert.deepEqual((await database.administratorClient.query(
        `SELECT connection.state, observation.account_fingerprint
         FROM transfers.provider_connections AS connection
         JOIN transfers.connection_observations AS observation
           ON observation.connection_id = connection.id
         WHERE connection.id = $1::uuid`,
        [legacyReadyConnectionId],
      )).rows, [{ state: 'ready', account_fingerprint: null }])
    } finally {
      await database.administratorClient.query('RESET ROLE')
    }

    const cutoverTransfers = new transfersModule.PostgresProviderTransfers({
      pool: database.pool,
      collections: {},
    })
    const legacyReadyProjection = (await cutoverTransfers.listConnections(transferOperationId(10)))
      .find((connection) => connection.connectionId === transferOperationId(16))
    assert.equal(legacyReadyProjection?.state, 'action-required')
    assert.equal(legacyReadyProjection?.actionRequired, 'reauthorize')
    assert.deepEqual((await database.pool.query(
      `SELECT
         has_column_privilege(current_user, 'transfers.operations', 'lease_generation', 'UPDATE')
           AS can_fence_leases,
         has_table_privilege(current_user, 'transfers.operations', 'DELETE')
           AS can_delete_operations,
         has_table_privilege(current_user, 'transfers.retention_holds', 'SELECT')
           AS can_read_retention_holds,
         has_table_privilege(current_user, 'transfers.retention_holds', 'DELETE')
           AS can_delete_retention_holds`,
    )).rows, [{
      can_fence_leases: true,
      can_delete_operations: false,
      can_read_retention_holds: false,
      can_delete_retention_holds: false,
    }])
  } finally {
    await fixture.close()
  }
}

test('migration preserves connected import provenance and rejects missing outbound targets', {
  timeout: 240_000,
}, () => verifyLegacyUpgrade('verified-connection'))

test('migration preserves legacy-only import provenance without asserting account ownership', {
  timeout: 240_000,
}, () => verifyLegacyUpgrade('legacy-reference'))
