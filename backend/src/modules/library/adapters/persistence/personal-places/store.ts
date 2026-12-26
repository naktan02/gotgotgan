import type { Pool } from 'pg'

import { collectionVersion } from '../../../application/collection-version.js'
import type {
  ComposeLists, PersonalPlaceChange, PersonalPlaceReceipt, PersonalPlaces,
} from '../../../application/personal-places/commands.js'
import type { LibraryWriteRejection } from '../../../domain/collection-first.js'
import {
  recordAppliedLibraryOperation,
  recordRejectedLibraryOperation,
  runLibraryOperation,
} from '../postgres-library-operation-receipts.js'
import { listPersonalPlaces, searchPersonalPlaces } from './queries.js'
import { changePersonalMenu, searchPersonalMenus } from './menus.js'
import { savePlaces } from './save.js'
import { findPlaces } from './find.js'
import { changePrivateDetails } from './classify.js'
import { composeLists } from './compose.js'
import { readSharedList, replaceSharedLabels } from './shared.js'
import { changeSelection } from './selection.js'

export class PostgresPersonalPlaces implements PersonalPlaces {
  constructor(private readonly pool: Pool) {}

  change(input: PersonalPlaceChange | ComposeLists) {
    if (input.kind === 'compose') return composeLists(this.pool, input)
    const { context, ...payload } = input
    const { collectionId, expectedVersion } = input
    const kind = 'personal-place-' + input.kind
    return runLibraryOperation<PersonalPlaceReceipt>(this.pool, context, kind, payload, async (client, fingerprint) => {
      const operation = { ...context, kind, fingerprint }
      const reject = (rejection: LibraryWriteRejection) =>
        recordRejectedLibraryOperation<PersonalPlaceReceipt>(client, { ...operation, rejection })
      const current = await client.query<{ revision: string }>(
        `SELECT revision::text FROM library.collections
         WHERE id = $1::uuid AND owner_membership_id = $2::uuid FOR UPDATE`,
        [collectionId, context.memberId],
      )
      const revision = current.rows[0]?.revision
      if (revision === undefined) return reject({ code: 'not-found' })
      if (expectedVersion !== collectionVersion(collectionId, revision)) {
        return reject({ code: 'version-conflict' })
      }
      const count = input.kind === 'save' ? input.items.length : 'placeIds' in input ? input.placeIds.length : 1
      if (!count || count > 1000) return reject({ code: 'invalid-selection' })
      const changes = input.kind === 'save'
        ? await savePlaces(client, context, collectionId, input.items)
        : input.kind === 'share-labels' ? await replaceSharedLabels(client, input)
        : input.kind === 'classify' || input.kind === 'edit' ? await changePrivateDetails(client, input)
        : 'placeIds' in input ? await changeSelection(client, input) : await changePersonalMenu(client, input)
      if (changes === 'stale') return reject({ code: 'version-conflict' })
      if (!changes) return reject({ code: 'invalid-selection' })
      let version = expectedVersion
      if (changes.added.length || changes.removed.length || ['edit', 'classify', 'share-labels'].includes(input.kind)) {
        const updated = await client.query<{ revision: string }>(
          `UPDATE library.collections SET revision = revision + 1,
               updated_at = greatest(updated_at + interval '1 millisecond', $2::timestamptz)
           WHERE id = $1::uuid RETURNING revision::text`,
          [collectionId, context.occurredAt],
        )
        version = collectionVersion(collectionId, updated.rows[0]!.revision)
      }
      return recordAppliedLibraryOperation(client, { ...operation, value: { ...changes, version } })
    })
  }

  shared(input: Parameters<PersonalPlaces['shared']>[0]) {
    return readSharedList(this.pool, input)
  }

  list(input: Parameters<PersonalPlaces['list']>[0]) {
    return listPersonalPlaces(this.pool, input)
  }

  search(input: Parameters<PersonalPlaces['search']>[0]) {
    if (input.scope === 'find') return findPlaces(this.pool, input)
    return input.scope === 'menu' ? searchPersonalMenus(this.pool, input) : searchPersonalPlaces(this.pool, input)
  }
}
