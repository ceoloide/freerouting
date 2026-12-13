import { defineConfig } from '@playwright/test';

const viewport = { width: 1280, height: 860 };
// The video and the trace are the evidence of a run; DEMO_RECORD=off measures without their load.
const record = process.env.DEMO_RECORD !== 'off';

export default defineConfig({
  testDir: 'e2e',
  // Screenshots, the routed files, the video and the trace of each run land here.
  outputDir: process.env.DEMO_EVIDENCE_DIR || 'test-results',
  // Routing the wireless board takes about two minutes in Chrome; leave room for a slow machine.
  timeout: 20 * 60 * 1000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    channel: 'chrome',
    viewport,
    video: record ? { mode: 'on', size: viewport } : 'off',
    // The video already shows the page; trace screenshots would slow routing down.
    trace: record ? { mode: 'on', screenshots: false, snapshots: true } : 'off',
  },
  webServer: {
    command: 'npm start',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: true,
    timeout: 2 * 60 * 1000,
  },
});
