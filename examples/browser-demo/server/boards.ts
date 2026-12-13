// The boards the demo backend may serve, and where their files live in a corney-island checkout.
import path from 'node:path';

export const BOARDS = [
  { id: 'corney_island_wireless', title: 'Corney Island (wireless)' },
  { id: 'corney_island', title: 'Corney Island (wired)' },
] as const;

export type BoardId = (typeof BOARDS)[number]['id'];

/** KiCad files a conversion needs next to the board, as `<id><suffix>` in `pcbs/`. */
export const KICAD_SUFFIXES = [
  '.kicad_pcb',
  '.kicad_pro',
  '.kicad_dru',
  '.kicad_prl',
] as const;

/** Returns the board id when the value is on the allowlist, so it is safe in a file name. */
export function parseBoardId(value: string): BoardId | undefined {
  return BOARDS.find((board) => board.id === value)?.id;
}

export function pcbsDir(corneyIslandDir: string): string {
  return path.join(corneyIslandDir, 'pcbs');
}

export function kibotDir(corneyIslandDir: string): string {
  return path.join(corneyIslandDir, 'kibot');
}

export function rulesFile(corneyIslandDir: string): string {
  return path.join(corneyIslandDir, 'freerouting', 'freerouting.rules');
}

const RULES_HEADER = /^(\s*)\(rules PCB [^\s()]+/;

/**
 * Names the board in a Freerouting rules file. corney-island keeps one rules file for both boards
 * (`(rules PCB corney_island`); its build renames the design before routing, and so does the demo.
 */
export function rulesForBoard(rules: string, id: BoardId): string {
  if (!RULES_HEADER.test(rules)) {
    throw new Error(
      'The rules file does not start with (rules PCB <design name>'
    );
  }
  return rules.replace(RULES_HEADER, `$1(rules PCB ${id}`);
}
