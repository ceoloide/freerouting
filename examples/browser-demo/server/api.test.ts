import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApi } from './api.ts';
import { rulesForBoard, type BoardId } from './boards.ts';
import type { Converter } from './convert.ts';

const RULES =
  '(rules PCB corney_island\n  (snap_angle\n    fortyfive_degree\n  )\n)\n';
const SES =
  '(session corney_island_wireless.ses\n  (base_design corney_island_wireless.dsn)\n)\n';

describe('rulesForBoard', () => {
  it('names the board in the rules header', () => {
    expect(rulesForBoard(RULES, 'corney_island_wireless')).toBe(
      RULES.replace(
        '(rules PCB corney_island',
        '(rules PCB corney_island_wireless'
      )
    );
  });

  it('keeps the shared name for the wired board and is idempotent', () => {
    expect(rulesForBoard(RULES, 'corney_island')).toBe(RULES);
    const once = rulesForBoard(RULES, 'corney_island_wireless');
    expect(rulesForBoard(once, 'corney_island_wireless')).toBe(once);
  });

  it('changes only the header', () => {
    const rules = RULES.replace(
      ')\n)\n',
      '  (comment "(rules PCB corney_island")\n)\n)\n'
    );
    expect(rulesForBoard(rules, 'corney_island_wireless')).toContain(
      '(comment "(rules PCB corney_island")'
    );
  });

  it('rejects a file without a rules header', () => {
    expect(() => rulesForBoard('(pcb foo)', 'corney_island')).toThrow(
      /rules PCB/
    );
  });
});

describe('demo API', () => {
  let corneyIslandDir: string;
  let server: Server;
  let base: string;
  const calls: string[] = [];
  let exports = 0;

  const converter: Converter = {
    exportDsn: async (id: BoardId) => {
      calls.push(`export ${id}`);
      exports += 1;
      return `(pcb ${id}.dsn)`;
    },
    importSes: async (id: BoardId, ses: string) => {
      calls.push(`import ${id} ${ses.length}`);
      return '(kicad_pcb routed)';
    },
  };

  beforeAll(async () => {
    corneyIslandDir = mkdtempSync(
      path.join(os.tmpdir(), 'browser-demo-api-test-')
    );
    mkdirSync(path.join(corneyIslandDir, 'pcbs'));
    mkdirSync(path.join(corneyIslandDir, 'freerouting'));
    // Only the wireless board exists, so the wired one must be reported as unavailable.
    writeFileSync(
      path.join(corneyIslandDir, 'pcbs', 'corney_island_wireless.kicad_pcb'),
      '(kicad_pcb)'
    );
    writeFileSync(
      path.join(corneyIslandDir, 'pcbs', 'secret.kicad_pcb'),
      '(kicad_pcb secret)'
    );
    writeFileSync(
      path.join(corneyIslandDir, 'freerouting', 'freerouting.rules'),
      RULES
    );
    const api = createApi({ corneyIslandDir, converter, maxSesBytes: 1024 });
    server = createServer((req, res) =>
      api(req, res, () => {
        res.statusCode = 418;
        res.end();
      })
    );
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server.close();
    rmSync(corneyIslandDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    calls.length = 0;
  });

  it('lists the allowlisted boards that exist', async () => {
    const response = await fetch(`${base}/api/boards`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      { id: 'corney_island_wireless', title: 'Corney Island (wireless)' },
    ]);
  });

  it('serves the board, its DSN and its renamed rules', async () => {
    const response = await fetch(`${base}/api/boards/corney_island_wireless`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      kicadPcb: '(kicad_pcb)',
      dsn: '(pcb corney_island_wireless.dsn)',
      rules: rulesForBoard(RULES, 'corney_island_wireless'),
    });
  });

  it('exports the DSN of a board once per server', async () => {
    await fetch(`${base}/api/boards/corney_island_wireless`);
    await fetch(`${base}/api/boards/corney_island_wireless`);
    expect(exports).toBe(1);
  });

  it.each([
    '/api/boards/secret',
    '/api/boards/corney_island',
    '/api/boards/..%2Fpcbs%2Fsecret',
    '/api/boards/corney_island_wireless.kicad_pcb',
    '/api/boards/corney_island_wireless/routed/extra',
    '/api/other',
  ])('refuses %s', async (url) => {
    const response = await fetch(base + url);
    expect(response.status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('refuses other methods', async () => {
    expect((await fetch(`${base}/api/boards`, { method: 'POST' })).status).toBe(
      405
    );
    expect(
      (await fetch(`${base}/api/boards/corney_island_wireless/routed`)).status
    ).toBe(405);
  });

  it('leaves other paths to the next handler', async () => {
    expect((await fetch(`${base}/index.html`)).status).toBe(418);
  });

  it('converts a routed SES into a KiCad board', async () => {
    const response = await fetch(
      `${base}/api/boards/corney_island_wireless/routed`,
      {
        method: 'POST',
        body: SES,
      }
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ kicadPcb: '(kicad_pcb routed)' });
    expect(calls).toEqual([`import corney_island_wireless ${SES.length}`]);
  });

  it('refuses a body that is not a session file', async () => {
    const response = await fetch(
      `${base}/api/boards/corney_island_wireless/routed`,
      {
        method: 'POST',
        body: '(pcb not a session)',
      }
    );
    expect(response.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('refuses a body over the size cap', async () => {
    const response = await fetch(
      `${base}/api/boards/corney_island_wireless/routed`,
      {
        method: 'POST',
        body: SES + ' '.repeat(1024),
      }
    );
    expect(response.status).toBe(413);
    expect(calls).toEqual([]);
  });

  it('refuses a streamed body that grows over the size cap', async () => {
    const chunk = new TextEncoder().encode(' '.repeat(600));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(SES));
        controller.enqueue(chunk);
        controller.enqueue(chunk);
        controller.close();
      },
    });
    const response = await fetch(
      `${base}/api/boards/corney_island_wireless/routed`,
      {
        method: 'POST',
        body,
        duplex: 'half',
      } as RequestInit
    );
    expect(response.status).toBe(413);
    expect(calls).toEqual([]);
  });
});
