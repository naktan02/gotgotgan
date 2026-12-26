import { z } from 'zod'

import { uuidSchema } from '../primitives.js'
import { maximumImportListItems, revisionSchema } from './contract-primitives.js'

const text = (length: number) => z.string().trim().min(1).max(length).regex(/^[^\u0000-\u001F\ud800-\udfff]+$/u)
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,512}$/)
const note = z.string().min(1).max(4000).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]+$/u)
const place = {
  name: text(200),
  address: text(500).optional(),
  note: note.optional(), comment: note.optional(),
  location: z.object({
    latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
  }).strict().optional(),
}
const naverList = z.object({
  listId: identifier,
  name: text(120),
  bookmarks: z.array(z.object({
    ...place, bookmarkId: identifier, providerPlaceId: identifier.optional(), category: text(300).optional(),
  }).strict()).max(maximumImportListItems),
}).strict()
export const googleListV1Schema = z.object({
  listId: text(200),
  name: text(120),
  bookmarks: z.array(z.object({
    ...place, mapsUrl: text(4096).optional(),
  }).strict()).max(maximumImportListItems),
}).strict()

const command = { schemaVersion: z.literal('personal-import.v1'), commandId: uuidSchema }
export const personalImportV1Schema = z.discriminatedUnion('providerKey', [
  z.object({ ...command, providerKey: z.literal('naver'), lists: z.array(naverList).min(1).max(400) }).strict(),
  z.object({
    ...command, providerKey: z.literal('google'), source: z.literal('maps-browser').optional(),
    lists: z.array(googleListV1Schema).min(1).max(400),
  }).strict(),
])

export const googleExportV1Schema = z.object({
  schemaVersion: z.literal('google-export.v1'), collectionId: uuidSchema, expectedVersion: revisionSchema.optional(),
  includeNames: z.boolean().default(false),
  includeLocations: z.boolean().default(false),
}).strict()
export const googleExportResultV1Schema = z.object({
  schemaVersion: z.literal('google-export-result.v1'),
  collectionVersion: revisionSchema,
  total: z.number().int().nonnegative(),
  shortlists: z.array(z.object({ count: z.number().int().min(1).max(20), url: z.string().max(2048) }).strict()),
  files: z.array(z.object({ csv: z.string(), rows: z.number().int().min(1).max(2000) }).strict()),
  needsReview: z.array(uuidSchema),
}).strict()
export type GoogleExportV1 = z.infer<typeof googleExportV1Schema>
export type GoogleListV1 = z.infer<typeof googleListV1Schema>

export const personalImportResultV1Schema = z.object({
  schemaVersion: z.literal('personal-import-result.v1'),
  status: z.enum(['applied', 'replayed']),
  snapshots: z.array(z.object({
    snapshotId: uuidSchema,
    snapshotVersion: revisionSchema,
    lists: z.array(z.object({
      sourceListId: text(512),
      name: text(120),
      itemCount: z.number().int().min(0).max(maximumImportListItems),
    }).strict()).min(1).max(50),
  }).strict()).min(1).max(400),
}).strict()

export type PersonalImportV1 = z.infer<typeof personalImportV1Schema>
export type PersonalImportResultV1 = z.infer<typeof personalImportResultV1Schema>
