import { useMemo } from 'react';
import { useReactFlow, useStoreApi, type FitViewOptions } from '@xyflow/react';

/** Screen pixels on the canvas's left / right edge covered by UI (the tutorial's guide card). */
export interface ReservedSpace {
  reserveLeftPx?: number;
  reserveRightPx?: number;
}

type Padding = NonNullable<FitViewOptions['padding']>;
const paddingFor = ({ reserveLeftPx, reserveRightPx }: ReservedSpace): Padding =>
  reserveLeftPx || reserveRightPx
    ? {
        top: '10%',
        bottom: '10%',
        left: reserveLeftPx ? `${reserveLeftPx}px` : '10%',
        right: reserveRightPx ? `${reserveRightPx}px` : '10%',
      }
    : 0.2;

const FOCUS_MARGIN = 48;
const FOCUS_MS = 450;

/** Moving the canvas's view. The functions never change identity. */
export function useCanvasView() {
  const { fitView, getNode, getNodesBounds, getZoom, setCenter } = useReactFlow();
  const store = useStoreApi();

  return useMemo(() => {
    const view = {
      /** Shows the whole program. */
      fit: (reserved: ReservedSpace = {}, duration = 800) => {
        void fitView({ padding: paddingFor(reserved), duration });
      },

      /** Runs `then` once these nodes have a measured size (or after 3 s regardless). */
      whenMeasured: (ids: string[], then: () => void) => {
        const started = Date.now();
        const check = () => {
          const ready = ids.every(id => getNode(id)?.measured?.width && getNode(id)?.measured?.height);
          if (ready || Date.now() - started > 3000) then();
          else setTimeout(check, 50);
        };
        setTimeout(check, 50);
      },

      /** Smoothly brings these nodes into the part of the canvas that isn't covered. */
      focusNodes: (nodeIds: string[], reserved: ReservedSpace = {}) => {
        const ids = nodeIds.filter(id => getNode(id)?.measured?.width);
        if (!ids.length) return;
        const bounds = getNodesBounds(ids);
        const { width, height } = store.getState();
        const { reserveLeftPx: left = 0, reserveRightPx: right = 0 } = reserved;
        const zoom = getZoom();
        const fits = bounds.width * zoom <= width - left - right - 2 * FOCUS_MARGIN
          && bounds.height * zoom <= height - 2 * FOCUS_MARGIN;
        if (fits) {
          // Just pan, centring them in the free part (the viewport's centre moves away from the card
          // by half its width).
          const shiftPx = (left - right) / 2;
          void setCenter(bounds.x + bounds.width / 2 - shiftPx / zoom, bounds.y + bounds.height / 2, { zoom, duration: FOCUS_MS });
        } else {
          // Too big (zoomed in, or two nodes far apart): zoom out only as far as needed.
          void fitView({ nodes: ids.map(id => ({ id })), padding: paddingFor(reserved), maxZoom: zoom, duration: FOCUS_MS });
        }
      },

      /** Brings a node into view, unless all of it can be seen already. */
      reveal: (id: string) => {
        if (!getNode(id)) return;
        const { x, y, width, height } = getNodesBounds([id]);
        const { width: canvasWidth, height: canvasHeight, transform: [left, top, zoom] } = store.getState();
        const visible = x * zoom + left >= 0 && (x + width) * zoom + left <= canvasWidth
          && y * zoom + top >= 0 && (y + height) * zoom + top <= canvasHeight;
        if (!visible) view.focusNodes([id]);
      },
    };
    return view;
  }, [fitView, getNode, getNodesBounds, getZoom, setCenter, store]);
}
