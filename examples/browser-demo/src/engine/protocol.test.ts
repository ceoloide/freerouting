import { describe, expect, it } from 'vitest';
import {
  parseRouteResult,
  recordProgress,
  toClassPath,
  toProgress,
  type PassRow,
} from './protocol';

const RESULT = {
  completed: true,
  cancelled: false,
  unrouted: 0,
  violations: 0,
  elapsedMs: 122600,
  error: null,
  ses: '(session corney_island_wireless.ses)',
};

describe('toProgress', () => {
  it('accepts a counted event', () => {
    expect(toProgress('ROUTING', 1, 152)).toEqual({
      stage: 'ROUTING',
      pass: 1,
      unrouted: 152,
    });
    expect(toProgress('ROUTING', 3, 0)).toEqual({
      stage: 'ROUTING',
      pass: 3,
      unrouted: 0,
    });
  });

  it('ignores the uncounted -1 event that starts a pass', () => {
    expect(toProgress('ROUTING', 2, -1)).toBeNull();
  });

  it('ignores malformed arguments', () => {
    expect(toProgress('ROUTING', '1', 5)).toBeNull();
    expect(toProgress('ROUTING', 1, 2.5)).toBeNull();
    expect(toProgress('ROUTING', 1, undefined)).toBeNull();
  });
});

describe('parseRouteResult', () => {
  it('parses the bridge JSON', () => {
    expect(parseRouteResult(JSON.stringify(RESULT))).toEqual(RESULT);
  });

  it('reports an unknown unrouted count as null', () => {
    const failed = {
      ...RESULT,
      completed: false,
      unrouted: -1,
      ses: '',
      error: 'Bad DSN',
    };
    expect(parseRouteResult(JSON.stringify(failed))).toEqual({
      ...failed,
      unrouted: null,
    });
  });

  it.each([
    ['not an object', '[]'],
    ['a missing field', JSON.stringify({ ...RESULT, ses: undefined })],
    ['a wrong type', JSON.stringify({ ...RESULT, completed: 'yes' })],
    ['a negative count', JSON.stringify({ ...RESULT, violations: -1 })],
    ['a fractional count', JSON.stringify({ ...RESULT, unrouted: 1.5 })],
    ['a non-string error', JSON.stringify({ ...RESULT, error: 42 })],
  ])('rejects %s', (_case, json) => {
    expect(() => parseRouteResult(json)).toThrow();
  });

  it('rejects text that is not JSON', () => {
    expect(() => parseRouteResult('RESULT success=true')).toThrow(SyntaxError);
  });
});

describe('toClassPath', () => {
  it('maps the JARs to the CheerpJ /app/ mount, in order', () => {
    expect(
      toClassPath({
        jars: ['browser-routing-bridge.jar', 'freerouting-core-2.6.1.jar'],
      })
    ).toBe(
      '/app/engine/browser-routing-bridge.jar:/app/engine/freerouting-core-2.6.1.jar'
    );
  });

  it.each([
    null,
    {},
    { jars: [] },
    { jars: ['a.jar:b.jar'] },
    { jars: ['../a.jar'] },
    { jars: [42] },
  ])('rejects %j', (manifest) => {
    expect(() => toClassPath(manifest)).toThrow();
  });
});

describe('recordProgress', () => {
  it('opens a row per pass and tracks its latest count', () => {
    let rows: PassRow[] = [];
    rows = recordProgress(
      rows,
      { stage: 'ROUTING', pass: 1, unrouted: 152 },
      1000
    );
    rows = recordProgress(
      rows,
      { stage: 'ROUTING', pass: 1, unrouted: 7 },
      9000
    );
    rows = recordProgress(
      rows,
      { stage: 'ROUTING', pass: 2, unrouted: 7 },
      9500
    );
    rows = recordProgress(
      rows,
      { stage: 'ROUTING', pass: 2, unrouted: 4 },
      11000
    );
    expect(rows).toEqual([
      { pass: 1, startUnrouted: 152, unrouted: 7, startMs: 1000, endMs: 9000 },
      { pass: 2, startUnrouted: 7, unrouted: 4, startMs: 9500, endMs: 11000 },
    ]);
  });

  it('does not change the rows it is given', () => {
    const rows: PassRow[] = [
      { pass: 1, startUnrouted: 10, unrouted: 10, startMs: 0, endMs: 0 },
    ];
    recordProgress(rows, { stage: 'ROUTING', pass: 1, unrouted: 3 }, 100);
    expect(rows[0].unrouted).toBe(10);
  });
});
