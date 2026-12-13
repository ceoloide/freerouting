// Mounts the demo backend on the Vite server, so the page and the API share one origin.
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { createApi } from './api.ts';
import { DEFAULT_KICAD_DOCKER_IMAGE, dockerConverter } from './convert.ts';

export function demoBackend(): Plugin {
  return {
    name: 'freerouting-browser-demo-backend',
    apply: 'serve',
    configureServer(server) {
      const corneyIslandDir = process.env.CORNEY_ISLAND_DIR;
      if (!corneyIslandDir || !existsSync(path.join(corneyIslandDir, 'pcbs'))) {
        throw new Error(
          'Set CORNEY_ISLAND_DIR to a corney-island checkout (with pcbs/ and kibot/)'
        );
      }
      if (
        !existsSync(
          path.join(server.config.publicDir, 'engine', 'classpath.json')
        )
      ) {
        throw new Error(
          'The engine is not built: run ./gradlew browserDemoEngine first'
        );
      }
      const image =
        process.env.KICAD_DOCKER_IMAGE || DEFAULT_KICAD_DOCKER_IMAGE;
      const converter = dockerConverter({ corneyIslandDir, image });
      server.middlewares.use(createApi({ corneyIslandDir, converter }));
    },
  };
}
