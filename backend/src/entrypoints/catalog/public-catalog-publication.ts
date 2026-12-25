import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import {
  PostgresIngestionStore, recordSourceObservation, recordPlaceCandidate, recordResolutionDecision,
  publicCatalogUuid, type PublicCatalogRecord, type PublicCatalogRun, type PublicCatalogPublisher,
} from '../../modules/ingestion/index.js'
import {
  PostgresCanonicalResolutionStore, applyCanonicalResolution, createCanonicalPlaceKnowledge,
  PostgresCanonicalPlaceKnowledgeStore, type CanonicalFact, type CanonicalPlaceProfileContent,
} from '../../modules/places/index.js'
import { createCanonicalCatalogProjection } from './canonical-catalog-projection.js'
import { PostgresTaxonomyStore, type TaxonomyNodeVersion } from '../../modules/taxonomy/index.js'

export { publicCatalogUuid } from '../../modules/ingestion/index.js'

export async function createPublicCatalogPublication(pool: Pool): Promise<PublicCatalogPublisher> {
  const ingestion = new PostgresIngestionStore(pool)
  const resolution = new PostgresCanonicalResolutionStore(pool)
  const knowledge = createCanonicalPlaceKnowledge(new PostgresCanonicalPlaceKnowledgeStore(pool))
  const projection = createCanonicalCatalogProjection(pool)
  const taxonomy = new PostgresTaxonomyStore(pool)
  const nodes = new Map<string,TaxonomyNodeVersion>((await taxonomy.listCurrent()).map(node=>[node.key,node]))
  const actor = {kind:'policy' as const,reference:'korean-public-catalog.v1'}
  return {
    async isCurrentIdentity(record: PublicCatalogRecord, previousPlaceId: string) {
      const current = await resolution.resolveProviderIdentity({providerKey:record.sourceKey,externalPlaceId:record.externalId})
      return current.status === 'linked' && current.placeId === previousPlaceId
    },
    async publish(record: PublicCatalogRecord, run: PublicCatalogRun) {
      if (record.rights.profileKey !== 'korean-public-basic.v1') return {outcome:'held',reason:'unapproved-rights'}
      const identity = {providerKey:record.sourceKey,externalPlaceId:record.externalId}
      const observationId = publicCatalogUuid('public-observation',run.id,record.externalId,record.fingerprint)
      const candidateId = publicCatalogUuid('public-candidate',observationId)
      const observedAt = record.sourceModifiedAt ?? `${record.sourceBasisDate ?? run.sourceBasisDate ?? run.acquiredAt.slice(0,10)}T00:00:00+09:00`
      await recordSourceObservation({id:observationId,...identity,acquisitionKind:run.acquisitionKind ?? 'documented-api',
        payloadChecksum:record.fingerprint,parserVersion:run.parserVersion,observedAt,acquiredAt:run.acquiredAt,
        facts:{...record,...(run.acquisitionKind ? {collection:{runId:run.id,artifactSha256:run.artifactSha256,acquisitionKind:run.acquisitionKind}} : {})},
        confidence:0.85,store:ingestion})
      // Withdrawn listings stay withdrawn even when their place type is unavailable.
      if (record.sourceStatus.state !== 'present') return {outcome:'held',reason:`source-${record.sourceStatus.state}`}
      if (record.attributes.sourceFamily === 'tourapi' && !['12','14','28','32','38','39'].includes(record.attributes.contentTypeId ?? '')) {
        return {outcome:'held',reason:'tourism-item-requires-place-type-review'}
      }
      await recordPlaceCandidate({id:candidateId,sourceObservationId:observationId,parserVersion:run.parserVersion,
        name:record.name,...((record.roadAddress ?? record.jibunAddress) ? {address:record.roadAddress ?? record.jibunAddress!} : {}),
        ...(record.location ? {location:record.location} : {}),
        attributes:{category:record.category,sourceStatus:record.sourceStatus,qualityIssues:record.qualityIssues},
        createdAt:run.acquiredAt,store:ingestion})
      let linked = await resolution.resolveProviderIdentity(identity)
      if (linked.status === 'not-found') {
        const placeId = publicCatalogUuid('public-place',record.sourceKey,record.externalId)
        const decisionId = publicCatalogUuid('public-create',observationId)
        await recordResolutionDecision({id:decisionId,candidateId,decision:{kind:'create-place',canonicalPlaceId:placeId},
          decidedBy:actor,evidenceObservationIds:[observationId],rationale:'Official public source identity; cross-source matching requires separate evidence.',
          decidedAt:run.acquiredAt,store:ingestion})
        try {
          const result = await applyCanonicalResolution({decisionId,sourceDecisionId:decisionId,
            command:{kind:'create-place',placeId,providerIdentity:identity},policyVersion:actor.reference,
            occurredAt:run.acquiredAt,store:resolution})
          if (!['applied','replayed','identity-already-linked'].includes(result.status)) throw new Error('Public identity creation rejected')
        } catch (error) {
          // A concurrent duplicate row can have created the same stable identity.
          if ((await resolution.resolveProviderIdentity(identity)).status !== 'linked') throw error
        }
        linked = await resolution.resolveProviderIdentity(identity)
      }
      if (linked.status !== 'linked') throw new Error('Public identity not linked')
      const placeId = linked.placeId
      const existing = await knowledge.readCurrentProfile(placeId)
      if (existing.status === 'invalid') throw new Error('Invalid canonical identity')
      const current = existing.status === 'available' ? existing.currentProfile : undefined
      if (current && current.identityState !== 'active') return {outcome:'held',placeId,reason:'identity-unavailable'}
      if (current && current.policyVersion !== actor.reference) return {outcome:'held',placeId,reason:'different-publication-policy'}
      if (current?.evidenceAssertionIds.includes(publicCatalogUuid('public-assertion',observationId,'name'))) {
        await projection.projectProfile(current)
        return {outcome:'unchanged',placeId}
      }
      if (current && current.profile.displayName.value.text !== record.name && current.profile.formattedAddress &&
        (record.roadAddress ?? record.jibunAddress) && current.profile.formattedAddress.value.text !== (record.roadAddress ?? record.jibunAddress)) {
        return {outcome:'held',placeId,reason:'possible-source-id-reuse'}
      }
      const facts: CanonicalFact[] = [{kind:'name',value:{text:record.name,languageTag:'ko'}}]
      const address = record.roadAddress ?? record.jibunAddress
      if (address) facts.push({kind:'formatted-address',value:{text:address,languageTag:'ko'}})
      if (record.location) facts.push({kind:'location',value:record.location})
      // Permit status remains source evidence until it is verified for the venue.
      if (record.sourceStatus.scope === 'venue' && record.operationalStatus !== 'unknown') facts.push({kind:'operational-status',value:{status:record.operationalStatus}})
      let classification: {key:string;version:number;role:'primary'} | undefined
      if (record.category?.label) {
        // Preserve the source's classification; it is not an inferred product category.
        const key = `public-${record.sourceKey}-${createHash('sha256').update(JSON.stringify(record.category)).digest('hex').slice(0,20)}`
        let node = nodes.get(key)
        if (!node) {
          node = {key,parentKey:null,label:record.category.label,kind:'category',version:1,active:true,effectiveAt:run.acquiredAt}
          if (await taxonomy.publish(node) === 'conflict') throw new Error('Public classification conflict')
          nodes.set(key,node)
        }
        classification = {key,version:node.version,role:'primary'}
        facts.push({kind:'taxonomy',value:classification})
      }
      const assertions = facts.map(fact=>({assertionId:publicCatalogUuid('public-assertion',observationId,fact.kind),
        subject:{kind:'provider-identity' as const,...identity},fact,sourceObservationId:observationId,
        observedAt,confidence:0.85,rightsProfileKey:record.rights.profileKey}))
      const appended = await knowledge.assertFacts({schemaVersion:'catalog-fact-assertion-batch.v1',
        batchId:publicCatalogUuid('public-batch',observationId),recordedAt:run.acquiredAt,assertions},{actor})
      if (appended.outcome !== 'accepted') throw new Error(`Public assertions rejected: ${appended.rejection.code}`)
      const selected = <K extends CanonicalFact['kind']>(kind: K) => {
        const assertion = assertions.find(value=>value.fact.kind === kind)
        return assertion ? {value:assertion.fact.value,sourceAssertionId:assertion.assertionId} : null
      }
      const prior = current?.profile
      const profile: CanonicalPlaceProfileContent = {
        displayName:selected('name') as CanonicalPlaceProfileContent['displayName'],
        formattedAddress:(selected('formatted-address') ?? prior?.formattedAddress ?? null) as CanonicalPlaceProfileContent['formattedAddress'],
        location:(selected('location') ?? prior?.location ?? null) as CanonicalPlaceProfileContent['location'],
        operationalStatus:(selected('operational-status') ?? prior?.operationalStatus ?? null) as CanonicalPlaceProfileContent['operationalStatus'],
        phone:prior?.phone ?? null,website:prior?.website ?? null,openingHours:prior?.openingHours ?? null,
        taxonomyAssignments:classification ? [{...classification,sourceAssertionId:assertions.find(a=>a.fact.kind==='taxonomy')!.assertionId}] : prior?.taxonomyAssignments ?? [],
        areaAssignments:prior?.areaAssignments ?? [],media:prior?.media ?? [],
      }
      const evidence = [...new Set([
        ...[profile.displayName,profile.formattedAddress,profile.location,profile.operationalStatus,
          profile.phone,profile.website,profile.openingHours].flatMap(fact=>fact ? [fact.sourceAssertionId] : []),
        ...profile.taxonomyAssignments.map(fact=>fact.sourceAssertionId),
        ...profile.areaAssignments.map(fact=>fact.sourceAssertionId),
        ...profile.media.map(fact=>fact.sourceAssertionId),
      ])]
      const result = await knowledge.publishProfile({schemaVersion:'catalog-publish-profile-command.v1',
        commandId:publicCatalogUuid('public-profile',observationId,String(current?.revision ?? 0)),placeId,
        expectedRevision:current?.revision ?? null,policyVersion:actor.reference,
        rationale:'Official public basic facts; absent facts preserve earlier selected evidence.',evidenceAssertionIds:evidence,profile},{actor})
      if (result.outcome !== 'accepted') throw new Error(`Public profile rejected: ${result.rejection.code}`)
      await projection.projectProfile(result.currentProfile)
      return {outcome:'published',placeId}
    },
  }
}
