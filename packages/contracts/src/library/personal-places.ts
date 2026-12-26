import { z } from 'zod'

import { uuidSchema } from '../primitives.js'
import {
  libraryCollectionRevisionV2Schema, libraryCursorSchema, libraryOperationReceiptV2Schema,
  libraryOperationRejectionV2Schema, librarySearchTextSchema,
} from './contract-primitives.js'

const placeId = uuidSchema.toLowerCase()
const selection = z.array(placeId).min(1).max(1000).refine(ids => new Set(ids).size === ids.length)
const validText = (value: string) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u.test(value)
const priceKrw = z.number().int().min(0).max(2147483647)
const menuLabel = z.string().trim().min(1).max(160).refine(validText)
const detail = (max: number) => z.string().trim().min(1).max(max).refine(validText)
const location = z.object({
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
}).strict()
const placeDetails = { address: detail(500).optional(), category: detail(300).optional(), location: location.optional() }
const searchFilters = z.object({
  text: detail(160).optional(), region: detail(160).optional(), category: detail(160).optional(),
  menu: menuLabel.optional(), tagIds: selection.optional(), visited: z.boolean().optional(),
  minVisits: z.number().int().min(1).max(1000000).optional(), minRating: z.number().min(0.1).max(5).optional(),
  near: location.extend({ meters: z.number().int().min(1).max(200000) }).optional(),
}).strict()
const pageRequest = {
  schemaVersion: z.literal('personal-place-query.v1'),
  limit: z.number().int().min(1).max(50).optional(),
  cursor: libraryCursorSchema.optional(),
}
const searchScopes = z.enum(['history', 'recommendations'])
export const personalPlaceQuerySchema = z.discriminatedUnion('scope', [
  z.object({ ...pageRequest, scope: z.literal('shared'), publicationId: placeId }).strict(),
  z.object({ ...pageRequest, scope: z.literal('list'), collectionId: placeId }).strict(),
  z.object({
    ...pageRequest, scope: z.literal('find'), filters: searchFilters,
    collectionIds: selection.optional(), matchLists: z.enum(['any','all']).optional(),
    order: z.enum(['newest', 'oldest']).optional(),
  }).strict(),
  z.object({
    ...pageRequest, scope: z.literal('review'), collectionId: placeId,
    reviewIds: selection.optional(), importPlanId: placeId.optional(),
  }).strict(),
  z.object({ ...pageRequest, scope: searchScopes, query: librarySearchTextSchema.refine(validText).optional() }).strict(),
  z.object({ ...pageRequest, scope: z.literal('menu'), query: menuLabel, inCollectionId: placeId.optional() }).strict(),
])

const tagSet = z.array(placeId).max(100).refine(ids => new Set(ids).size === ids.length)
const rating = z.number().min(0.1).max(5).multipleOf(0.1).nullable()
const personalPlace = z.object({
  privateRevision: uuidSchema.optional(), privateRating: rating.optional(), privateTagIds: tagSet.optional(),
  ...placeDetails,
  menus: z.array(menuLabel).optional(),
  menuPrices: z.array(z.object({ label: menuLabel, priceKrw }).strict()).optional(),
  providers: z.array(z.enum(['naver', 'google'])).optional(),
  naverPlaceId: z.string().regex(/^[0-9]{1,32}$/).optional(),
  importedNotes: z.array(z.object({
    provider: z.enum(['google', 'naver']), kind: z.enum(['note', 'comment']), text: z.string().max(4000),
  }).strict()).optional(),
  id: uuidSchema, name: z.string().nullable(), note: z.string().nullable(), canonicalPlaceId: uuidSchema.nullable(),
}).strict()

const page = {
  schemaVersion: z.literal('personal-place-page.v1'),
  items: z.array(personalPlace).max(50),
  nextCursor: libraryCursorSchema.optional(),
}
export const personalPlacePageSchema = z.discriminatedUnion('scope', [
  z.object({
    ...page, scope: z.literal('shared'), publicationVersion: libraryCollectionRevisionV2Schema,
    items: z.array(z.object({
      id: uuidSchema, name: z.string().nullable(), canonicalPlaceId: uuidSchema.nullable(),
    }).strict()).max(50),
  }).strict(),
  z.object({ ...page, scope: z.enum(['list', 'review']), collectionRevision: libraryCollectionRevisionV2Schema }).strict(),
  z.object({ ...page, scope: searchScopes }).strict(),
  z.object({ ...page, scope: z.literal('find') }).strict(),
  z.object({
    ...page, scope: z.literal('menu'),
    items: z.array(personalPlace.extend({
      matchedMenu: z.object({ label: menuLabel, confirmedAt: z.iso.datetime({ offset: true }) }).strict(),
    })).max(50),
  }).strict(),
])

const command = {
  schemaVersion: z.literal('personal-place-command.v1'),
  commandId: placeId,
  collectionId: placeId,
  expectedCollectionRevision: libraryCollectionRevisionV2Schema,
}
const sources = z.array(z.object({
  collectionId: placeId, expectedCollectionRevision: libraryCollectionRevisionV2Schema,
}).strict()).min(1).max(100).refine(rows => new Set(rows.map(row => row.collectionId)).size === rows.length)
export const personalPlaceCommandSchema = z.discriminatedUnion('kind', [
  z.object({ ...command, kind: z.literal('share-labels'), publicationId: placeId,
    labels: z.array(z.object({ placeId, label: detail(200) }).strict()).max(10000)
      .refine(rows => new Set(rows.map(row => row.placeId)).size === rows.length),
  }).strict(),
  z.object({
    schemaVersion: command.schemaVersion, commandId: placeId, kind: z.literal('compose'),
    collectionId: placeId, name: detail(120), mode: z.enum(['copy', 'move']), sources,
    filters: searchFilters.optional(),
    placeIds: z.array(placeId).min(1).max(10000).refine(ids => new Set(ids).size === ids.length).optional(),
  }).strict().refine(value => value.mode === 'copy' || (value.sources.length === 1 && !!value.placeIds)),
  z.object({
    ...command, kind: z.literal('save'),
    items: z.array(z.object({
      ...placeDetails,
      name: z.string().trim().min(1).max(200).refine(validText),
      note: z.string().trim().max(4000).refine(validText).optional(),
    }).strict()).min(1).max(1000),
  }).strict(),
  z.object({ ...command, kind: z.enum(['include', 'remove', 'restore']), placeIds: selection }).strict(),
  z.object({
    ...command, kind: z.literal('edit'), placeId, expectedPlaceRevision: placeId,
    name: detail(200), note: detail(4000).nullable(), address: detail(500).nullable(),
    category: detail(300).nullable(), location: location.nullable(),
  }).strict(),
  z.object({ ...command, kind: z.literal('classify'), placeId, expectedPlaceRevision: placeId, tagIds: tagSet, rating }).strict(),
  z.object({ ...command, kind: z.literal('confirm-menu'), placeId, label: menuLabel, priceKrw: priceKrw.optional() }).strict(),
  z.object({ ...command, kind: z.literal('remove-menu'), placeId, label: menuLabel }).strict(),
])
const resultVersion = z.literal('personal-place-command-result.v1')
const ids = z.array(uuidSchema).max(10000)
export const personalPlaceCommandResultSchema = z.discriminatedUnion('outcome', [
  z.object({
    schemaVersion: resultVersion, outcome: z.literal('accepted'), receipt: libraryOperationReceiptV2Schema,
    added: ids, removed: ids, review: ids, collectionRevision: libraryCollectionRevisionV2Schema,
  }).strict(),
  z.object({
    schemaVersion: resultVersion, outcome: z.literal('rejected'), commandId: uuidSchema,
    rejection: libraryOperationRejectionV2Schema,
  }).strict(),
])
