// Client of the demo backend (server/api.ts). It only supplies and converts files; it never routes.

export type BoardSummary = { id: string; title: string };
export type BoardFiles = { kicadPcb: string; dsn: string; rules: string };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      body?.error ??
        `${init?.method ?? 'GET'} ${url} failed with ${response.status}`
    );
  }
  return body as T;
}

export function fetchBoards(): Promise<BoardSummary[]> {
  return request('/api/boards');
}

export function fetchBoard(id: string): Promise<BoardFiles> {
  return request(`/api/boards/${encodeURIComponent(id)}`);
}

/** Imports the routed SES into the KiCad board and returns the routed `.kicad_pcb`. */
export async function convertRouted(id: string, ses: string): Promise<string> {
  const { kicadPcb } = await request<{ kicadPcb: string }>(
    `/api/boards/${encodeURIComponent(id)}/routed`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      body: ses,
    }
  );
  return kicadPcb;
}
