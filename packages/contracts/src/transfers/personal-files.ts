import { z } from 'zod'

import { uuidSchema } from '../primitives.js'
import { maximumImportListItems, revisionSchema } from './contract-primitives.js'

const text = (length: number) => z.string().trim().min(1).max(length).regex(/^[^\u0000-\u001F]+$/u)
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,512}$/)
const naverList = z.object({
  listId: identifier,
  name: text(120),
  bookmarks: z.array(z.object({
    bookmarkId: identifier,
    providerPlaceId: identifier.optional(),
    name: text(200),
    address: text(500).optional(),
    category: text(300).optional(),
    location: z.object({
      latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
    }).strict().optional(),
  }).strict()).max(maximumImportListItems),
}).strict()

export const personalImportV1Schema = z.object({
  schemaVersion: z.literal('personal-import.v1'),
  commandId: uuidSchema,
  providerKey: z.literal('naver'),
  lists: z.array(naverList).min(1).max(400),
}).strict()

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
