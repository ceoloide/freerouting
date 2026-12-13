# Freerouting in the browser

A technical demo: a KiCad board is autorouted **inside the web page**. The unmodified
`freerouting-core` JAR runs on [CheerpJ](https://cheerpj.com/), a Java runtime in WebAssembly, and
[KiCanvas](https://kicanvas.org/) draws the board before and after routing. A small local backend
only converts files (KiCad board to Specctra DSN, routed SES back to a KiCad board); it never
routes.

The demo routes the two [Corney Island](https://github.com/ceoloide/corney-island) boards with the
settings of that project's build: one thread, fanout and optimizer off, at most 25 passes, and its
`freerouting.rules`.

## Run it

You need Java 25 (for Gradle), Node.js 20.19 or later, Docker, and a checkout of corney-island.
The backend converts files with KiCad 9 in the `ceoloide/ergogen-freerouting:k9_e4.3.0-568d7ae_f2.6.0`
image (pull it first, or set `KICAD_DOCKER_IMAGE` to another image with KiCad 9 and Python).

```sh
./gradlew browserDemoEngine            # from the repository root
cd examples/browser-demo
npm ci
CORNEY_ISLAND_DIR=/path/to/corney-island npm start
```

Open <http://127.0.0.1:5173>, wait for "Engine ready", and press **Route**. The first visit
downloads about 17 MB of CheerpJ runtime from its CDN; the browser caches it.

`./gradlew browserDemoEngine` compiles the bridge and copies it, `freerouting-core` and its runtime
JARs, with `classpath.json`, into `public/engine/` (git-ignored). It is not part of `build` or
`check`.

## How it works

```mermaid
flowchart LR
  subgraph Page["Web page (Chrome)"]
    UI["React UI"] -- "route(dsn, rules, name, 25)" --> Bridge["BrowserRoutingBridge"]
    Bridge -- "onProgress(stage, pass, unrouted)" --> UI
    Bridge --> Core["freerouting-core<br/>FreeroutingHeadlessEngine"]
    UI --> KiCanvas["KiCanvas<br/>unrouted and routed views"]
    subgraph CheerpJ["CheerpJ 5 (Java 25)"]
      Bridge
      Core
    end
  end
  subgraph Backend["Vite dev server, 127.0.0.1 (no routing)"]
    API["/api/boards"] -- "export_dsn.py / import_ses.py" --> KiCad["KiCad 9 in Docker"]
  end
  UI -- "GET board: kicad_pcb, DSN, rules" --> API
  UI -- "POST routed SES" --> API
```

1. The page asks the backend for a board: `GET /api/boards/:id` returns the `.kicad_pcb`, the DSN
   that KiCad 9 exports from it, and corney-island's `freerouting.rules` with its
   `(rules PCB corney_island` header renamed to the board.
2. While the board is fetched, the page starts CheerpJ (`cheerpjInit`, once per page) and loads the
   engine JARs from `public/engine/` in library mode.
3. **Route** calls `app.freerouting.demo.BrowserRoutingBridge.route` in the page. The bridge calls
   `FreeroutingHeadlessEngine.route` and returns the outcome and the SES as JSON. Nothing reaches
   the backend until routing has finished.
4. Progress comes back through `onProgress`, a Java `native` method that the page implements in
   JavaScript. CheerpJ rejects a second Java call while `route` is pending, so **Stop** is the
   return value of that callback: the engine then stops at the next item and keeps the best SES.
5. The page posts the SES to `POST /api/boards/:id/routed`; KiCad 9 imports it into a copy of the
   board and the routed `.kicad_pcb` comes back for the Routed view and the download.

The bridge's `main` runs the same routing on a regular JVM and writes the SES, so a browser result
can be compared byte for byte with a native one:

```sh
java -cp "$(node -p "require('./public/engine/classpath.json').jars.map(j => 'public/engine/' + j).join(':')")" \
  app.freerouting.demo.BrowserRoutingBridge board.dsn board.rules corney_island_wireless 25 jvm.ses
```

The backend runs every conversion on a temporary copy of the board's `.kicad_pcb`, `.kicad_pro`,
`.kicad_dru` and `.kicad_prl`, in a container without network, with corney-island's `kibot/`
mounted read-only. It serves only the two allowlisted board ids, accepts SES files up to 8 MiB,
and listens on 127.0.0.1 only.

## Measurements

Same DSN and rules, one thread, fanout and optimizer off, 4 passes to 0 unrouted connections and
0 clearance violations, on a 4-core Linux machine with Google Chrome and without the test's video
recording:

| Board | Connections | JVM (bridge `main`) | Browser (CheerpJ) | SES |
| --- | --- | --- | --- | --- |
| `corney_island_wireless` | 152 | 12.6 s | 124.5 s (136 s from the Route click) | identical |

Times are the engine's own, from `FreeroutingHeadlessEngine`; the end-to-end test records them in
`timings.json`. An earlier measurement of the wired board (333 connections) took 59 s on the JVM and
about 12 minutes in the browser.

## Tests

```sh
npm test            # unit tests: backend boundary, engine protocol
npm run typecheck
npm run format:check
npm run test:e2e    # Playwright in Google Chrome, about 7 minutes
```

The end-to-end test needs the same `CORNEY_ISLAND_DIR` and starts `npm start` unless the demo is
already running. It routes the wireless board in the page and checks that routing reaches 0
unrouted connections and 0 clearance violations, that no request reaches the backend between the
Route click and the end of routing, that the page contacts no third-party origin except the
CheerpJ CDN, that both KiCanvas views load, and that the browser SES is byte-identical to the one
the bridge writes on a JVM (it runs `java`, or `$JAVA_HOME/bin/java`). A second test stops a route
and checks that the partial result is kept.

Screenshots, the downloaded SES and board, `timings.json`, a video and a Playwright trace land in
`test-results/`, or in `DEMO_EVIDENCE_DIR` when set. `DEMO_RECORD=off` turns the video and trace
off, which makes routing faster.

## Privacy and third parties

No analytics or telemetry. Board data stays on this machine: the backend binds to 127.0.0.1 and
the conversion containers have no network. The page's only third-party origin is the CheerpJ CDN
(`cjrtnc.leaningtech.com`), from which it loads the Java runtime. A Content-Security-Policy blocks
the Google Fonts stylesheet that KiCanvas would add, so the label of KiCanvas's "flip" button shows
as text.

| Component | Use | Licence |
| --- | --- | --- |
| [CheerpJ 5](https://cheerpj.com/) | Java runtime, loaded from its CDN | Proprietary. Free for personal and educational use, technical evaluation, individuals and non-commercial open-source projects, with a "Built with CheerpJ" credit (shown in the page footer). Business use and self-hosting need a [paid licence](https://cheerpj.com/licensing/). |
| [KiCanvas](https://github.com/theacodes/kicanvas) | Board views, vendored in `public/vendor/kicanvas/` (built from [ceoloide/kicanvas](https://github.com/ceoloide/kicanvas) at `b031159`) | MIT, see `public/vendor/kicanvas/LICENSE.md` |
| [ergogen-gui](https://github.com/ceoloide/ergogen-gui) | Theme, `Button`, `LoadingBar` and `PcbPreview` in `src/` | MIT |
| React, styled-components, Vite | Page and dev server | MIT |

Freerouting and this demo are GPLv3.

## Limits

- A demo, not a deployment: the backend is the Vite dev server and expects a corney-island checkout
  and Docker on the same machine.
- Tested in Google Chrome only. Routing runs on the page's main thread (no Web Worker); CheerpJ
  yields between steps, so the page stays responsive.
- About ten times slower than a JVM, and one route at a time.
- Fanout and the optimizer are off.
