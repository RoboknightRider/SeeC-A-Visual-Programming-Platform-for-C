/**
 * Where the ports sit on a node, whatever its size. The layout (flowLayout.ts) lines nodes up by
 * their top left corners, so a wire between two neighbours is one straight line.
 */
export const GRID_SIZE = 5;

/** Ports on the top or bottom edge: distance from the node's left edge. */
export const PORT_X = GRID_SIZE * 4;

/** Ports on the left or right edge: distance from the node's top edge. */
export const PORT_Y = GRID_SIZE * 5;
