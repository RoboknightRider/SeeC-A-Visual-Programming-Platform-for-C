import type { ReservedSpace } from '../canvas/useCanvasView';
import type { GuideCardRect } from './types';

/** Before the card reports its position: its default spot, 12px in, 320px wide, plus a 24px gap. */
const DEFAULT_CARD_RESERVE_PX = 356;
const CARD_GAP_PX = 24;

/** Keeps fitted nodes on the side of the card with more free canvas. */
export function reserveForCard(card: GuideCardRect | null): ReservedSpace {
  if (!card) return { reserveLeftPx: DEFAULT_CARD_RESERVE_PX };
  const freeRight = card.containerWidth - card.right;
  return freeRight >= card.left
    ? { reserveLeftPx: card.right + CARD_GAP_PX }
    : { reserveRightPx: card.containerWidth - card.left + CARD_GAP_PX };
}
