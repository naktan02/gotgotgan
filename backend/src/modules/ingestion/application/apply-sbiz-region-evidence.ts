import { IngestionIdConflictError, type SourceObservationRecord } from '../domain/model.js'
import type { PublicCatalogRecord } from '../domain/public-catalog.js'
import type { PublicSbizRegionEvidence } from '../domain/public-catalog-sbiz-regions.js'
import { fingerprint } from './fingerprint.js'
import { publicCatalogUuid } from './public-catalog-identifiers.js'
import { recordSourceObservation } from './record-source-observation.js'
import type { PublicCatalogRun } from './ports/public-catalog-store.js'
import type { SbizRegionApplicationDependencies, SbizRegionCurrentProfile, SbizRegionProfileContent } from './ports/sbiz-region-application.js'

export type SbizRegionApplicationPlan = Readonly<{
  schemaVersion: 'public-catalog.sbiz-region-application.v1'
  planSha256: string
  sourceRun: PublicCatalogRun
  record: PublicCatalogRecord
  regionEvidence: PublicSbizRegionEvidence
  expectedCurrentProfile: SbizRegionCurrentProfile
  recordedAt: string
  acquiredAt: string
  observedAt: string
}>
export type SbizRegionApplicationResult = Readonly<{
  outcome: 'published' | 'replayed' | 'held'; placeId: string; reason?: string
  observationId?: string; assertionId?: string; commandId?: string; revision?: number
}>
const publicationPolicy = 'korean-public-catalog.v1'
const schemaVersion = 'public-catalog.sbiz-region-application.v1'
const rightsProfile = 'korean-public-basic.v1'
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const sha = /^[a-f0-9]{64}$/
function same(left: unknown, right: unknown) { return fingerprint(left) === fingerprint(right) }
function instant(value: string) { return /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN }

function originalObservationMatches(observation: SourceObservationRecord | undefined, plan: SbizRegionApplicationPlan, id: string): boolean {
  const { record, sourceRun: run } = plan
  const observedAt = record.sourceModifiedAt ?? `${record.sourceBasisDate ?? run.sourceBasisDate ?? run.acquiredAt.slice(0,10)}T00:00:00+09:00`
  // Migration-62 legacy file runs retain their original unannotated metadata; never rewrite it.
  const legacy = run.acquisitionKind === undefined
  const facts = legacy ? record : { ...record, collection: { runId: run.id, artifactSha256: run.artifactSha256, acquisitionKind: 'dataset-file' } }
  return observation !== undefined && observation.kind === 'source-observation' && observation.id === id &&
    observation.observationKind === 'general' && observation.providerKey === record.sourceKey && observation.externalPlaceId === record.externalId &&
    observation.acquisitionKind === (legacy ? 'documented-api' : 'dataset-file') && observation.payloadChecksum === record.fingerprint && observation.parserVersion === run.parserVersion &&
    instant(observation.observedAt) === instant(observedAt) && instant(observation.acquiredAt) === instant(run.acquiredAt) &&
    same(observation.facts, facts)
}

/** Caller pins all native CSV/run/staging hashes before supplying this immutable, per-place plan. */
export async function applySbizRegionEvidence(planInput: SbizRegionApplicationPlan, dependencies: SbizRegionApplicationDependencies): Promise<SbizRegionApplicationResult> {
  // Capture once: an asynchronous dependency must not mutate the pinned plan between checks and writes.
  const plan = structuredClone(planInput)
  const { record, sourceRun: run, regionEvidence: evidence, expectedCurrentProfile: expected } = plan
  const placeId = expected.placeId
  const held = (reason: string): SbizRegionApplicationResult => ({ outcome: 'held', placeId, reason })
  const { fingerprint: recordFingerprint, ...recordContent } = record
  if (plan.schemaVersion !== schemaVersion || !sha.test(plan.planSha256) || !uuid.test(placeId) || !uuid.test(run.id) ||
    run.sourceKey !== 'kr-sbiz' || record.sourceKey !== 'kr-sbiz' || record.attributes.sourceFamily !== 'sbiz' ||
    (run.acquisitionKind !== undefined && run.acquisitionKind !== 'dataset-file') || !run.staged || !sha.test(run.artifactSha256) || run.parserVersion === '' ||
    run.sourceBasisDate !== '2026-06-30' || (record.sourceBasisDate !== undefined && record.sourceBasisDate !== run.sourceBasisDate) ||
    !sha.test(recordFingerprint) || fingerprint(recordContent) !== recordFingerprint || record.sourceStatus.state !== 'present') return held('invalid-source-plan')
  if (record.rights.profileKey !== rightsProfile || !['https://www.data.go.kr/ugs/selectPortalPolicyView.do',
    'https://www.data.go.kr/data/15083033/fileData.do'].includes(record.rights.licenseUrl)) return held('unapproved-rights')
  const region = evidence.facts.sourceRegion
  const collection = evidence.facts.collection
  const approved = dependencies.resolveProvince(region.nativeFields.시도코드, region.nativeFields.시도명)
  if (!sha.test(evidence.fingerprint) || fingerprint(evidence.facts) !== evidence.fingerprint ||
    evidence.facts.sourceKey !== record.sourceKey || evidence.facts.externalId !== record.externalId ||
    evidence.facts.sourceCatalogRecordFingerprint !== recordFingerprint || !same(evidence.facts.rights, record.rights) ||
    evidence.facts.attributes.sourceFamily !== 'sbiz' || region.schemaVersion !== 'public-catalog.sbiz-region-evidence.v1' ||
    region.nativeFields.상가업소번호 !== record.externalId || collection.runId !== run.id || collection.artifactSha256 !== run.artifactSha256 ||
    collection.acquisitionKind !== 'dataset-file' || instant(collection.acquiredAt) !== instant(run.acquiredAt) ||
    !Number.isSafeInteger(collection.rowNumber) || collection.rowNumber < 2 || region.sourceBasisDate !== run.sourceBasisDate ||
    region.provincePolicyVersion !== 'korean-public-sbiz-provinces.v1' || region.administrativeEffectiveAt !== '2026-06-30T15:00:00.000Z' ||
    approved.outcome !== 'accepted' || approved.code !== region.province.code || approved.officialName !== region.province.name ||
    !same(approved.areaReference, evidence.areaReference) || !same(approved.areaReference, region.areaReference)) return held('region-source-proof-mismatch')
  if (![plan.recordedAt, plan.acquiredAt, plan.observedAt, run.acquiredAt].every(value => Number.isFinite(instant(value))) ||
    instant(plan.observedAt) < instant(region.administrativeEffectiveAt) || instant(plan.acquiredAt) < instant(plan.observedAt) ||
    instant(plan.acquiredAt) < instant(run.acquiredAt) || instant(plan.recordedAt) < instant(plan.acquiredAt)) return held('invalid-plan-times')
  if (expected.schemaVersion !== 'catalog-current-profile.v1' || expected.identityState !== 'active' || expected.policyVersion !== publicationPolicy ||
    !Number.isSafeInteger(expected.revision) || expected.revision < 1) return held('ineligible-pinned-profile')
  const originalObservationId = publicCatalogUuid('public-observation', run.id, record.externalId, recordFingerprint)
  const selectedIds = ['name', 'formatted-address'].map(kind => publicCatalogUuid('public-assertion', originalObservationId, kind))
  const address = record.roadAddress ?? record.jibunAddress
  if (!address || expected.profile.displayName.sourceAssertionId !== selectedIds[0] || expected.profile.displayName.value.text !== record.name ||
    expected.profile.displayName.value.languageTag !== 'ko' || expected.profile.formattedAddress === null || expected.profile.formattedAddress.sourceAssertionId !== selectedIds[1] ||
    expected.profile.formattedAddress.value.text !== address || expected.profile.formattedAddress.value.languageTag !== 'ko' ||
    selectedIds.some(id => !expected.evidenceAssertionIds.includes(id))) return held('selected-source-evidence-mismatch')
  if (expected.profile.areaAssignments.some(item => item.role === 'primary')) return held('existing-primary-area')
  if (expected.profile.areaAssignments.some(item => item.key === evidence.areaReference.key && item.version === evidence.areaReference.version)) return held('existing-target-area')
  if (expected.profile.areaAssignments.length >= 64 || expected.evidenceAssertionIds.length >= 512) return held('profile-evidence-bound')
  const identity = { providerKey: 'kr-sbiz', externalPlaceId: record.externalId }
  const linked = await dependencies.resolveProviderIdentity(identity)
  if (linked.status !== 'linked' || linked.placeId !== placeId) return held('source-identity-changed')
  if (!originalObservationMatches(await dependencies.readSourceObservation(originalObservationId), plan, originalObservationId)) return held('original-observation-mismatch')
  const selectedSources = await dependencies.readFactSources(selectedIds)
  if (selectedSources.length !== selectedIds.length || selectedSources.some(source => source.sourceObservationId !== originalObservationId ||
    source.rightsProfileKey !== rightsProfile)) return held('selected-source-evidence-mismatch')
  const operationFingerprint = fingerprint(plan)
  const observationId = publicCatalogUuid('public-sbiz-region-observation', operationFingerprint)
  const assertionId = publicCatalogUuid('public-sbiz-region-assertion', observationId, 'area')
  const commandId = publicCatalogUuid('public-sbiz-region-profile', observationId)
  const profile: SbizRegionProfileContent = { ...expected.profile,
    areaAssignments: [...expected.profile.areaAssignments, { ...evidence.areaReference, role: 'primary', sourceAssertionId: assertionId }] }
  const evidenceAssertionIds = [...expected.evidenceAssertionIds, assertionId].sort()
  const targetMatches = (current: SbizRegionCurrentProfile) => current.schemaVersion === expected.schemaVersion && current.placeId === placeId &&
    current.identityState === 'active' && current.policyVersion === publicationPolicy && current.revision === expected.revision + 1 &&
    same(current.profile, profile) && same([...current.evidenceAssertionIds].sort(), evidenceAssertionIds) &&
    instant(current.publishedAt) > instant(expected.publishedAt)
  const read = await dependencies.knowledge.readCurrentProfile(placeId)
  if (read.status !== 'available') return held('profile-unavailable')
  const alreadyApplied = targetMatches(read.currentProfile)
  if (!alreadyApplied && !same(read.currentProfile, expected)) return held('pinned-profile-changed')
  const facts = { ...evidence.facts, application: { schemaVersion, planSha256: plan.planSha256, operationFingerprint,
    originalSourceObservationId: originalObservationId, placeId, expectedRevision: expected.revision } }
  try {
    await recordSourceObservation({ id: observationId, ...identity, acquisitionKind: 'dataset-file', payloadChecksum: fingerprint(facts),
      parserVersion: schemaVersion, observedAt: plan.observedAt, acquiredAt: plan.acquiredAt, facts, confidence: 0.85, store: dependencies.ingestion })
  } catch (error) {
    if (error instanceof IngestionIdConflictError) return held('region-observation-id-reused')
    throw error
  }
  const context = { actor: { kind: 'policy' as const, reference: publicationPolicy } }
  const appended = await dependencies.knowledge.assertFacts({ schemaVersion: 'catalog-fact-assertion-batch.v1',
    batchId: publicCatalogUuid('public-sbiz-region-batch', observationId), recordedAt: plan.recordedAt,
    assertions: [{ assertionId, subject: { kind: 'provider-identity', ...identity }, fact: { kind: 'area', value: { ...evidence.areaReference, role: 'primary' } },
      sourceObservationId: observationId, observedAt: plan.observedAt, confidence: 0.85, rightsProfileKey: rightsProfile }] }, context)
  if (appended.outcome !== 'accepted') return held(`region-assertions-${appended.rejection.code}`)
  if (!same([...appended.assertionIds].sort(), [assertionId])) return held('region-assertion-receipt-mismatch')
  const published = await dependencies.knowledge.publishProfile({ schemaVersion: 'catalog-publish-profile-command.v1', commandId,
    placeId, expectedRevision: expected.revision, policyVersion: publicationPolicy,
    rationale: 'Verified native Sbiz province code/name; other selected facts preserved.', evidenceAssertionIds, profile }, context)
  if (published.outcome !== 'accepted') return held(`region-profile-${published.rejection.code}`)
  if (!targetMatches(published.currentProfile)) return held('region-profile-receipt-mismatch')
  if (await dependencies.projectProfile(published.currentProfile) !== 'projected') return held('region-projection-skipped')
  return { outcome: alreadyApplied || published.status === 'replayed' ? 'replayed' : 'published', placeId,
    observationId, assertionId, commandId, revision: published.currentProfile.revision }
}
