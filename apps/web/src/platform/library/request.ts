export type Schema<T> = Readonly<{
  safeParse: (value: unknown) =>
    | Readonly<{ success: true; data: T }>
    | Readonly<{ success: false; data?: undefined }>
}>

export function parseQuery<T>(
  request: Request,
  schema: Schema<T>,
  repeatedKeys: readonly string[] = [],
): T | undefined {
  const values: Record<string, string | string[]> = {}
  for (const [key, value] of new URL(request.url).searchParams) {
    if (repeatedKeys.includes(key)) {
      const current = values[key]
      values[key] = Array.isArray(current) ? [...current, value] : [value]
    } else if (key in values) {
      return undefined
    } else {
      values[key] = value
    }
  }
  return schema.safeParse(values).data
}

export async function requestBody<T>(request: Request, schema: Schema<T>): Promise<T | undefined> {
  try {
    return schema.safeParse(await request.json()).data
  } catch {
    return undefined
  }
}

export async function responseJson(response: Response): Promise<unknown> {
  if (!response.headers.get('content-type')?.includes('json')) {
    throw new Error('Place Backend returned an unsupported response')
  }
  return response.json()
}
