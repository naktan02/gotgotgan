import { createHash } from 'node:crypto'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DataLicenses } from './DataLicenses'
import licenseTexts from './license-texts.json'

describe('bundled source license notices', () => {
  it('preserves official license text and complete Foursquare notice from the checked source', () => {
    const checksums = { cdla: '4531a67d443284d93ffed0803df5b10634aff21c3d77e381f2d48af01d875868',
      apache: 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
      foursquare: '615246783515382a9bb26b8e46e2f9100502291f58065589a2f968a9f16b3ce6' }
    for (const key of ['cdla', 'apache', 'foursquare'] as const) {
      expect(createHash('sha256').update(licenseTexts[key]).digest('hex')).toBe(checksums[key])
    }
    expect(licenseTexts.foursquare).toContain('preserving the full content of this NOTICE.txt file')
    expect(licenseTexts.apache).toContain('END OF TERMS AND CONDITIONS')
    expect(licenseTexts.cdla).toContain('2.1. A Data Recipient may share Data')
  })

  it('renders each complete notice and states source dates and basic-fact changes', () => {
    const html = renderToStaticMarkup(<DataLicenses />)
    expect(html).toContain('CDLA Permissive 2.0 전문')
    expect(html).toContain('Apache License 2.0 전문')
    expect(html).toContain('Foursquare OS Places NOTICE')
    expect(html).toContain('2022-11-25')
    expect(html).toContain('2022-10-31')
    expect(html).toContain('2025-01-01')
    expect(html).toContain('기본정보를 발췌')
    expect(html).not.toMatch(/captureReference|sourceObservationId|\.runtime|localhost/)
  })
})
