import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PlaceAttributions } from './PlaceAttributions'

describe('place source disclosure', () => {
  it('shows source credits and opens bundled license text without losing the place view', () => {
    const html = renderToStaticMarkup(<PlaceAttributions items={[{ label: '한국문화정보원', uri: 'https://www.data.go.kr/data/15111386/fileData.do' }]} />)
    expect(html).toContain('한국문화정보원')
    expect(html).toContain('href="/data-licenses"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('장소 정보 출처')
  })

  it('renders an unsafe URI as text and emits no empty disclosure block', () => {
    expect(renderToStaticMarkup(<PlaceAttributions items={[]} />)).toBe('')
    const html = renderToStaticMarkup(<PlaceAttributions items={[{ label: '<script>source</script>', uri: 'javascript:alert(1)' }]} />)
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })
})
