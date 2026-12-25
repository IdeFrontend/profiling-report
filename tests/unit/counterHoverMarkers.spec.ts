import { describe, expect, it, vi } from 'vitest';
import {
  COUNTER_MARKER_ACTIVE_PX,
  COUNTER_MARKER_HOLD_PX,
  COUNTER_MARKER_LINK_GAP_PX,
  COUNTER_MARKER_PX,
  COUNTER_MARKER_RING_ACTIVE_PX,
  COUNTER_MARKER_RING_PX,
  COUNTER_MARKER_SAMPLE_PX,
  COUNTER_MARKER_CHROME,
  counterHoldLinkSegment,
  counterMarkerClipBoxStyle,
  counterMarkerHoldPx,
  counterMarkerHoldRadiusPx,
  counterMarkerLocalGeometry,
  counterMarkerRingPx,
  counterMarkerSampleOuterRadiusPx,
  counterMarkerSizePx,
  counterSampleIntersectsTrack,
} from '../../src/ui/counterHoverMarkers';

const points = [
  { t: 0, v: 10 },
  { t: 100, v: 20 },
  { t: 200, v: 30 },
];

describe('counter marker constants', () => {
  it('exposes active and inactive chrome sizes', () => {
    expect(COUNTER_MARKER_PX).toBe(8);
    expect(COUNTER_MARKER_ACTIVE_PX).toBe(10);
    expect(COUNTER_MARKER_RING_PX).toBe(1.5);
    expect(COUNTER_MARKER_RING_ACTIVE_PX).toBe(2);
    expect(COUNTER_MARKER_LINK_GAP_PX).toBe(2);
    expect(COUNTER_MARKER_CHROME).toBe('var(--pr-counter-marker, #fff)');
  });

  it('keeps deprecated constants aligned with current values', () => {
    expect(COUNTER_MARKER_SAMPLE_PX).toBe(COUNTER_MARKER_PX);
    expect(COUNTER_MARKER_HOLD_PX).toBe(5);
  });
});

describe('counter marker size helpers', () => {
  it('returns active and inactive marker sizes', () => {
    expect(counterMarkerSizePx(true)).toBe(10);
    expect(counterMarkerSizePx(false)).toBe(8);
  });

  it('returns active and inactive ring thickness', () => {
    expect(counterMarkerRingPx(true)).toBe(2);
    expect(counterMarkerRingPx(false)).toBe(1.5);
  });

  it('returns hold diameters that fit the inner hole', () => {
    expect(counterMarkerHoldPx(true)).toBe(6);
    expect(counterMarkerHoldPx(false)).toBe(5);
  });

  it('returns sample outer and hold radii', () => {
    expect(counterMarkerSampleOuterRadiusPx(true)).toBe(5);
    expect(counterMarkerSampleOuterRadiusPx(false)).toBe(4);
    expect(counterMarkerHoldRadiusPx(true)).toBe(3);
    expect(counterMarkerHoldRadiusPx(false)).toBe(2.5);
  });
});

describe('counterHoldLinkSegment', () => {
  it('returns null when markers are nested or gap is below 2px', () => {
    expect(counterHoldLinkSegment(0, 0, false)).toBeNull();
    expect(counterHoldLinkSegment(0, 8.4, false)).toBeNull();
    expect(counterHoldLinkSegment(8.4, 0, false)).toBeNull();
  });

  it('includes a link whose width is exactly 2px in both directions', () => {
    expect(counterHoldLinkSegment(0, 8.5, false)).toEqual({ left: 4, width: 2 });
    expect(counterHoldLinkSegment(8.5, 0, false)).toEqual({ left: 2.5, width: 2 });
    expect(counterHoldLinkSegment(10, 20, true)).toEqual({ left: 15, width: 2 });
    expect(counterHoldLinkSegment(20, 10, true)).toEqual({ left: 13, width: 2 });
  });

  it('extends left/right radii in the correct direction for wider gaps', () => {
    expect(counterHoldLinkSegment(0, 20, false)).toEqual({ left: 4, width: 13.5 });
    expect(counterHoldLinkSegment(20, 0, false)).toEqual({ left: 2.5, width: 13.5 });
    expect(counterHoldLinkSegment(10, 30, true)).toEqual({ left: 15, width: 12 });
    expect(counterHoldLinkSegment(30, 10, true)).toEqual({ left: 13, width: 12 });
  });
});

describe('counterSampleIntersectsTrack', () => {
  it('includes outline touching either edge inclusively', () => {
    expect(counterSampleIntersectsTrack(-5, 100, true)).toBe(true);
    expect(counterSampleIntersectsTrack(105, 100, true)).toBe(true);
    expect(counterSampleIntersectsTrack(-4, 100, false)).toBe(true);
    expect(counterSampleIntersectsTrack(104, 100, false)).toBe(true);
  });

  it('excludes outline fully outside either edge', () => {
    expect(counterSampleIntersectsTrack(-5.1, 100, true)).toBe(false);
    expect(counterSampleIntersectsTrack(105.1, 100, true)).toBe(false);
    expect(counterSampleIntersectsTrack(-4.1, 100, false)).toBe(false);
    expect(counterSampleIntersectsTrack(104.1, 100, false)).toBe(false);
  });
});

describe('counterMarkerClipBoxStyle', () => {
  it('returns fixed clipping overlay styles', () => {
    expect(counterMarkerClipBoxStyle({ left: 12, top: 34, width: 560, height: 78 })).toEqual({
      position: 'fixed',
      left: '12px',
      top: '34px',
      width: '560px',
      height: '78px',
      overflow: 'hidden',
      pointerEvents: 'none',
      zIndex: '998',
    });
  });
});

describe('counterMarkerLocalGeometry', () => {
  const xAtTime = (t: number) => t;
  const yAtValue = (v: number) => 100 - v;

  it('returns null when nothing holds at cursor time', () => {
    expect(
      counterMarkerLocalGeometry({
        points: [],
        cursorTime: 10,
        cursorLocalX: 10,
        xAtTime,
        yAtValue,
      }),
    ).toBeNull();
    expect(
      counterMarkerLocalGeometry({
        points,
        cursorTime: -1,
        cursorLocalX: 10,
        xAtTime,
        yAtValue,
      }),
    ).toBeNull();
  });

  it('uses track clipping and exposes sampleVisible for visible and hidden samples', () => {
    const visible = counterMarkerLocalGeometry({
      points,
      cursorTime: 150,
      cursorLocalX: 140,
      xAtTime,
      yAtValue,
      trackW: 200,
    });
    expect(visible).toEqual({
      pt: { t: 100, v: 20 },
      sampleLocalX: 100,
      holdLocalX: 140,
      localY: 80,
      linkVisible: true,
      sampleVisible: true,
    });

    const hidden = counterMarkerLocalGeometry({
      points,
      cursorTime: 150,
      cursorLocalX: 300,
      xAtTime: () => 300,
      yAtValue,
      trackW: 200,
    });
    expect(hidden?.sampleLocalX).toBe(300);
    expect(hidden?.sampleVisible).toBe(false);
    expect(hidden?.linkVisible).toBe(false);
  });

  it('applies deprecated clampSampleX only when trackW is absent', () => {
    const clamp = vi.fn((x: number) => Math.min(Math.max(x, 0), 200));
    const clamped = counterMarkerLocalGeometry({
      points,
      cursorTime: 50,
      cursorLocalX: 50,
      xAtTime: () => 250,
      yAtValue,
      clampSampleX: clamp,
    });
    expect(clamp).toHaveBeenCalledWith(250);
    expect(clamped).toEqual({
      pt: { t: 0, v: 10 },
      sampleLocalX: 200,
      holdLocalX: 50,
      localY: 90,
      linkVisible: true,
      sampleVisible: true,
    });

    const unclamped = counterMarkerLocalGeometry({
      points,
      cursorTime: 50,
      cursorLocalX: 50,
      xAtTime: () => 250,
      yAtValue,
    });
    expect(unclamped?.sampleLocalX).toBe(250);

    const trackWins = vi.fn((x: number) => x);
    const withTrack = counterMarkerLocalGeometry({
      points,
      cursorTime: 50,
      cursorLocalX: 50,
      xAtTime: () => 250,
      yAtValue,
      trackW: 200,
      clampSampleX: trackWins,
    });
    expect(trackWins).not.toHaveBeenCalled();
    expect(withTrack?.sampleLocalX).toBe(250);
    expect(withTrack?.sampleVisible).toBe(false);
  });
});
