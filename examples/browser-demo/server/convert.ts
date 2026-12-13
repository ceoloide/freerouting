// KiCad <-> Specctra conversions, run by KiCad 9 in Docker on temporary copies of the board.
// The backend never routes: it only produces the DSN and imports the SES the page routed.
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KICAD_SUFFIXES, kibotDir, pcbsDir, type BoardId } from './boards.ts';

export const DEFAULT_KICAD_DOCKER_IMAGE =
  'ceoloide/ergogen-freerouting:k9_e4.3.0-568d7ae_f2.6.0';

export type Converter = {
  /** Exports the Specctra DSN of a board. */
  exportDsn(id: BoardId): Promise<string>;
  /** Imports a Specctra SES into a copy of a board and returns the routed `.kicad_pcb`. */
  importSes(id: BoardId, ses: string): Promise<string>;
};

/** Runs `docker` with the given arguments. */
export type DockerRunner = (args: string[]) => Promise<void>;

const CONVERSION_TIMEOUT_MS = 5 * 60 * 1000;

const runDocker: DockerRunner = (args) =>
  new Promise((resolve, reject) => {
    execFile(
      'docker',
      args,
      { timeout: CONVERSION_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
      (error, _stdout, stderr) => {
        if (error) {
          reject(
            new Error(
              `KiCad conversion failed: ${stderr.trim() || error.message}`
            )
          );
        } else {
          resolve();
        }
      }
    );
  });

export function dockerConverter(options: {
  corneyIslandDir: string;
  image: string;
  run?: DockerRunner;
}): Converter {
  const { corneyIslandDir, image, run = runDocker } = options;

  /** Copies the board into a fresh directory, runs one kibot script there, and cleans up. */
  async function inWorkDir<T>(
    id: BoardId,
    work: (
      dir: string,
      kibot: (script: string, args: string[]) => Promise<void>
    ) => Promise<T>
  ): Promise<T> {
    const dir = await mkdtemp(
      path.join(os.tmpdir(), 'freerouting-browser-demo-')
    );
    try {
      for (const suffix of KICAD_SUFFIXES) {
        const source = path.join(pcbsDir(corneyIslandDir), id + suffix);
        if (existsSync(source)) {
          await copyFile(source, path.join(dir, id + suffix));
        } else if (suffix === '.kicad_pcb') {
          throw new Error(`Missing board file pcbs/${id}.kicad_pcb`);
        }
      }
      const user =
        process.getuid && process.getgid
          ? ['--user', `${process.getuid()}:${process.getgid()}`]
          : [];
      return await work(dir, (script, args) =>
        run([
          'run',
          '--rm',
          '--network',
          'none',
          ...user,
          '-e',
          'HOME=/tmp',
          '-e',
          'PYTHONDONTWRITEBYTECODE=1',
          '-v',
          `${dir}:/work`,
          '-v',
          `${kibotDir(corneyIslandDir)}:/kibot:ro`,
          '-w',
          '/work',
          image,
          'python3',
          `/kibot/${script}`,
          ...args,
        ])
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  return {
    exportDsn: (id) =>
      inWorkDir(id, async (dir, kibot) => {
        await kibot('export_dsn.py', [
          '-b',
          `${id}.kicad_pcb`,
          '-o',
          `${id}.dsn`,
        ]);
        return readFile(path.join(dir, `${id}.dsn`), 'utf8');
      }),
    importSes: (id, ses) =>
      inWorkDir(id, async (dir, kibot) => {
        await writeFile(path.join(dir, `${id}.ses`), ses, 'utf8');
        const output = `${id}_autorouted.kicad_pcb`;
        await kibot('import_ses.py', [
          '-b',
          `${id}.kicad_pcb`,
          '-s',
          `${id}.ses`,
          '-o',
          output,
        ]);
        return readFile(path.join(dir, output), 'utf8');
      }),
  };
}
