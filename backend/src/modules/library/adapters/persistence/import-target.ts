import type { PoolClient } from 'pg'

import { collectionVersion, importBindingVersion } from '../../application/collection-version.js'
import { collectionColorForId } from '../../application/collection-color.js'
import type { ImportedCollectionMaterialization } from '../../domain/collection-first.js'

type Source = ImportedCollectionMaterialization['source'] & { oneShotMethod?: string | undefined }
type TargetInput = Readonly<{
  context: ImportedCollectionMaterialization['context']
  source: Source
  target: { kind: 'new'; collectionId: string; name: string } |
    { kind: 'existing'; collectionId: string; expectedVersion: string }
  expectedBindingVersion?: string | undefined
  requireObservedBinding?: boolean
}>

function selectImportBinding(sourceList: '$4' | 'requested.source_list_id') {
  return `SELECT collection_id, import_source_id, binding_revision::text
  FROM library.import_source_list_bindings
  WHERE owner_membership_id = $1::uuid AND provider_key = $2 AND source_list_id = ${sourceList}
    AND CASE WHEN $5::text IS NULL THEN import_source_id = $3::uuid
             ELSE one_shot_method = $5 END`
}

export const importBindingSql = selectImportBinding('$4')
export const personalImportTargetsSql = `
  SELECT requested.source_list_id, b.collection_id, b.import_source_id, b.binding_revision,
         c.id AS target_id, c.revision::text AS target_revision
  FROM jsonb_to_recordset($4::jsonb) AS requested(source_list_id text, target_id uuid, reuse_binding boolean)
  LEFT JOIN LATERAL (${selectImportBinding('requested.source_list_id')}) b ON true
  LEFT JOIN library.collections c ON c.owner_membership_id = $1::uuid
    AND c.id = coalesce(CASE WHEN requested.reuse_binding THEN b.collection_id END, requested.target_id)`

export type BindingRow = { collection_id: string; import_source_id: string; binding_revision: string }

export async function openImportTarget(client: PoolClient, input: TargetInput) {
  const { context, source, target, expectedBindingVersion } = input
  const { memberId, occurredAt } = context
  const { providerKey, sourceListId, importSourceId, oneShotMethod } = source
  // Serialize the very first bind too, when no row exists to lock yet.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('library.import-list:' || $1, 0))",
    [JSON.stringify([memberId, providerKey, oneShotMethod ?? importSourceId, sourceListId])])
  const binding = (await client.query<BindingRow>(importBindingSql + ' FOR UPDATE',
    [memberId, providerKey, importSourceId, sourceListId, oneShotMethod ?? null])).rows[0]
  const bindingSourceId = binding?.import_source_id ?? importSourceId
  const version = (revision: string) => importBindingVersion({
    providerKey, importSourceId: bindingSourceId, sourceListId, revision,
  })
  if ((binding && binding.collection_id !== target.collectionId) ||
      (expectedBindingVersion !== undefined && (!binding || version(binding.binding_revision) !== expectedBindingVersion)) ||
      (input.requireObservedBinding && binding && expectedBindingVersion === undefined)) {
    return { code: 'binding-version-conflict' } as const
  }
  const created = target.kind === 'new' && !binding
  const row = created
    ? (await client.query<{ revision: string }>(
        `INSERT INTO library.collections (
           id, owner_membership_id, name, description, visibility, publication_id,
           color_token, revision, created_at, updated_at
         ) VALUES ($1,$2,$3,NULL,'private',NULL,$4,1,$5,$5)
         ON CONFLICT (id) DO NOTHING RETURNING revision::text`,
        [target.collectionId, memberId, target.name, collectionColorForId(target.collectionId), occurredAt],
      )).rows[0]
    : (await client.query<{ revision: string }>(
        `SELECT revision::text FROM library.collections
         WHERE id = $1 AND owner_membership_id = $2 FOR UPDATE`, [target.collectionId, memberId],
      )).rows[0]
  if (!row) return { code: 'not-found' } as const
  if (target.kind === 'existing' && target.expectedVersion !== collectionVersion(target.collectionId, row.revision)) {
    return { code: 'version-conflict' } as const
  }

  const initialRevision = row.revision
  async function finish(membershipChanged: boolean) {
    let collectionRevision = initialRevision
    const persistedBinding = await client.query<{ binding_revision: string }>(
      `INSERT INTO library.import_source_list_bindings (
         provider_key, import_source_id, import_source_kind, source_connection_reference,
         source_list_id, owner_membership_id, collection_id, source_name_snapshot,
         source_position, binding_revision, first_bound_at, last_materialized_at, one_shot_method
       ) VALUES ($1,$2::uuid,$3,$4::uuid,$5,$6::uuid,$7::uuid,$8,$9,
         1,$10::timestamptz,$10::timestamptz,$11)
       ON CONFLICT (provider_key, import_source_id, source_list_id)
       DO UPDATE SET source_name_snapshot = EXCLUDED.source_name_snapshot,
                     source_position = EXCLUDED.source_position,
                     binding_revision = library.import_source_list_bindings.binding_revision + 1,
                     last_materialized_at = EXCLUDED.last_materialized_at
       RETURNING binding_revision::text`,
      [source.providerKey, bindingSourceId, source.importSourceKind,
        source.connectionId, source.sourceListId,
        context.memberId, target.collectionId, source.observedName,
        source.sourcePosition, context.occurredAt, source.oneShotMethod ?? null],
    )

    if (!created && membershipChanged) {
      collectionRevision = (await client.query<{ revision: string }>(
        `UPDATE library.collections
         SET revision = revision + 1,
             updated_at = greatest(updated_at + interval '1 millisecond', $2::timestamptz)
         WHERE id = $1::uuid RETURNING revision::text`,
        [target.collectionId, context.occurredAt],
      )).rows[0]!.revision
    }
    return {
      collectionId: target.collectionId,
      version: collectionVersion(target.collectionId, collectionRevision),
      bindingVersion: version(persistedBinding.rows[0]!.binding_revision),
    }
  }
  return { finish, bindingSourceId }
}
