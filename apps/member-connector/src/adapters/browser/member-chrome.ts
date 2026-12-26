// Keep Playwright's implicit Chromium flags from disabling the browser sandbox.
export const memberChromeOptions = Object.freeze({
  channel: 'chrome',
  chromiumSandbox: true,
  headless: false,
  acceptDownloads: false,
} as const)
