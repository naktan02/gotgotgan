import { describe, expect, it, vi } from 'vitest'
import { applySbizRegionEvidence, type SbizRegionApplicationPlan } from '../application/apply-sbiz-region-evidence.js'
import { fingerprint } from '../application/fingerprint.js'
import { publicCatalogUuid } from '../application/public-catalog-identifiers.js'
import type { SbizRegionApplicationDependencies, SbizRegionAssertionBatch, SbizRegionCurrentProfile } from '../application/ports/sbiz-region-application.js'
import { decodePublicSbizRegionEvidence, normalizePublicCatalogRow } from '../adapters/public-catalog/index.js'
import type { SourceObservationRecord } from '../domain/model.js'

function fixture() {
  const run = { id: '37ffbf55-59a6-5a42-83b0-6c5a5a76007f', sourceKey: 'kr-sbiz', artifactSha256: 'a'.repeat(64),
    parserVersion: 'public-catalog.sbiz.v1', sourceBasisDate: '2026-06-30', acquisitionKind: 'dataset-file' as const,
    acquiredAt: '2026-10-01T19:00:16.543Z', staged: true }
  const row = { 상가업소번호: 'MA010120220805000001', 상호명: '가게', 도로명주소: '서울특별시 종로구 종로 1',
    시도코드: '11', 시도명: '서울특별시', 시군구코드: '11110', 시군구명: '종로구',
    행정동코드: '11110530', 행정동명: '사직동', 법정동코드: '1111011500', 법정동명: '사직동', 위도: '37.57', 경도: '126.98' }
  const normalized = normalizePublicCatalogRow(row, { sourceKey: 'kr-sbiz', family: 'sbiz',
    rights: { profileKey: 'korean-public-basic.v1', licenseUrl: 'https://www.data.go.kr/ugs/selectPortalPolicyView.do', attribution: '공공데이터포털 15083033' } })
  if (normalized.outcome !== 'accepted') throw new Error('Original record fixture rejected')
  const record = normalized.record
  const resolveProvince: SbizRegionApplicationDependencies['resolveProvince'] = (code, name) => code === '11' && name === '서울특별시'
    ? { outcome: 'accepted', code, officialName: name, areaReference: { key: 'kr-public-sbiz:adm1:11', version: 1 } }
    : { outcome: 'held', reason: 'province-code-name-mismatch' }
  const decoded = decodePublicSbizRegionEvidence({ row, record, resolveProvince,
    sourceBinding: { sourceKey: run.sourceKey, family: 'sbiz', rightsProfileKey: record.rights.profileKey, acquisitionKind: run.acquisitionKind,
      runId: run.id, artifactSha256: run.artifactSha256, artifactRelativePath: 'extracted/서울_202606.csv', rowNumber: 2,
      sourceBasisDate: run.sourceBasisDate, acquiredAt: run.acquiredAt, provincePolicyVersion: 'korean-public-sbiz-provinces.v1',
      administrativeEffectiveAt: '2026-06-30T15:00:00.000Z' } })
  if (decoded.outcome !== 'accepted') throw new Error('Region fixture rejected')
  const originalId = publicCatalogUuid('public-observation', run.id, record.externalId, record.fingerprint)
  const id = (kind: string) => publicCatalogUuid('public-assertion', originalId, kind)
  const original: SourceObservationRecord = { kind: 'source-observation', id: originalId, providerKey: 'kr-sbiz', externalPlaceId: record.externalId,
    observationKind: 'general', acquisitionKind: 'dataset-file', payloadChecksum: record.fingerprint, parserVersion: run.parserVersion,
    observedAt: '2026-06-29T15:00:00.000Z', acquiredAt: run.acquiredAt, confidence: 0.85,
    facts: { ...record, collection: { runId: run.id, artifactSha256: run.artifactSha256, acquisitionKind: run.acquisitionKind } }, fingerprint: 'c'.repeat(64) }
  const current: SbizRegionCurrentProfile = { schemaVersion: 'catalog-current-profile.v1', placeId: publicCatalogUuid('public-place', 'kr-sbiz', record.externalId),
    identityState: 'active', revision: 7, policyVersion: 'korean-public-catalog.v1', publishedAt: '2026-10-01T20:00:00.000Z',
    evidenceAssertionIds: ['name', 'formatted-address', 'location', 'operational-status', 'phone', 'website', 'opening-hours', 'taxonomy', 'country', 'media', 'supporting'].map(id).sort(),
    profile: { displayName: { value: { text: record.name, languageTag: 'ko' }, sourceAssertionId: id('name') },
      formattedAddress: { value: { text: record.roadAddress!, languageTag: 'ko' }, sourceAssertionId: id('formatted-address') },
      location: { value: record.location!, sourceAssertionId: id('location') },
      operationalStatus: { value: { status: 'unknown' }, sourceAssertionId: id('operational-status') },
      phone: { value: { display: '02-123-4567', e164: '+8221234567' }, sourceAssertionId: id('phone') },
      website: { value: { uri: 'https://example.org/place' }, sourceAssertionId: id('website') },
      openingHours: { value: { timeZone: 'Asia/Seoul', weeklyPeriods: [{ opens: { dayOfWeek: 'monday', localTime: '09:00' }, closes: { dayOfWeek: 'monday', localTime: '18:00' } }] }, sourceAssertionId: id('opening-hours') },
      taxonomyAssignments: [{ key: 'original-classification', version: 1, role: 'primary', sourceAssertionId: id('taxonomy') }],
      areaAssignments: [{ key: 'some-country', version: 1, role: 'ancestor', sourceAssertionId: id('country') }],
      media: [{ mediaReferenceId: publicCatalogUuid('fixture-media'), sourceAssertionId: id('media') }] } }
  const plan: SbizRegionApplicationPlan = { schemaVersion: 'public-catalog.sbiz-region-application.v1', planSha256: 'b'.repeat(64), sourceRun: run,
    record, regionEvidence: decoded, expectedCurrentProfile: current,
    observedAt: '2026-06-30T15:00:00.000Z', acquiredAt: '2026-10-02T08:00:00.000Z', recordedAt: '2026-10-02T08:00:00.000Z' }
  const observations = new Map<string, SourceObservationRecord>([[originalId, structuredClone(original)]])
  const batches = new Map<string, SbizRegionAssertionBatch>()
  const commands = new Map<string, SbizRegionCurrentProfile>()
  let live = structuredClone(current)
  const dependencies: SbizRegionApplicationDependencies = {
    ingestion: { append: vi.fn<SbizRegionApplicationDependencies['ingestion']['append']>(async value => {
      if (value.kind !== 'source-observation') throw new Error('Only one new observation is allowed')
      const previous = observations.get(value.id)
      if (previous) return previous.fingerprint === value.fingerprint ? 'replayed' : 'conflict'
      observations.set(value.id, structuredClone(value)); return 'recorded'
    }) },
    readSourceObservation: vi.fn<SbizRegionApplicationDependencies['readSourceObservation']>(async value => observations.get(value)),
    readFactSources: vi.fn<SbizRegionApplicationDependencies['readFactSources']>(async ids => ids.map(() => ({ sourceObservationId: originalId, rightsProfileKey: record.rights.profileKey }))),
    resolveProvince,
    resolveProviderIdentity: vi.fn<SbizRegionApplicationDependencies['resolveProviderIdentity']>(async () => ({ status: 'linked', placeId: current.placeId })),
    knowledge: {
      readCurrentProfile: vi.fn<SbizRegionApplicationDependencies['knowledge']['readCurrentProfile']>(async () => ({ status: 'available', currentProfile: structuredClone(live) })),
      assertFacts: vi.fn<SbizRegionApplicationDependencies['knowledge']['assertFacts']>(async value => {
        const previous = batches.get(value.batchId)
        if (previous && fingerprint(previous) !== fingerprint(value)) return { outcome: 'rejected', rejection: { code: 'batch-id-reused' } }
        batches.set(value.batchId, structuredClone(value))
        return { outcome: 'accepted', status: previous ? 'replayed' : 'recorded', assertionIds: value.assertions.map(assertion => assertion.assertionId) }
      }),
      publishProfile: vi.fn<SbizRegionApplicationDependencies['knowledge']['publishProfile']>(async value => {
        const previous = commands.get(value.commandId)
        if (previous) return { outcome: 'accepted', status: 'replayed', currentProfile: structuredClone(previous) }
        if (value.expectedRevision !== live.revision) return { outcome: 'rejected', rejection: { code: 'revision-conflict' } }
        live = { ...live, revision: live.revision + 1, profile: structuredClone(value.profile), evidenceAssertionIds: [...value.evidenceAssertionIds],
          publishedAt: '2026-10-02T08:00:01.000Z' }
        commands.set(value.commandId, structuredClone(live))
        return { outcome: 'accepted', status: 'applied', currentProfile: structuredClone(live) }
      }),
    },
    projectProfile: vi.fn<SbizRegionApplicationDependencies['projectProfile']>(async () => 'projected'),
  }
  return { plan, dependencies, observations, batches, commands, originalId, original, id,
    current: () => structuredClone(live), changeCurrent: (value: SbizRegionCurrentProfile) => { live = value } }
}

describe('verified native Sbiz province application', () => {
  it('adds one new area assertion and profile revision while preserving the original record, source observation and all other selected facts', async () => {
    const f = fixture(), before = fingerprint(f.plan)
    const result = await applySbizRegionEvidence(f.plan, f.dependencies)
    expect(result).toMatchObject({ outcome: 'published', revision: 8, placeId: f.plan.expectedCurrentProfile.placeId })
    expect(fingerprint(f.plan)).toBe(before)
    expect(f.observations.get(f.originalId)).toEqual(f.original)
    const next = f.current(), old = f.plan.expectedCurrentProfile
    const { areaAssignments: _old, ...oldOther } = old.profile, { areaAssignments: _new, ...newOther } = next.profile
    expect(newOther).toEqual(oldOther)
    expect(next.profile.areaAssignments).toEqual([...old.profile.areaAssignments,
      { key: 'kr-public-sbiz:adm1:11', version: 1, role: 'primary', sourceAssertionId: result.assertionId }])
    expect(next.evidenceAssertionIds).toEqual([...old.evidenceAssertionIds, result.assertionId].sort())
    expect(f.batches.size).toBe(1); expect(f.commands.size).toBe(1); expect(f.observations.size).toBe(2)
    const native = f.observations.get(result.observationId!)!
    expect(native.payloadChecksum).not.toBe(f.plan.record.fingerprint)
    expect(native.facts).toMatchObject({ rights: f.plan.record.rights, collection: { acquisitionKind: 'dataset-file', artifactSha256: f.plan.sourceRun.artifactSha256 },
      application: { originalSourceObservationId: f.originalId, expectedRevision: 7, planSha256: f.plan.planSha256 } })
    expect([...f.batches.values()][0]?.assertions).toEqual([{ assertionId: result.assertionId,
      subject: { kind: 'provider-identity', providerKey: 'kr-sbiz', externalPlaceId: f.plan.record.externalId },
      fact: { kind: 'area', value: { key: 'kr-public-sbiz:adm1:11', version: 1, role: 'primary' } },
      sourceObservationId: result.observationId, observedAt: f.plan.observedAt, confidence: 0.85, rightsProfileKey: 'korean-public-basic.v1' }])
  })
  it('replays the same operation IDs and repairs projection without a second revision', async () => {
    const f = fixture(), first = await applySbizRegionEvidence(f.plan, f.dependencies)
    const retry = await applySbizRegionEvidence(structuredClone(f.plan), f.dependencies)
    expect(retry).toEqual({ ...first, outcome: 'replayed' })
    expect(f.current().revision).toBe(8); expect(f.commands.size).toBe(1); expect(f.batches.size).toBe(1); expect(f.observations.size).toBe(2)
    expect(f.dependencies.projectProfile).toHaveBeenCalledTimes(2)
  })
  it.each(['assertions', 'profile', 'projection'] as const)('resumes a failure at %s using stable observation/assertion/command IDs', async boundary => {
    const f = fixture(), error = new Error(`${boundary} unavailable`)
    if (boundary === 'assertions') vi.mocked(f.dependencies.knowledge.assertFacts).mockRejectedValueOnce(error)
    if (boundary === 'profile') vi.mocked(f.dependencies.knowledge.publishProfile).mockRejectedValueOnce(error)
    if (boundary === 'projection') vi.mocked(f.dependencies.projectProfile).mockRejectedValueOnce(error)
    await expect(applySbizRegionEvidence(f.plan, f.dependencies)).rejects.toBe(error)
    expect(f.observations.size).toBe(2)
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: boundary === 'projection' ? 'replayed' : 'published', revision: 8 })
    expect(f.current().revision).toBe(8); expect(f.commands.size).toBe(1); expect(f.batches.size).toBe(1); expect(f.observations.size).toBe(2)
  })
  it('does not swallow actual source-read or ingestion database errors', async () => {
    const f = fixture(), error = new Error('database connection reset')
    vi.mocked(f.dependencies.readSourceObservation).mockRejectedValueOnce(error)
    await expect(applySbizRegionEvidence(f.plan, f.dependencies)).rejects.toBe(error)
    vi.mocked(f.dependencies.ingestion.append).mockRejectedValueOnce(error)
    await expect(applySbizRegionEvidence(f.plan, f.dependencies)).rejects.toBe(error)
    expect(f.dependencies.knowledge.publishProfile).not.toHaveBeenCalled()
  })
  it.each([
    (p: SbizRegionApplicationPlan) => ({ ...p, schemaVersion: 'wrong' }),
    (p: SbizRegionApplicationPlan) => ({ ...p, sourceRun: { ...p.sourceRun, sourceKey: 'kr-other' } }),
    (p: SbizRegionApplicationPlan) => ({ ...p, sourceRun: { ...p.sourceRun, acquisitionKind: 'documented-api' } }),
    (p: SbizRegionApplicationPlan) => ({ ...p, sourceRun: { ...p.sourceRun, staged: false } }),
    (p: SbizRegionApplicationPlan) => ({ ...p, record: { ...p.record, name: '다른 이름' } }),
    (p: SbizRegionApplicationPlan) => ({ ...p, expectedCurrentProfile: { ...p.expectedCurrentProfile, schemaVersion: 'wrong' } }),
    (p: SbizRegionApplicationPlan) => ({ ...p, expectedCurrentProfile: { ...p.expectedCurrentProfile, identityState: 'retired' } }),
    (p: SbizRegionApplicationPlan) => ({ ...p, expectedCurrentProfile: { ...p.expectedCurrentProfile, policyVersion: 'different-policy.v1' } }),
    (p: SbizRegionApplicationPlan) => ({ ...p, acquiredAt: '2026-06-30T00:00:00.000Z' }),
    (p: SbizRegionApplicationPlan) => ({ ...p, observedAt: '2026-06-30T00:00:00.000Z' }),
  ])('holds an ineligible immutable plan before appending records', async change => {
    const f = fixture()
    const result = await applySbizRegionEvidence(change(f.plan) as SbizRegionApplicationPlan, f.dependencies)
    expect(result.outcome).toBe('held'); expect(f.dependencies.ingestion.append).not.toHaveBeenCalled()
  })
  it.each(['name-value', 'name-id', 'address-value', 'address-id', 'missing-evidence'] as const)('requires the original exact selected name and address: %s', async kind => {
    const f = fixture(), pinned = structuredClone(f.plan.expectedCurrentProfile)
    const profile = { ...pinned.profile }
    if (kind === 'name-value') profile.displayName = { ...profile.displayName, value: { text: '다른 이름', languageTag: 'ko' } }
    if (kind === 'name-id') profile.displayName = { ...profile.displayName, sourceAssertionId: f.id('foreign-source-name') }
    if (kind === 'address-value') profile.formattedAddress = { ...profile.formattedAddress!, value: { text: '다른 주소', languageTag: 'ko' } }
    if (kind === 'address-id') profile.formattedAddress = { ...profile.formattedAddress!, sourceAssertionId: f.id('foreign-source-address') }
    const plan = { ...f.plan, expectedCurrentProfile: { ...pinned, profile,
      evidenceAssertionIds: kind === 'missing-evidence' ? pinned.evidenceAssertionIds.filter(id => id !== f.id('name')) : pinned.evidenceAssertionIds } }
    expect(await applySbizRegionEvidence(plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'selected-source-evidence-mismatch' })
    expect(f.dependencies.ingestion.append).not.toHaveBeenCalled()
  })
  it('requires both selected assertion sources to belong to the original observation and approved rights', async () => {
    const f = fixture()
    vi.mocked(f.dependencies.readFactSources).mockResolvedValueOnce([{ sourceObservationId: f.originalId, rightsProfileKey: 'korean-public-basic.v1' },
      { sourceObservationId: publicCatalogUuid('another-observation'), rightsProfileKey: 'korean-public-basic.v1' }])
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'selected-source-evidence-mismatch' })
    vi.mocked(f.dependencies.readFactSources).mockResolvedValueOnce([{ sourceObservationId: f.originalId, rightsProfileKey: 'restricted.v1' },
      { sourceObservationId: f.originalId, rightsProfileKey: 'korean-public-basic.v1' }])
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'selected-source-evidence-mismatch' })
    expect(f.dependencies.ingestion.append).not.toHaveBeenCalled()
  })
  it.each(['observation-provider', 'observation-record', 'observation-run', 'evidence-record', 'evidence-run', 'evidence-area', 'evidence-rights'] as const)('rejects mixed source proof: %s', async kind => {
    const f = fixture(), original = { ...f.original }, facts = structuredClone(f.plan.regionEvidence.facts)
    if (kind === 'observation-provider') original.providerKey = 'kr-other'
    if (kind === 'observation-record') original.payloadChecksum = 'f'.repeat(64)
    if (kind === 'observation-run') original.facts = { ...original.facts, collection: { runId: publicCatalogUuid('other-run'), artifactSha256: f.plan.sourceRun.artifactSha256, acquisitionKind: 'dataset-file' } }
    f.observations.set(f.originalId, original)
    let evidence = f.plan.regionEvidence
    if (kind === 'evidence-record') evidence = { ...evidence, facts: { ...facts, sourceCatalogRecordFingerprint: 'f'.repeat(64) } }
    if (kind === 'evidence-run') evidence = { ...evidence, facts: { ...facts, collection: { ...facts.collection, runId: publicCatalogUuid('other-run') } } }
    if (kind === 'evidence-area') evidence = { ...evidence, areaReference: { key: 'geonames:1835848', version: 1 } }
    if (kind === 'evidence-rights') evidence = { ...evidence, facts: { ...facts, rights: { ...facts.rights, profileKey: 'restricted.v1' } } }
    evidence = { ...evidence, fingerprint: fingerprint(evidence.facts) }
    expect((await applySbizRegionEvidence({ ...f.plan, regionEvidence: evidence }, f.dependencies)).outcome).toBe('held')
    expect(f.dependencies.ingestion.append).not.toHaveBeenCalled()
  })
  it('does not replace an existing primary area or duplicate an existing target assignment', async () => {
    const f = fixture(), pinned = f.plan.expectedCurrentProfile
    for (const [key, role] of [['foreign-province', 'primary'], ['kr-public-sbiz:adm1:11', 'alternate']] as const) {
      const plan = { ...f.plan, expectedCurrentProfile: { ...pinned, profile: { ...pinned.profile,
        areaAssignments: [...pinned.profile.areaAssignments, { key, version: 1, role, sourceAssertionId: f.id('existing-area') }] } } }
      expect((await applySbizRegionEvidence(plan, f.dependencies)).outcome).toBe('held')
    }
    expect(f.dependencies.ingestion.append).not.toHaveBeenCalled()
  })
  it('holds a remapped provider identity and a changed current snapshot or revision', async () => {
    const f = fixture()
    vi.mocked(f.dependencies.resolveProviderIdentity).mockResolvedValueOnce({ status: 'linked', placeId: publicCatalogUuid('foreign-place') })
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'source-identity-changed' })
    f.changeCurrent({ ...f.current(), publishedAt: '2026-10-01T20:00:01.000Z' })
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'pinned-profile-changed' })
    f.changeCurrent({ ...f.plan.expectedCurrentProfile, revision: 8 })
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'pinned-profile-changed' })
    expect(f.dependencies.ingestion.append).not.toHaveBeenCalled()
  })
  it('keeps a CAS rejection held and does not project a rejected publication', async () => {
    const f = fixture()
    vi.mocked(f.dependencies.knowledge.publishProfile).mockResolvedValueOnce({ outcome: 'rejected', rejection: { code: 'revision-conflict' } })
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'region-profile-revision-conflict' })
    expect(f.current().revision).toBe(7); expect(f.dependencies.projectProfile).not.toHaveBeenCalled()
  })
  it('holds semantic assertion and observation ID conflicts without swallowing database errors', async () => {
    const f = fixture()
    vi.mocked(f.dependencies.ingestion.append).mockResolvedValueOnce('conflict')
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'region-observation-id-reused' })
    vi.mocked(f.dependencies.knowledge.assertFacts).mockResolvedValueOnce({ outcome: 'rejected', rejection: { code: 'subject-unavailable' } })
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'region-assertions-subject-unavailable' })
    expect(f.dependencies.knowledge.publishProfile).not.toHaveBeenCalled()
  })
  it('does not call a changed profile an own replay merely because its region matches', async () => {
    const f = fixture()
    await applySbizRegionEvidence(f.plan, f.dependencies)
    const next = f.current()
    f.changeCurrent({ ...next, profile: { ...next.profile, phone: null } })
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'pinned-profile-changed' })
    expect(f.dependencies.knowledge.publishProfile).toHaveBeenCalledTimes(1)
  })
  it('does not accept a malformed accepted assertion/profile receipt or skipped projection as completion', async () => {
    const f = fixture()
    vi.mocked(f.dependencies.knowledge.assertFacts).mockResolvedValueOnce({ outcome: 'accepted', status: 'replayed', assertionIds: [] })
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'region-assertion-receipt-mismatch' })
    vi.mocked(f.dependencies.knowledge.publishProfile).mockResolvedValueOnce({ outcome: 'accepted', status: 'replayed', currentProfile: f.plan.expectedCurrentProfile })
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'region-profile-receipt-mismatch' })
    vi.mocked(f.dependencies.projectProfile).mockResolvedValueOnce('skipped')
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'region-projection-skipped' })
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'replayed' })
  })
  it('copies a plan once so a dependency cannot change the validated record during awaited work', async () => {
    const f = fixture()
    vi.mocked(f.dependencies.resolveProviderIdentity).mockImplementationOnce(async () => {
      Object.assign(f.plan.record, { name: 'changed after source validation' })
      return { status: 'linked', placeId: f.plan.expectedCurrentProfile.placeId }
    })
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'published' })
    expect(f.current().profile.displayName.value.text).toBe('가게')
  })
})

describe('unchanged public catalog identifiers', () => {
  it('preserves existing observation and assertion UUID bytes', () => {
    const observation = publicCatalogUuid('public-observation', '37ffbf55-59a6-5a42-83b0-6c5a5a76007f', 'MA010120220805000001', 'f'.repeat(64))
    expect(observation).toBe('b2cc6e15-f1be-5c59-8047-d84ff13914fc')
    expect(publicCatalogUuid('public-assertion', observation, 'name')).toBe('b27f947d-37f6-5013-b02f-bf1187572258')
  })
})

describe('observed legacy Sbiz source metadata', () => {
  function legacyFixture() {
    const f = fixture()
    const { acquisitionKind: _kind, ...run } = f.plan.sourceRun
    const plan = { ...f.plan, sourceRun: run }
    const original: SourceObservationRecord = { ...f.original, acquisitionKind: 'documented-api', facts: structuredClone(f.plan.record) }
    f.observations.set(f.originalId, structuredClone(original))
    return { ...f, plan, original }
  }
  it('binds new dataset-file region evidence to an unchanged legacy run/observation and replays without another revision', async () => {
    const f = legacyFixture(), before = structuredClone(f.original)
    const result = await applySbizRegionEvidence(f.plan, f.dependencies)
    expect(result).toMatchObject({ outcome: 'published', revision: 8 })
    expect(f.plan.sourceRun).not.toHaveProperty('acquisitionKind')
    expect(f.observations.get(f.originalId)).toEqual(before)
    expect(f.observations.get(f.originalId)?.facts).not.toHaveProperty('collection')
    expect(f.observations.get(result.observationId!)?.acquisitionKind).toBe('dataset-file')
    expect(f.observations.get(result.observationId!)?.facts.collection).toMatchObject({ acquisitionKind: 'dataset-file', artifactSha256: f.plan.sourceRun.artifactSha256 })
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toEqual({ ...result, outcome: 'replayed' })
    expect(f.current().revision).toBe(8); expect(f.commands.size).toBe(1); expect(f.observations.size).toBe(2)
  })
  it.each(['collection', 'dataset-file-observation', 'parser', 'checksum', 'observedAt', 'acquiredAt', 'record'] as const)('holds a changed legacy original proof: %s', async kind => {
    const f = legacyFixture(), changed = { ...f.original }
    if (kind === 'collection') changed.facts = { ...changed.facts, collection: { runId: f.plan.sourceRun.id, artifactSha256: f.plan.sourceRun.artifactSha256, acquisitionKind: 'dataset-file' } }
    if (kind === 'dataset-file-observation') changed.acquisitionKind = 'dataset-file'
    if (kind === 'parser') changed.parserVersion = 'other-parser.v1'
    if (kind === 'checksum') changed.payloadChecksum = 'f'.repeat(64)
    if (kind === 'observedAt') changed.observedAt = '2026-06-30T15:00:00.000Z'
    if (kind === 'acquiredAt') changed.acquiredAt = '2026-10-02T00:00:00.000Z'
    if (kind === 'record') changed.facts = { ...changed.facts, name: 'another record' }
    f.observations.set(f.originalId, changed)
    expect(await applySbizRegionEvidence(f.plan, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'original-observation-mismatch' })
    expect(f.dependencies.ingestion.append).not.toHaveBeenCalled()
  })
  it('does not treat explicit API runs as legacy files or omit the verified original artifact checksum', async () => {
    const f = legacyFixture()
    expect(await applySbizRegionEvidence({ ...f.plan, sourceRun: { ...f.plan.sourceRun, acquisitionKind: 'documented-api' } }, f.dependencies))
      .toMatchObject({ outcome: 'held', reason: 'invalid-source-plan' })
    expect(await applySbizRegionEvidence({ ...f.plan, sourceRun: { ...f.plan.sourceRun, artifactSha256: '' } }, f.dependencies))
      .toMatchObject({ outcome: 'held', reason: 'invalid-source-plan' })
    expect(f.dependencies.ingestion.append).not.toHaveBeenCalled()
  })
  it('does not mix legacy observation metadata with a modern file run', async () => {
    const f = legacyFixture()
    const modern = { ...f.plan, sourceRun: { ...f.plan.sourceRun, acquisitionKind: 'dataset-file' as const } }
    expect(await applySbizRegionEvidence(modern, f.dependencies)).toMatchObject({ outcome: 'held', reason: 'original-observation-mismatch' })
    expect(f.dependencies.ingestion.append).not.toHaveBeenCalled()
  })
})
