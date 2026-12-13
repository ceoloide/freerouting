import { useCallback, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import Button from './atoms/Button';
import LoadingBar from './atoms/LoadingBar';
import PcbPreview from './atoms/PcbPreview';
import {
  convertRouted,
  fetchBoard,
  fetchBoards,
  type BoardFiles,
  type BoardSummary,
} from './api';
import { loadEngine, routeBoard } from './engine/engine';
import {
  recordProgress,
  type PassRow,
  type Progress,
  type RouteResult,
} from './engine/protocol';
import { theme } from './theme/theme';

/** The settings the demo is measured with: one thread, no fanout, no optimizer. */
const MAX_PASSES = 25;

type Load<T> =
  | { kind: 'loading' }
  | { kind: 'ready'; value: T }
  | { kind: 'failed'; message: string };

type Board = { id: string; files: Load<BoardFiles> };

type RoutedBoard = Load<string> | { kind: 'none' };

type Run =
  | { kind: 'idle' }
  | {
      kind: 'routing';
      startedAt: number;
      current: Progress | null;
      passes: PassRow[];
    }
  | {
      kind: 'routed';
      wallMs: number;
      passes: PassRow[];
      result: RouteResult;
      board: RoutedBoard;
    }
  | { kind: 'failed'; passes: PassRow[]; message: string };

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

function download(filename: string, text: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: 'application/octet-stream' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Shows the time since `since`, updating on its own so progress events need not re-render it. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, []);
  return <>{formatDuration(now - since)}</>;
}

export default function App() {
  const [boards, setBoards] = useState<Load<BoardSummary[]>>({
    kind: 'loading',
  });
  const [board, setBoard] = useState<Board | null>(null);
  const [engine, setEngine] = useState<Load<true>>({ kind: 'loading' });
  const [run, setRun] = useState<Run>({ kind: 'idle' });
  const [loadedViews, setLoadedViews] = useState({
    unrouted: false,
    routed: false,
  });
  const stopRequested = useRef(false);
  const [stopping, setStopping] = useState(false);

  const selectBoard = useCallback((id: string) => {
    setBoard({ id, files: { kind: 'loading' } });
    setRun({ kind: 'idle' });
    setLoadedViews({ unrouted: false, routed: false });
    fetchBoard(id).then(
      (files) =>
        setBoard((current) =>
          current?.id === id
            ? { id, files: { kind: 'ready', value: files } }
            : current
        ),
      (error) =>
        setBoard((current) =>
          current?.id === id
            ? { id, files: { kind: 'failed', message: message(error) } }
            : current
        )
    );
  }, []);

  useEffect(() => {
    // StrictMode mounts twice in development: only the last mount may act on the answers.
    let active = true;
    // The Java runtime takes a while to start: load it while the board is fetched.
    loadEngine().then(
      () => active && setEngine({ kind: 'ready', value: true }),
      (error) =>
        active && setEngine({ kind: 'failed', message: message(error) })
    );
    fetchBoards().then(
      (list) => {
        if (!active) {
          return;
        }
        setBoards({ kind: 'ready', value: list });
        if (list.length > 0) {
          selectBoard(list[0].id);
        }
      },
      (error) =>
        active && setBoards({ kind: 'failed', message: message(error) })
    );
    return () => {
      active = false;
    };
  }, [selectBoard]);

  const route = async () => {
    if (board?.files.kind !== 'ready') {
      return;
    }
    const { id } = board;
    const files = board.files.value;
    stopRequested.current = false;
    setStopping(false);
    setLoadedViews((views) => ({ ...views, routed: false }));
    performance.clearMarks('route:start');
    performance.clearMarks('route:end');
    performance.mark('route:start');
    const startedAt = performance.now();
    setRun({ kind: 'routing', startedAt, current: null, passes: [] });
    let passes: PassRow[] = [];
    try {
      const result = await routeBoard(
        {
          designName: id,
          dsn: files.dsn,
          rules: files.rules,
          maxPasses: MAX_PASSES,
        },
        {
          onProgress: (progress) => {
            passes = recordProgress(
              passes,
              progress,
              performance.now() - startedAt
            );
            setRun({ kind: 'routing', startedAt, current: progress, passes });
          },
          shouldStop: () => stopRequested.current,
        }
      );
      performance.mark('route:end');
      const wallMs = performance.now() - startedAt;
      // A stopped route reports "Routing was cancelled" but still carries the best SES so far.
      if (result.error && !result.cancelled) {
        setRun({ kind: 'failed', passes, message: result.error });
        return;
      }
      const withBoard = (routedBoard: RoutedBoard): Run => ({
        kind: 'routed',
        wallMs,
        passes,
        result,
        board: routedBoard,
      });
      if (!result.ses) {
        setRun(withBoard({ kind: 'none' }));
        return;
      }
      setRun(withBoard({ kind: 'loading' }));
      // Only now does anything go to the backend: the routed SES, to import it into the board.
      convertRouted(id, result.ses).then(
        (pcb) => setRun(withBoard({ kind: 'ready', value: pcb })),
        (error) =>
          setRun(withBoard({ kind: 'failed', message: message(error) }))
      );
    } catch (error) {
      setRun({ kind: 'failed', passes, message: message(error) });
    }
  };

  const stop = () => {
    stopRequested.current = true;
    setStopping(true);
  };

  const routing = run.kind === 'routing';
  const converting = run.kind === 'routed' && run.board.kind === 'loading';
  const boardReady = board?.files.kind === 'ready';
  const busy =
    engine.kind === 'loading' ||
    board?.files.kind === 'loading' ||
    routing ||
    converting;
  const passes = run.kind === 'idle' ? [] : run.passes;
  const lastPass = passes[passes.length - 1];

  return (
    <Page>
      <Header>
        <Title>Freerouting</Title>
        <Subtitle>autorouting in your browser</Subtitle>
        <Spacer />
        <EngineStatus data-testid="engine-status" data-state={engine.kind}>
          {engine.kind === 'loading' && 'Starting the Java runtime…'}
          {engine.kind === 'ready' && 'Engine ready'}
          {engine.kind === 'failed' && `Engine failed: ${engine.message}`}
        </EngineStatus>
      </Header>
      <LoadingBar visible={busy} data-testid="loading-bar" />
      <Main>
        <Intro>
          The autorouter runs in this page: the unmodified freerouting-core JAR
          on CheerpJ, a Java runtime in WebAssembly. The local backend only
          exports the DSN of the KiCad board and imports the routed SES back
          into it.
        </Intro>
        <Toolbar>
          <label>
            Board{' '}
            <Select
              data-testid="board-select"
              value={board?.id ?? ''}
              disabled={routing || converting || boards.kind !== 'ready'}
              onChange={(event) => selectBoard(event.target.value)}
            >
              {boards.kind === 'ready' &&
                boards.value.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
            </Select>
          </label>
          <Button
            size="md"
            data-testid="route-button"
            disabled={
              !boardReady || engine.kind !== 'ready' || routing || converting
            }
            onClick={route}
          >
            Route
          </Button>
          {routing && (
            <Button
              size="md"
              data-testid="stop-button"
              disabled={stopping}
              onClick={stop}
            >
              {stopping ? 'Stopping…' : 'Stop'}
            </Button>
          )}
          <Spacer />
          {run.kind === 'routed' && run.result.ses && (
            <Button
              size="sm"
              data-testid="download-ses"
              onClick={() =>
                board && download(`${board.id}.ses`, run.result.ses)
              }
            >
              Download SES
            </Button>
          )}
          {run.kind === 'routed' && run.board.kind === 'ready' && (
            <Button
              size="sm"
              data-testid="download-routed"
              onClick={() =>
                board &&
                run.board.kind === 'ready' &&
                download(`${board.id}_autorouted.kicad_pcb`, run.board.value)
              }
            >
              Download routed board
            </Button>
          )}
        </Toolbar>

        {boards.kind === 'failed' && (
          <ErrorText>Could not list boards: {boards.message}</ErrorText>
        )}
        {board?.files.kind === 'failed' && (
          <ErrorText>Could not load the board: {board.files.message}</ErrorText>
        )}

        <Stats>
          <Stat>
            <StatLabel>Pass</StatLabel>
            <StatValue data-testid="progress-pass">
              {lastPass?.pass ?? '–'}
            </StatValue>
          </Stat>
          <Stat>
            <StatLabel>Unrouted</StatLabel>
            <StatValue data-testid="progress-unrouted">
              {run.kind === 'routed'
                ? (run.result.unrouted ?? '–')
                : (lastPass?.unrouted ?? '–')}
            </StatValue>
          </Stat>
          <Stat>
            <StatLabel>Elapsed</StatLabel>
            <StatValue data-testid="elapsed">
              {run.kind === 'routing' && <Elapsed since={run.startedAt} />}
              {run.kind === 'routed' && formatDuration(run.wallMs)}
              {(run.kind === 'idle' || run.kind === 'failed') && '–'}
            </StatValue>
          </Stat>
          <Outcome>
            {run.kind === 'routing' &&
              (run.current
                ? 'Routing in this page…'
                : 'Reading the board into the router…')}
            {run.kind === 'routed' && (
              <span
                data-testid="summary"
                data-completed={run.result.completed}
                data-cancelled={run.result.cancelled}
                data-unrouted={run.result.unrouted ?? ''}
                data-violations={run.result.violations}
                data-engine-ms={run.result.elapsedMs}
                data-wall-ms={Math.round(run.wallMs)}
              >
                {run.result.cancelled ? 'Stopped' : 'Routed'} in the browser in{' '}
                {formatDuration(run.wallMs)} (engine{' '}
                {formatDuration(run.result.elapsedMs)}):{' '}
                {run.result.unrouted ?? 'unknown'} unrouted,{' '}
                {run.result.violations} clearance violations.
                {run.board.kind === 'loading' &&
                  ' Importing the SES into the KiCad board…'}
                {run.board.kind === 'failed' && (
                  <ErrorText as="span">
                    {' '}
                    Import failed: {run.board.message}
                  </ErrorText>
                )}
              </span>
            )}
            {run.kind === 'failed' && (
              <ErrorText as="span">Routing failed: {run.message}</ErrorText>
            )}
          </Outcome>
        </Stats>

        <Views>
          <View data-testid="view-unrouted" data-loaded={loadedViews.unrouted}>
            <ViewTitle>Unrouted</ViewTitle>
            {board?.files.kind === 'ready' ? (
              <PcbPreview
                pcb={board.files.value.kicadPcb}
                previewKey={`unrouted-${board.id}`}
                aria-label="Unrouted board"
                onLoad={() =>
                  setLoadedViews((views) => ({ ...views, unrouted: true }))
                }
              />
            ) : (
              <Placeholder>
                {board?.files.kind === 'loading' ? 'Exporting the board…' : ''}
              </Placeholder>
            )}
          </View>
          <View data-testid="view-routed" data-loaded={loadedViews.routed}>
            <ViewTitle>Routed</ViewTitle>
            {run.kind === 'routed' && run.board.kind === 'ready' ? (
              <PcbPreview
                pcb={run.board.value}
                previewKey={`routed-${board?.id}-${run.result.elapsedMs}`}
                aria-label="Routed board"
                onLoad={() =>
                  setLoadedViews((views) => ({ ...views, routed: true }))
                }
              />
            ) : (
              <Placeholder>
                {routing
                  ? 'Routing in this page…'
                  : 'Route the board to see the result.'}
              </Placeholder>
            )}
          </View>
        </Views>

        {passes.length > 0 && (
          <PassTable data-testid="pass-table">
            <thead>
              <tr>
                <th>Pass</th>
                <th>Unrouted at start</th>
                <th>Unrouted</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {passes.map((row) => (
                <tr
                  key={row.pass}
                  data-testid="pass-row"
                  data-start-unrouted={row.startUnrouted}
                  data-unrouted={row.unrouted}
                >
                  <td>{row.pass}</td>
                  <td>{row.startUnrouted}</td>
                  <td>{row.unrouted}</td>
                  <td>{formatDuration(row.endMs)}</td>
                </tr>
              ))}
            </tbody>
          </PassTable>
        )}
      </Main>
      <Footer>
        Routing by Freerouting (GPLv3).{' '}
        <a href="https://cheerpj.com/" target="_blank" rel="noreferrer">
          Built with CheerpJ
        </a>
        . Boards drawn by{' '}
        <a href="https://kicanvas.org/" target="_blank" rel="noreferrer">
          KiCanvas
        </a>{' '}
        (MIT); interface elements from{' '}
        <a
          href="https://github.com/ceoloide/ergogen-gui"
          target="_blank"
          rel="noreferrer"
        >
          ergogen-gui
        </a>{' '}
        (MIT).
      </Footer>
    </Page>
  );
}

const Page = styled.div`
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: ${theme.colors.background};
  color: ${theme.colors.text};
  font-family: ${theme.fonts.body};
`;

const Header = styled.header`
  height: 45px;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0 1rem;
  border-bottom: 1px solid ${theme.colors.border};
  background: ${theme.colors.backgroundLight};
`;

const Title = styled.h1`
  margin: 0;
  font-size: ${theme.fontSizes.lg};
`;

const Subtitle = styled.span`
  color: ${theme.colors.textDarker};
  font-size: ${theme.fontSizes.bodySmall};
`;

const Spacer = styled.div`
  flex: 1;
`;

const EngineStatus = styled.span`
  font-size: ${theme.fontSizes.bodySmall};
  color: ${theme.colors.textDark};
  &[data-state='ready'] {
    color: ${theme.colors.accent};
  }
  &[data-state='failed'] {
    color: ${theme.colors.error};
  }
`;

const Main = styled.main`
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem;
`;

const Intro = styled.p`
  margin: 0;
  max-width: 60rem;
  color: ${theme.colors.textDark};
  font-size: ${theme.fontSizes.bodySmall};
  line-height: 1.5;
`;

const Toolbar = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
`;

const Select = styled.select`
  margin-left: 0.25rem;
  padding: 0.5rem;
  border: 1px solid ${theme.colors.border};
  border-radius: 0.25rem;
  background: ${theme.colors.backgroundLighter};
  color: ${theme.colors.text};
  font-size: ${theme.fontSizes.base};
`;

const Stats = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 1.5rem;
  padding: 0.75rem 1rem;
  border: 1px solid ${theme.colors.border};
  border-radius: 0.25rem;
  background: ${theme.colors.backgroundLight};
`;

const Stat = styled.div`
  display: flex;
  flex-direction: column;
  min-width: 5rem;
`;

const StatLabel = styled.span`
  color: ${theme.colors.textDarker};
  font-size: ${theme.fontSizes.bodySmall};
`;

const StatValue = styled.span`
  font-family: ${theme.fonts.code};
  font-size: ${theme.fontSizes.h3};
`;

const Outcome = styled.div`
  flex: 1;
  min-width: 16rem;
  color: ${theme.colors.textDark};
`;

const ErrorText = styled.p`
  margin: 0;
  color: ${theme.colors.error};
`;

const Views = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr));
  gap: 0.75rem;
`;

const View = styled.section`
  display: flex;
  flex-direction: column;
  height: 60vh;
  min-height: 20rem;
  border: 1px solid ${theme.colors.border};
  border-radius: 0.25rem;
  overflow: hidden;

  kicanvas-embed {
    display: block;
    flex: 1;
    min-height: 0;
  }
`;

const ViewTitle = styled.h2`
  margin: 0;
  padding: 0.4rem 0.75rem;
  font-size: ${theme.fontSizes.bodyMedium};
  background: ${theme.colors.backgroundLighter};
`;

const Placeholder = styled.div`
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: ${theme.colors.textDarker};
`;

const PassTable = styled.table`
  border-collapse: collapse;
  max-width: 32rem;
  font-size: ${theme.fontSizes.bodySmall};

  th,
  td {
    padding: 0.3rem 0.75rem;
    border-bottom: 1px solid ${theme.colors.border};
    text-align: right;
  }
  th {
    color: ${theme.colors.textDarker};
    font-weight: ${theme.fontWeights.regular};
  }
`;

const Footer = styled.footer`
  padding: 0.75rem 1rem;
  border-top: 1px solid ${theme.colors.border};
  color: ${theme.colors.textDarker};
  font-size: ${theme.fontSizes.bodySmall};

  a {
    color: ${theme.colors.textDark};
  }
`;
