// Data crossing the boundary between the page and the Java bridge
// (app.freerouting.demo.BrowserRoutingBridge), parsed and checked here.

/** One router progress event, as passed to the onProgress native method. */
export type Progress = {
  stage: string;
  pass: number;
  unrouted: number;
};

/** Outcome of BrowserRoutingBridge.route. */
export type RouteResult = {
  completed: boolean;
  cancelled: boolean;
  /** Null when the engine failed before it could count connections. */
  unrouted: number | null;
  violations: number;
  elapsedMs: number;
  error: string | null;
  ses: string;
};

/** Progress of one autorouter pass, for the pass table. */
export type PassRow = {
  pass: number;
  startUnrouted: number;
  unrouted: number;
  startMs: number;
  endMs: number;
};

/**
 * Converts the native callback arguments to a progress event. The router reports -1 unrouted
 * connections while a pass starts and the count is not known yet: those events return null.
 */
export function toProgress(
  stage: unknown,
  pass: unknown,
  unrouted: unknown
): Progress | null {
  if (typeof pass !== 'number' || typeof unrouted !== 'number') {
    return null;
  }
  if (!Number.isInteger(pass) || !Number.isInteger(unrouted) || unrouted < 0) {
    return null;
  }
  return { stage: String(stage), pass, unrouted };
}

/** Parses the JSON returned by BrowserRoutingBridge.route, rejecting anything malformed. */
export function parseRouteResult(text: string): RouteResult {
  const value: unknown = JSON.parse(text);
  if (typeof value !== 'object' || value === null) {
    throw new Error('Engine result is not a JSON object');
  }
  const record = value as Record<string, unknown>;
  const field = <T>(name: string, check: (v: unknown) => v is T): T => {
    const v = record[name];
    if (!check(v)) {
      throw new Error(`Engine result has an invalid "${name}"`);
    }
    return v;
  };
  const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';
  const isCount = (v: unknown): v is number =>
    Number.isInteger(v) && (v as number) >= 0;
  const isString = (v: unknown): v is string => typeof v === 'string';
  const isCountOrUnknown = (v: unknown): v is number => v === -1 || isCount(v);
  const isNullableString = (v: unknown): v is string | null =>
    v === null || isString(v);
  return {
    completed: field('completed', isBoolean),
    cancelled: field('cancelled', isBoolean),
    unrouted: unknownAsNull(field('unrouted', isCountOrUnknown)),
    violations: field('violations', isCount),
    elapsedMs: field('elapsedMs', isCount),
    error: field('error', isNullableString),
    ses: field('ses', isString),
  };
}

function unknownAsNull(count: number): number | null {
  return count < 0 ? null : count;
}

/** Builds the CheerpJ class path from public/engine/classpath.json. */
export function toClassPath(manifest: unknown): string {
  const jars = (manifest as { jars?: unknown } | null)?.jars;
  if (!Array.isArray(jars) || jars.length === 0) {
    throw new Error('classpath.json has no "jars" list');
  }
  return jars
    .map((jar) => {
      if (typeof jar !== 'string' || !/^[\w.-]+\.jar$/.test(jar)) {
        throw new Error(
          `classpath.json lists an invalid JAR name: ${String(jar)}`
        );
      }
      return `/app/engine/${jar}`;
    })
    .join(':');
}

/** Folds a progress event into the pass table. */
export function recordProgress(
  rows: PassRow[],
  progress: Progress,
  elapsedMs: number
): PassRow[] {
  const last = rows[rows.length - 1];
  if (last && last.pass === progress.pass) {
    return [
      ...rows.slice(0, -1),
      { ...last, unrouted: progress.unrouted, endMs: elapsedMs },
    ];
  }
  return [
    ...rows,
    {
      pass: progress.pass,
      startUnrouted: progress.unrouted,
      unrouted: progress.unrouted,
      startMs: elapsedMs,
      endMs: elapsedMs,
    },
  ];
}
