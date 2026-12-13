// Adapted from ergogen-gui (https://github.com/ceoloide/ergogen-gui), MIT License.
// Changes: an onLoad callback for the kicanvas:load event, and basic controls (the full ones rely
// on a web font that this page does not load).
import { useCallback, useRef } from 'react';

/**
 * Props for the PcbPreview component.
 * @property {string} pcb - The KiCad PCB file content as a string.
 * @property {string} previewKey - Changing it re-creates the embed, which is how kicanvas reloads.
 * @property {() => void} [onLoad] - Called when kicanvas has parsed and drawn the board.
 */
type Props = {
  pcb: string;
  previewKey: string;
  onLoad?: () => void;
  'aria-label'?: string;
  'data-testid'?: string;
};

/**
 * Embeds a KiCad PCB preview using the `<kicanvas-embed>` custom element. The source is a child
 * of the embed before it connects, which is when kicanvas reads it.
 */
const PcbPreview = ({
  pcb,
  previewKey,
  onLoad,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
}: Props): JSX.Element => {
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;
  // A ref callback runs during commit, before kicanvas can finish loading and fire the event.
  const listen = useCallback((embed: HTMLElement | null) => {
    embed?.addEventListener('kicanvas:load', () => onLoadRef.current?.(), {
      once: true,
    });
  }, []);

  return (
    <kicanvas-embed
      key={previewKey}
      ref={listen}
      controls="basic"
      controlslist="nodownload nooverlay"
      theme="kicad"
      aria-label={ariaLabel}
      data-testid={dataTestId}
    >
      <kicanvas-source type="board">{pcb}</kicanvas-source>
    </kicanvas-embed>
  );
};

export default PcbPreview;
