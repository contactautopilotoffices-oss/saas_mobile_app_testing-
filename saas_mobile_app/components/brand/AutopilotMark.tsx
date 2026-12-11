/**
 * The Autopilot "A" built from three triangles (splash concept 2 "Ink", 2026-11-22). Shared by the animated
 * splash and the sign-in screen so the brand mark is drawn the same way everywhere.
 */
import React from 'react';
import Svg, { Polygon } from 'react-native-svg';

// Mark geometry (assets/images/autopilot-icon-*.png, 1024 box): blade, top triangle, base trapezoid.
export const MARK_PIECES = [
  { points: '278,228 473,228 278,688', len: 1155 },
  { points: '519,262 640,545 404,545', len: 850 },
  { points: '375,611 668,611 745,795 300,795', len: 1137 },
];
export const MARK_VIEWBOX = '270 220 490 590';
export const MARK_INK = '#0B0B0B';

/** Solid mark. `size` is the height; the width follows the mark's proportions. */
export function AutopilotMark({ size, color = MARK_INK }: { size: number; color?: string }) {
  return (
    <Svg width={size * 0.83} height={size} viewBox={MARK_VIEWBOX} accessibilityLabel="Autopilot">
      {MARK_PIECES.map((p, i) => (
        <Polygon key={i} points={p.points} fill={color} />
      ))}
    </Svg>
  );
}
