import type { SourceObservationRecord } from '../../domain/model.js'
import type { IngestionStore } from './ingestion-store.js'
import type { PublicSbizRegionAreaReference } from '../../domain/public-catalog-sbiz-regions.js'

type Selected<T> = Readonly<{ value: T; sourceAssertionId: string }>
type Text = Readonly<{ text: string; languageTag?: string }>
type Area = Readonly<{ key: string; version: number; role: 'primary' | 'ancestor' | 'alternate'; sourceAssertionId: string }>
type Day = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday'

/** Consumer-owned shape preserves the complete selected profile through the injected knowledge API. */
export type SbizRegionProfileContent = Readonly<{
  displayName: Selected<Text>
  formattedAddress: Selected<Text> | null
  location: Selected<Readonly<{ latitude: number; longitude: number }>> | null
  operationalStatus: Selected<Readonly<{ status: 'operating' | 'temporarily-closed' | 'permanently-closed' | 'unknown' }>> | null
  phone: Selected<Readonly<{ display: string; e164?: string }>> | null
  website: Selected<Readonly<{ uri: string }>> | null
  openingHours: Selected<Readonly<{ timeZone: string; weeklyPeriods: readonly Readonly<{
    opens: Readonly<{ dayOfWeek: Day; localTime: string }>; closes: Readonly<{ dayOfWeek: Day; localTime: string }>
  }>[] }>> | null
  taxonomyAssignments: readonly Readonly<{ key: string; version: number; role: 'primary' | 'secondary' | 'attribute'; sourceAssertionId: string }>[]
  areaAssignments: readonly Area[]
  media: readonly Readonly<{ mediaReferenceId: string; sourceAssertionId: string }>[]
}>

export type SbizRegionCurrentProfile = Readonly<{
  schemaVersion: 'catalog-current-profile.v1'; placeId: string; identityState: 'active' | 'redirected' | 'retired'
  revision: number; policyVersion: string; publishedAt: string; evidenceAssertionIds: readonly string[]
  profile: SbizRegionProfileContent
}>
type Context = Readonly<{ actor: Readonly<{ kind: 'policy'; reference: string }> }>
export type SbizRegionAssertionBatch = Readonly<{
  schemaVersion: 'catalog-fact-assertion-batch.v1'; batchId: string; recordedAt: string
  assertions: readonly Readonly<{
    assertionId: string
    subject: Readonly<{ kind: 'provider-identity'; providerKey: string; externalPlaceId: string }>
    fact: Readonly<{ kind: 'area'; value: PublicSbizRegionAreaReference & Readonly<{ role: 'primary' }> }>
    sourceObservationId: string; observedAt: string; confidence: number; rightsProfileKey: string
  }>[]
}>
export type SbizRegionProfileCommand = Readonly<{
  schemaVersion: 'catalog-publish-profile-command.v1'; commandId: string; placeId: string; expectedRevision: number
  policyVersion: string; rationale: string; evidenceAssertionIds: readonly string[]; profile: SbizRegionProfileContent
}>

export interface SbizRegionApplicationDependencies {
  ingestion: IngestionStore
  readSourceObservation(id: string): Promise<SourceObservationRecord | undefined>
  readFactSources(ids: readonly string[]): Promise<readonly Readonly<{ sourceObservationId: string; rightsProfileKey: string }>[]>
  resolveProviderIdentity(identity: Readonly<{ providerKey: string; externalPlaceId: string }>): Promise<
    Readonly<{ status: 'linked'; placeId: string }> | Readonly<{ status: 'not-found' }>>
  resolveProvince(code: unknown, name: unknown):
    | Readonly<{ outcome: 'accepted'; code: string; officialName: string; areaReference: PublicSbizRegionAreaReference }>
    | Readonly<{ outcome: 'held'; reason: string }>
  knowledge: Readonly<{
    readCurrentProfile(placeId: string): Promise<
      Readonly<{ status: 'available'; currentProfile: SbizRegionCurrentProfile }> |
      Readonly<{ status: 'not-found'; placeId: string }> | Readonly<{ status: 'invalid'; issues: readonly unknown[] }>>
    assertFacts(batch: SbizRegionAssertionBatch, context: Context): Promise<
      Readonly<{ outcome: 'accepted'; status: 'recorded' | 'replayed'; assertionIds: readonly string[] }> |
      Readonly<{ outcome: 'rejected'; rejection: Readonly<{ code: string }> }>>
    publishProfile(command: SbizRegionProfileCommand, context: Context): Promise<
      Readonly<{ outcome: 'accepted'; status: 'applied' | 'replayed'; currentProfile: SbizRegionCurrentProfile }> |
      Readonly<{ outcome: 'rejected'; rejection: Readonly<{ code: string }> }>>
  }>
  projectProfile(profile: SbizRegionCurrentProfile): Promise<'projected' | 'skipped'>
}
