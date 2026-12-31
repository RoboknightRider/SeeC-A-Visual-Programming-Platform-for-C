import React from 'react';
import { useTutorial } from './TutorialContext';
import { useGuideCardLayout } from './useGuideCardLayout';

const LevelGuide = React.lazy(() => import('./LevelGuide'));

/** Spotlight + guide card for the active level. Render it inside the canvas area. */
export const TutorialOverlay = React.memo(({ code }: { code: string }) => {
  const { activeLevel, reportGuideCardRect } = useTutorial();
  const card = useGuideCardLayout();

  // Tell the tutorial where the card covers the canvas, so a level's starter nodes are fitted
  // beside it. Moved over the palette or code panel, it covers nothing: the whole canvas is free.
  const { canvas } = card;
  const { x, y, w } = card.layout;
  React.useEffect(() => {
    if (!canvas) return;
    const left = x - canvas.left;
    const right = left + w;
    const overlaps = right > 0 && left < canvas.width && y < canvas.top + canvas.height;
    reportGuideCardRect(overlaps
      ? { left: Math.max(0, left), right: Math.min(canvas.width, right), containerWidth: canvas.width }
      : { left: 0, right: 0, containerWidth: canvas.width });
  }, [canvas, x, y, w, reportGuideCardRect]);

  return (
    <>
      {/* Always there: measures the canvas area even while no level is active. */}
      <div ref={card.probeRef} aria-hidden="true" className="pointer-events-none absolute inset-0" />
      {activeLevel && (
        <React.Suspense fallback={null}>
          <LevelGuide key={activeLevel.id} level={activeLevel} code={code} card={card} />
        </React.Suspense>
      )}
    </>
  );
});
