// HTTP API of the demo backend. It supplies the board files and converts the routed SES back to a
// KiCad board; the routing itself happens in the page.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import {
  BOARDS,
  parseBoardId,
  pcbsDir,
  rulesFile,
  rulesForBoard,
  type BoardId,
} from './boards.ts';
import type { Converter } from './convert.ts';

/** The largest SES the backend accepts; the wired board's is about 200 KB. */
export const MAX_SES_BYTES = 8 * 1024 * 1024;

export type BoardFiles = { kicadPcb: string; dsn: string; rules: string };

type Middleware = (
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void
) => void;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export function createApi(options: {
  corneyIslandDir: string;
  converter: Converter;
  maxSesBytes?: number;
}): Middleware {
  const { corneyIslandDir, converter, maxSesBytes = MAX_SES_BYTES } = options;
  // A DSN export starts KiCad in a container, so each board is exported once per server.
  const dsnCache = new Map<BoardId, Promise<string>>();

  function boardPcb(id: BoardId): string {
    return path.join(pcbsDir(corneyIslandDir), `${id}.kicad_pcb`);
  }

  function exportDsn(id: BoardId): Promise<string> {
    let dsn = dsnCache.get(id);
    if (!dsn) {
      dsn = converter.exportDsn(id);
      dsnCache.set(id, dsn);
      dsn.catch(() => dsnCache.delete(id));
    }
    return dsn;
  }

  async function boardFiles(id: BoardId): Promise<BoardFiles> {
    const [kicadPcb, rules, dsn] = await Promise.all([
      readFile(boardPcb(id), 'utf8'),
      readFile(rulesFile(corneyIslandDir), 'utf8'),
      exportDsn(id),
    ]);
    return { kicadPcb, dsn, rules: rulesForBoard(rules, id) };
  }

  async function handle(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    const segments = new URL(req.url ?? '/', 'http://localhost').pathname
      .split('/')
      .slice(2);
    const [collection, rawId, action] = segments;
    if (collection !== 'boards' || segments.length > 3) {
      throw new HttpError(404, 'Not found');
    }
    if (rawId === undefined || rawId === '') {
      allow(req, 'GET');
      const boards = BOARDS.filter((board) => existsSync(boardPcb(board.id)));
      return sendJson(res, 200, boards);
    }
    const id = parseBoardId(rawId);
    if (!id || !existsSync(boardPcb(id))) {
      throw new HttpError(404, 'Unknown board');
    }
    if (action === undefined) {
      allow(req, 'GET');
      return sendJson(res, 200, await boardFiles(id));
    }
    if (action === 'routed') {
      allow(req, 'POST');
      const ses = await readBody(req, maxSesBytes);
      if (!/^\s*\(session\s/.test(ses)) {
        throw new HttpError(
          400,
          'The body is not a Specctra session (SES) file'
        );
      }
      return sendJson(res, 200, {
        kicadPcb: await converter.importSes(id, ses),
      });
    }
    throw new HttpError(404, 'Not found');
  }

  return (req, res, next) => {
    if (!req.url?.startsWith('/api/')) {
      next();
      return;
    }
    handle(req, res).catch((error: unknown) => {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) {
        console.error('[browser-demo api]', error);
      }
      if (status === 413) {
        res.setHeader('Connection', 'close');
      }
      sendJson(res, status, {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  };
}

function allow(req: IncomingMessage, method: string): void {
  if (req.method !== method) {
    throw new HttpError(405, `Use ${method}`);
  }
}

/** Reads a UTF-8 request body, refusing it as soon as it exceeds the limit. */
export async function readBody(
  req: IncomingMessage,
  limit: number
): Promise<string> {
  const declared = Number(req.headers['content-length']);
  if (declared > limit) {
    throw new HttpError(413, `The body exceeds ${limit} bytes`);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > limit) {
      throw new HttpError(413, `The body exceeds ${limit} bytes`);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}
