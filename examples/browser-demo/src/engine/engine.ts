// Runs app.freerouting.demo.BrowserRoutingBridge in this page on CheerpJ (library mode).
import {
  parseRouteResult,
  toClassPath,
  toProgress,
  type Progress,
  type RouteResult,
} from './protocol';

export type RouteInput = {
  designName: string;
  dsn: string;
  rules: string;
  maxPasses: number;
};

export type RouteCallbacks = {
  onProgress: (progress: Progress) => void;
  /** Polled on every progress event; true stops routing and keeps the best result so far. */
  shouldStop: () => boolean;
};

type Bridge = {
  route: (
    dsn: string,
    rules: string,
    designName: string,
    maxPasses: number
  ) => Promise<string>;
};

// The native method is bound once, in cheerpjInit, so it forwards to the route in flight.
let activeRoute: RouteCallbacks | null = null;
let bridge: Promise<Bridge> | null = null;

async function onProgress(
  _lib: unknown,
  stage: unknown,
  pass: unknown,
  unrouted: unknown
) {
  const route = activeRoute;
  if (!route) {
    return false;
  }
  const progress = toProgress(stage, pass, unrouted);
  if (progress) {
    route.onProgress(progress);
  }
  return route.shouldStop();
}

async function startEngine(): Promise<Bridge> {
  const response = await fetch('/engine/classpath.json');
  if (!response.ok) {
    throw new Error('The engine is not built: run ./gradlew browserDemoEngine');
  }
  const classPath = toClassPath(await response.json());
  await cheerpjInit({
    version: 25,
    status: 'none',
    natives: {
      Java_app_freerouting_demo_BrowserRoutingBridge_onProgress: onProgress,
    },
  });
  const library = await cheerpjRunLibrary(classPath);
  return library.app.freerouting.demo.BrowserRoutingBridge;
}

/**
 * Starts the Java runtime and loads the engine. CheerpJ may be initialised only once per page, so
 * every caller shares one promise (React StrictMode runs effects twice in development).
 */
export function loadEngine(): Promise<Bridge> {
  bridge ??= startEngine();
  return bridge;
}

/**
 * Routes a board in this page. CheerpJ rejects a second Java call while this one is pending, so
 * only one route may run at a time and stopping goes through the progress callback.
 */
export async function routeBoard(
  input: RouteInput,
  callbacks: RouteCallbacks
): Promise<RouteResult> {
  if (activeRoute) {
    throw new Error('A route is already running');
  }
  activeRoute = callbacks;
  try {
    const engine = await loadEngine();
    const json = await engine.route(
      input.dsn,
      input.rules,
      input.designName,
      input.maxPasses
    );
    return parseRouteResult(String(json));
  } finally {
    activeRoute = null;
  }
}
