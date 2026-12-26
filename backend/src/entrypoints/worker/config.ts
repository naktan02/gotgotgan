import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { z } from 'zod'

import { loadCaptureArtifactConfig } from '../../platform/config/capture-artifacts.js'

const databaseEnvironmentSchema = z.object({
  PLACE_DATABASE_URL_FILE: z.string().min(1),
  PLACE_WORKER_DATABASE_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(10),
  PLACE_WORKER_DATABASE_IDLE_TIMEOUT_MILLISECONDS: z.coerce
    .number().int().min(1).max(600_000),
  PLACE_WORKER_DATABASE_CONNECTION_TIMEOUT_MILLISECONDS: z.coerce
    .number().int().min(1).max(60_000),
})

const artifactEnvironmentSchema = databaseEnvironmentSchema.extend({
  PLACE_CAPTURE_ROOT: z.string().min(1),
  PLACE_CAPTURE_KEYRING_FILE: z.string().min(1),
  PLACE_CAPTURE_MAXIMUM_BYTES: z.coerce
    .number().int().min(1).max(104_857_600),
})

const environmentSchema = artifactEnvironmentSchema.extend({
  PLACE_CAPTURE_SWEEP_BATCH_SIZE: z.coerce.number().int().min(1).max(1_000),
})

const webImportAcquisitionEnvironmentSchema = artifactEnvironmentSchema.extend({
  PLACE_WEB_IMPORT_ACQUISITION_WORKER_ID: z.string().min(1).max(200).optional(),
  PLACE_WEB_IMPORT_ACQUISITION_LEASE_MILLISECONDS: z.coerce
    .number().int().min(150_000).max(840_000).default(600_000),
  PLACE_WEB_IMPORT_ACQUISITION_IDLE_MILLISECONDS: z.coerce
    .number().int().min(100).max(60_000).default(1_000),
  PLACE_WEB_IMPORT_ACQUISITION_MAXIMUM_JOBS: z.coerce
    .number().int().min(1).max(10_000).default(100),
})

const materializationEnvironmentSchema = databaseEnvironmentSchema.extend({
  PLACE_IMPORT_MATERIALIZATION_LEASE_MILLISECONDS: z.coerce
    .number().int().min(1_000).max(600_000).default(60_000),
  PLACE_IMPORT_MATERIALIZATION_IDLE_MILLISECONDS: z.coerce
    .number().int().min(100).max(60_000).default(1_000),
  PLACE_IMPORT_MATERIALIZATION_MAXIMUM_JOBS: z.coerce
    .number().int().min(1).max(100_000).default(10_000),
})

const transferMaterializationEnvironmentSchema = databaseEnvironmentSchema.extend({
  PLACE_TRANSFER_MATERIALIZATION_WORKER_ID: z.string().min(1).max(200).optional(),
  PLACE_TRANSFER_MATERIALIZATION_LEASE_MILLISECONDS: z.coerce
    .number().int().min(1_000).max(600_000).default(30_000),
  PLACE_TRANSFER_MATERIALIZATION_MAXIMUM_BACKOFF_MILLISECONDS: z.coerce
    .number().int().min(1_000).max(86_400_000).default(900_000),
  PLACE_TRANSFER_MATERIALIZATION_POLL_MILLISECONDS: z.coerce
    .number().int().min(100).max(60_000).default(1_000),
  PLACE_TRANSFER_MATERIALIZATION_SWEEP_LIMIT: z.coerce
    .number().int().min(1).max(1_000).default(100),
})

const providerDetailEnvironmentSchema = databaseEnvironmentSchema.extend({
  PLACE_PROVIDER_DETAIL_LEASE_MILLISECONDS: z.coerce
    .number().int().min(30_000).max(600_000).default(60_000),
  PLACE_PROVIDER_DETAIL_IDLE_MILLISECONDS: z.coerce
    .number().int().min(100).max(60_000).default(1_000),
  PLACE_PROVIDER_DETAIL_MAXIMUM_ATTEMPTS: z.coerce
    .number().int().min(1).max(10).default(3),
  PLACE_PROVIDER_DETAIL_MAXIMUM_JOBS: z.coerce
    .number().int().min(1).max(10_000).default(100),
  PLACE_PROVIDER_DETAIL_RETRY_BASE_MILLISECONDS: z.coerce
    .number().int().min(1_000).max(600_000).default(30_000),
  PLACE_PROVIDER_DETAIL_FRESHNESS_MILLISECONDS: z.coerce
    .number().int().min(60_000).max(31_536_000_000).default(604_800_000),
  PLACE_PROVIDER_DETAIL_REFRESH_BATCH_SIZE: z.coerce
    .number().int().min(1).max(1_000).default(100),
  PLACE_PROVIDER_DETAIL_SOURCE: z.enum(['naver','google']).default('naver'),
})

const googleVerificationSchema = z.object({
  PLACE_GOOGLE_PLACES_API_KEY_FILE: z.string().min(1),
  PLACE_GOOGLE_PLACES_BASE_URL: z.literal('https://places.googleapis.com/v1/'),
  PLACE_GOOGLE_TIMEOUT_MILLISECONDS: z.coerce.number().int().min(100).max(30000),
})

const naverDetailSchema = z.object({
  PLACE_TRACEFORGE_NAVER_PACK_FILE: z.string().min(1),
  PLACE_TRACEFORGE_NAVER_PACK_SHA256: z.string().regex(/^[a-f0-9]{64}$/),
  PLACE_TRACEFORGE_NAVER_PACK_VERSION: z.string().regex(/^\d+\.\d+\.\d+$/),
  PLACE_TRACEFORGE_PROFILE_ROOT: z.string().min(1),
  PLACE_TRACEFORGE_RUNNER_FILE: z.string().min(1),
  PLACE_TRACEFORGE_RUNNER_SHA256: z.string().regex(/^[a-f0-9]{64}$/),
})

export type WorkerDatabaseConfig = Readonly<{
  connectionString: string
  maxConnections: number
  idleTimeoutMilliseconds: number
  connectionTimeoutMilliseconds: number
}>

export type CaptureSweepConfig = Readonly<{
  database: WorkerDatabaseConfig
  artifacts: Readonly<{
    root: string
    activeKeyId: string
    keys: Readonly<Record<string, Uint8Array>>
    maximumBytes: number
  }>
  limit: number
}>

export type ImportMaterializationConfig = Readonly<{
  database: WorkerDatabaseConfig
  leaseMilliseconds: number
  idleMilliseconds: number
  maximumJobs: number
}>

export type WebImportAcquisitionConfig = Readonly<{
  database: WorkerDatabaseConfig
  artifacts: Readonly<{
    root: string
    activeKeyId: string
    keys: Readonly<Record<string, Uint8Array>>
    maximumBytes: number
  }>
  workerId: string
  leaseMilliseconds: number
  idleMilliseconds: number
  maximumJobs: number
}>

export type TransferMaterializationConfig = Readonly<{
  database: WorkerDatabaseConfig
  workerId: string
  leaseMilliseconds: number
  maximumBackoffMilliseconds: number
  pollMilliseconds: number
  sweepLimit: number
}>

export type ProviderDetailConfig = Readonly<{
  database: WorkerDatabaseConfig
  idleMilliseconds: number
  leaseMilliseconds: number
  maximumAttempts: number
  maximumJobs: number
  retryBaseMilliseconds: number
  freshnessMilliseconds: number
  refreshBatchSize: number
}> & (
  | { google: Readonly<{ apiKey: string; baseUrl: URL; timeoutMilliseconds: number }>; traceforge?: never }
  | { google?: never; traceforge: Readonly<{
    naverPackFile: string
    naverPackVersion: string
    profileRoot: string
    runnerFile: string
  }> }
)

function configurationError(): Error {
  return new Error('Worker configuration is invalid')
}

async function readOneLineFile(path: string): Promise<string> {
  const content = await readFile(path, 'utf8')
  const value = content.endsWith('\n')
    ? content.slice(0, -1).replace(/\r$/, '')
    : content
  if (value === '' || value.includes('\n') || value.includes('\r')) throw configurationError()
  return value
}

function databaseConnectionString(value: string): string {
  const url = new URL(value)
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.username === '' || url.password === '' || url.hostname === '' ||
    url.pathname.length <= 1 || url.hash !== ''
  ) throw configurationError()
  return value
}

async function workerDatabaseConfig(
  values: z.infer<typeof databaseEnvironmentSchema>,
): Promise<WorkerDatabaseConfig> {
  return {
    connectionString: databaseConnectionString(
      await readOneLineFile(values.PLACE_DATABASE_URL_FILE),
    ),
    maxConnections: values.PLACE_WORKER_DATABASE_MAX_CONNECTIONS,
    idleTimeoutMilliseconds: values.PLACE_WORKER_DATABASE_IDLE_TIMEOUT_MILLISECONDS,
    connectionTimeoutMilliseconds:
      values.PLACE_WORKER_DATABASE_CONNECTION_TIMEOUT_MILLISECONDS,
  }
}

export async function loadCaptureSweepConfig(
  environment: NodeJS.ProcessEnv,
): Promise<CaptureSweepConfig> {
  try {
    const values = environmentSchema.parse(environment)
    const [database, artifacts] = await Promise.all([
      workerDatabaseConfig(values),
      loadCaptureArtifactConfig({
        root: values.PLACE_CAPTURE_ROOT,
        keyringFile: values.PLACE_CAPTURE_KEYRING_FILE,
        maximumBytes: values.PLACE_CAPTURE_MAXIMUM_BYTES,
      }),
    ])
    return {
      database: {
        ...database,
      },
      artifacts,
      limit: values.PLACE_CAPTURE_SWEEP_BATCH_SIZE,
    }
  } catch {
    throw configurationError()
  }
}

export async function loadImportMaterializationConfig(
  environment: NodeJS.ProcessEnv,
): Promise<ImportMaterializationConfig> {
  try {
    const values = materializationEnvironmentSchema.parse(environment)
    return {
      database: await workerDatabaseConfig(values),
      leaseMilliseconds: values.PLACE_IMPORT_MATERIALIZATION_LEASE_MILLISECONDS,
      idleMilliseconds: values.PLACE_IMPORT_MATERIALIZATION_IDLE_MILLISECONDS,
      maximumJobs: values.PLACE_IMPORT_MATERIALIZATION_MAXIMUM_JOBS,
    }
  } catch {
    throw configurationError()
  }
}

export async function loadWebImportAcquisitionConfig(
  environment: NodeJS.ProcessEnv,
): Promise<WebImportAcquisitionConfig> {
  try {
    const values = webImportAcquisitionEnvironmentSchema.parse(environment)
    const [database, artifacts] = await Promise.all([
      workerDatabaseConfig(values),
      loadCaptureArtifactConfig({
        root: values.PLACE_CAPTURE_ROOT,
        keyringFile: values.PLACE_CAPTURE_KEYRING_FILE,
        maximumBytes: values.PLACE_CAPTURE_MAXIMUM_BYTES,
      }),
    ])
    return {
      database,
      artifacts,
      workerId: values.PLACE_WEB_IMPORT_ACQUISITION_WORKER_ID ??
        `web-import-acquisition:${randomUUID()}`,
      leaseMilliseconds: values.PLACE_WEB_IMPORT_ACQUISITION_LEASE_MILLISECONDS,
      idleMilliseconds: values.PLACE_WEB_IMPORT_ACQUISITION_IDLE_MILLISECONDS,
      maximumJobs: values.PLACE_WEB_IMPORT_ACQUISITION_MAXIMUM_JOBS,
    }
  } catch {
    throw configurationError()
  }
}

export async function loadTransferMaterializationConfig(
  environment: NodeJS.ProcessEnv,
): Promise<TransferMaterializationConfig> {
  try {
    const values = transferMaterializationEnvironmentSchema.parse(environment)
    const database = await workerDatabaseConfig(values)
    if (database.maxConnections < 2) throw new Error('Transfer worker requires two DB connections')
    return {
      database,
      workerId: values.PLACE_TRANSFER_MATERIALIZATION_WORKER_ID ??
        `transfer-materialization:${randomUUID()}`,
      leaseMilliseconds: values.PLACE_TRANSFER_MATERIALIZATION_LEASE_MILLISECONDS,
      maximumBackoffMilliseconds:
        values.PLACE_TRANSFER_MATERIALIZATION_MAXIMUM_BACKOFF_MILLISECONDS,
      pollMilliseconds: values.PLACE_TRANSFER_MATERIALIZATION_POLL_MILLISECONDS,
      sweepLimit: values.PLACE_TRANSFER_MATERIALIZATION_SWEEP_LIMIT,
    }
  } catch {
    throw configurationError()
  }
}

export async function loadProviderDetailConfig(
  environment: NodeJS.ProcessEnv,
): Promise<ProviderDetailConfig> {
  try {
    const values = providerDetailEnvironmentSchema.parse(environment)
    const common = {
      database: await workerDatabaseConfig(values),
      idleMilliseconds: values.PLACE_PROVIDER_DETAIL_IDLE_MILLISECONDS,
      leaseMilliseconds: values.PLACE_PROVIDER_DETAIL_LEASE_MILLISECONDS,
      maximumAttempts: values.PLACE_PROVIDER_DETAIL_MAXIMUM_ATTEMPTS,
      maximumJobs: values.PLACE_PROVIDER_DETAIL_MAXIMUM_JOBS,
      retryBaseMilliseconds: values.PLACE_PROVIDER_DETAIL_RETRY_BASE_MILLISECONDS,
      freshnessMilliseconds: values.PLACE_PROVIDER_DETAIL_FRESHNESS_MILLISECONDS,
      refreshBatchSize: values.PLACE_PROVIDER_DETAIL_REFRESH_BATCH_SIZE,
    }
    if (values.PLACE_PROVIDER_DETAIL_SOURCE === 'google') {
      const google = googleVerificationSchema.parse(environment)
      return {
        ...common,
        google: {
          apiKey: await readOneLineFile(absolutePath(google.PLACE_GOOGLE_PLACES_API_KEY_FILE)),
          baseUrl: new URL(google.PLACE_GOOGLE_PLACES_BASE_URL),
          timeoutMilliseconds: google.PLACE_GOOGLE_TIMEOUT_MILLISECONDS,
        },
      }
    }
    const naver = naverDetailSchema.parse(environment)
    const runnerFile = absolutePath(naver.PLACE_TRACEFORGE_RUNNER_FILE)
    const naverPackFile = absolutePath(naver.PLACE_TRACEFORGE_NAVER_PACK_FILE)
    const profileRoot = absolutePath(naver.PLACE_TRACEFORGE_PROFILE_ROOT)
    await Promise.all([
      verifySha256(runnerFile, naver.PLACE_TRACEFORGE_RUNNER_SHA256),
      verifySha256(naverPackFile, naver.PLACE_TRACEFORGE_NAVER_PACK_SHA256),
    ])
    return {
      ...common,
      traceforge: {
        naverPackFile,
        naverPackVersion: naver.PLACE_TRACEFORGE_NAVER_PACK_VERSION,
        profileRoot,
        runnerFile,
      },
    }
  } catch {
    throw configurationError()
  }
}

function absolutePath(value: string): string {
  if (!path.isAbsolute(value)) throw configurationError()
  return path.normalize(value)
}

async function verifySha256(file: string, expected: string): Promise<void> {
  const contents = await readFile(file)
  const actual = createHash('sha256').update(contents).digest('hex')
  if (actual !== expected) throw configurationError()
}
