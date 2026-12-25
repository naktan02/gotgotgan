import styles from './place-attributions.module.css'

export type PlaceAttribution = Readonly<{ label: string; uri?: string }>

function publicUri(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? value : undefined
  } catch { return undefined }
}

export function PlaceAttributions({ items }: Readonly<{ items: readonly PlaceAttribution[] }>) {
  if (items.length === 0) return null
  return <section aria-label="장소 정보 출처" className={styles.attributions}>
    <span>정보 출처</span>
    <ul>{items.map((item, index) => {
      const uri = publicUri(item.uri)
      return <li key={`${item.label}-${index}`}>{uri
        ? <a href={uri} target="_blank" rel="noreferrer">{item.label}</a>
        : item.label}</li>
    })}</ul>
    <a href="/data-licenses" target="_blank" rel="noreferrer">출처와 이용조건 · 라이선스 전문</a>
  </section>
}
