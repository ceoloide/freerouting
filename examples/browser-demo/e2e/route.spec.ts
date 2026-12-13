// Routes the wireless Corney Island board in Chrome and checks that the routing happened in the
// page: no backend call while the engine runs, no third-party origin but the CheerpJ CDN, and an
// SES identical to the one the same bridge writes on a regular JVM.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test, type Page, type Request } from '@playwright/test';

const BOARD = 'corney_island_wireless';
const MAX_PASSES = 25;
const CHEERPJ_ORIGIN = 'https://cjrtnc.leaningtech.com';
const ROUTE_TIMEOUT = 15 * 60 * 1000;

const sha256 = (file: string) =>
  createHash('sha256').update(readFileSync(file)).digest('hex');
const segments = (pcb: string) => pcb.split('(segment').length - 1;

async function screenshot(page: Page, file: string) {
  await page.screenshot({ path: test.info().outputPath(file), fullPage: true });
}

async function saveDownload(
  page: Page,
  testId: string,
  file: string
): Promise<string> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId(testId).click(),
  ]);
  const target = test.info().outputPath(file);
  await download.saveAs(target);
  return target;
}

test('routes the wireless board in the page', async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const requests: Request[] = [];
  context.on('request', (req) => requests.push(req));
  // CheerpJ fetches many runtime files; keep every resource timing entry.
  await page.addInitScript(() =>
    performance.setResourceTimingBufferSize(1_000_000)
  );

  await page.goto('/');
  await expect(page.getByTestId('board-select')).toHaveValue(BOARD);
  await expect(page.getByTestId('view-unrouted')).toHaveAttribute(
    'data-loaded',
    'true',
    { timeout: 120_000 }
  );
  await expect(page.getByTestId('engine-status')).toHaveAttribute(
    'data-state',
    'ready',
    { timeout: 300_000 }
  );
  await screenshot(page, '1-before.png');

  await page.getByTestId('route-button').click();

  // The first counted progress event comes from the engine, with every connection still open.
  const firstPass = page.getByTestId('pass-row').first();
  await expect(firstPass).toBeVisible({ timeout: ROUTE_TIMEOUT });
  const startUnrouted = Number(
    await firstPass.getAttribute('data-start-unrouted')
  );
  expect(startUnrouted).toBeGreaterThan(0);
  await expect
    .poll(
      async () =>
        Number(await page.getByTestId('progress-unrouted').textContent()),
      {
        timeout: ROUTE_TIMEOUT,
      }
    )
    .toBeLessThan(startUnrouted / 2);
  await screenshot(page, '2-mid-route.png');

  const summary = page.getByTestId('summary');
  await expect(summary).toBeVisible({ timeout: ROUTE_TIMEOUT });
  await expect(summary).toHaveAttribute('data-completed', 'true');
  await expect(summary).toHaveAttribute('data-unrouted', '0');
  await expect(summary).toHaveAttribute('data-violations', '0');

  await expect(page.getByTestId('view-routed')).toHaveAttribute(
    'data-loaded',
    'true',
    { timeout: 300_000 }
  );
  await screenshot(page, '3-after.png');

  // No request reached the backend between the Route click and the end of routing.
  const timeline = await page.evaluate(() => {
    const mark = (name: string) =>
      performance.getEntriesByName(name, 'mark')[0]?.startTime;
    return {
      start: mark('route:start'),
      end: mark('route:end'),
      api: performance
        .getEntriesByType('resource')
        .filter((entry) => new URL(entry.name).pathname.startsWith('/api/'))
        .map((entry) => ({ url: entry.name, startTime: entry.startTime })),
    };
  });
  expect(timeline.start).toBeDefined();
  expect(timeline.end).toBeGreaterThan(timeline.start!);
  const duringRoute = timeline.api.filter(
    (e) => e.startTime >= timeline.start! && e.startTime <= timeline.end!
  );
  expect(duringRoute).toEqual([]);
  expect(
    timeline.api.some(
      (e) =>
        e.startTime > timeline.end! &&
        e.url.endsWith(`/api/boards/${BOARD}/routed`)
    )
  ).toBe(true);

  // The page's Content-Security-Policy stops KiCanvas from loading Google Fonts: Chrome reports
  // the request, but it fails with "csp" before it leaves the browser.
  const sent = (req: Request) => !/csp/i.test(req.failure()?.errorText ?? '');
  const origins = (list: Request[]) =>
    [
      ...new Set(
        list
          .map((req) => new URL(req.url()))
          .filter((url) => url.protocol.startsWith('http'))
          .map((url) => url.origin)
      ),
    ].sort();
  expect(origins(requests.filter(sent))).toEqual(
    [new URL(baseURL!).origin, CHEERPJ_ORIGIN].sort()
  );
  const blockedOrigins = origins(requests.filter((req) => !sent(req)));

  const browserSes = await saveDownload(page, 'download-ses', 'browser.ses');
  const routedPcb = readFileSync(
    await saveDownload(page, 'download-routed', 'routed.kicad_pcb'),
    'utf8'
  );
  const board = await (await request.get(`/api/boards/${BOARD}`)).json();
  expect(segments(routedPcb)).toBeGreaterThan(segments(board.kicadPcb));

  // The same bridge on a regular JVM, from the same DSN and rules, writes the same SES.
  const dsnFile = test.info().outputPath(`${BOARD}.dsn`);
  const rulesFile = test.info().outputPath(`${BOARD}.rules`);
  const jvmSes = test.info().outputPath('jvm.ses');
  writeFileSync(dsnFile, board.dsn);
  writeFileSync(rulesFile, board.rules);
  const engineDir = fileURLToPath(new URL('../public/engine', import.meta.url));
  const { jars } = JSON.parse(
    readFileSync(path.join(engineDir, 'classpath.json'), 'utf8')
  );
  const classPath = jars
    .map((jar: string) => path.join(engineDir, jar))
    .join(path.delimiter);
  const java = process.env.JAVA_HOME
    ? path.join(process.env.JAVA_HOME, 'bin', 'java')
    : 'java';
  const { stdout } = await promisify(execFile)(
    java,
    [
      '-cp',
      classPath,
      'app.freerouting.demo.BrowserRoutingBridge',
      dsnFile,
      rulesFile,
      BOARD,
      String(MAX_PASSES),
      jvmSes,
    ],
    { maxBuffer: 64 * 1024 * 1024 }
  );
  const jvm = JSON.parse(stdout.trim().split('\n').pop()!);
  expect(sha256(browserSes)).toBe(sha256(jvmSes));

  const timings = {
    board: BOARD,
    sesSha256: sha256(browserSes),
    browserWallMs: Number(await summary.getAttribute('data-wall-ms')),
    browserEngineMs: Number(await summary.getAttribute('data-engine-ms')),
    jvmEngineMs: jvm.elapsedMs,
    passes: await page.getByTestId('pass-row').count(),
    contactedOrigins: origins(requests.filter(sent)),
    blockedByCspOrigins: blockedOrigins,
  };
  writeFileSync(
    test.info().outputPath('timings.json'),
    JSON.stringify(timings, null, 2) + '\n'
  );
});

test('stops on request and keeps the best result so far', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('view-unrouted')).toHaveAttribute(
    'data-loaded',
    'true',
    { timeout: 120_000 }
  );
  await expect(page.getByTestId('engine-status')).toHaveAttribute(
    'data-state',
    'ready',
    { timeout: 300_000 }
  );
  await page.getByTestId('route-button').click();
  await expect(page.getByTestId('pass-row').first()).toBeVisible({
    timeout: ROUTE_TIMEOUT,
  });

  // CheerpJ allows no second Java call while route runs: Stop is the answer to the next progress event.
  await page.getByTestId('stop-button').click();
  const summary = page.getByTestId('summary');
  await expect(summary).toHaveAttribute('data-cancelled', 'true', {
    timeout: 120_000,
  });
  expect(Number(await summary.getAttribute('data-unrouted'))).toBeGreaterThan(
    0
  );
  await expect(page.getByTestId('view-routed')).toHaveAttribute(
    'data-loaded',
    'true',
    { timeout: 300_000 }
  );
  await expect(page.getByTestId('download-ses')).toBeVisible();
  await screenshot(page, 'stopped.png');
});
