/**
 * A little life in the War Room's art (Jeff, 2026-12-19): the three map
 * pins ping, the lamp flickers, the indicator lights blink, the table's map
 * glows, a scan line runs down the wall screen, and steam comes off the two
 * coffees. All of it is laid over the picture, which stays as it is; the
 * motion is in globals.css (.wr-banner-fx) and stops for anyone who has
 * asked for less motion.
 *
 * The places are spots in the picture itself, which is 2000 × 813
 * (war-room-banner-v3.jpg): a new picture needs new places.
 */

const WIDTH = 2000;
const HEIGHT = 813;

/** A spot in the picture, as a place on the banner whatever size it is shown at. */
const at = (x: number, y: number): React.CSSProperties => ({ left: `${(x / WIDTH) * 100}%`, top: `${(y / HEIGHT) * 100}%` });

/** Parrish, Lakewood Ranch and Wellen Park, on the wall map. */
const PINS: [number, number][] = [
  [1023, 282],
  [1028, 322],
  [1062, 375],
];

/** The red indicator lights: three in a row left of the wall screen, two stacked right of it. */
const LIGHTS: [number, number][] = [
  [517, 153],
  [530, 153],
  [542, 153],
  [1456, 203],
  [1456, 227],
];

/**
 * The mouths of the two coffee mugs on the table, where the steam rises
 * from. The right-hand mug's is taken a little right of its middle: left of
 * that the steam would rise in front of a white shirt and not be seen.
 */
const MUGS: [number, number][] = [
  [627, 588],
  [1361, 584],
];

/** A mug's wisps: how far each starts from the middle of the mug (in the banner's width), when, and which way it drifts. */
const WISPS = [
  { from: -0.5, delay: 0, sway: 1 },
  { from: 0.05, delay: 1.4, sway: -1 },
  { from: 0.5, delay: 2.8, sway: 1 },
];

export function BannerFx() {
  return (
    <div className="wr-banner-fx" aria-hidden="true">
      <span className="wr-fx wr-fx-lamp" style={at(995, 128)} />
      <span className="wr-fx wr-fx-table" style={at(1000, 640)} />
      {/* The part of the wall screen below the lamp and above the heads in front of it */}
      <span
        className="wr-fx-scan"
        style={{ ...at(600, 154), width: `${(790 / WIDTH) * 100}%`, height: `${(204 / HEIGHT) * 100}%` }}
      />
      {PINS.map(([x, y], i) => (
        <span key={`pin-${i}`} className="wr-fx wr-fx-pin" style={{ ...at(x, y), animationDelay: `${i * 0.7}s` }} />
      ))}
      {MUGS.map(([x, y], m) => (
        <span key={`steam-${m}`} className="wr-fx wr-fx-steam" style={at(x, y)}>
          {WISPS.map((w, i) => (
            <i
              key={i}
              style={
                {
                  left: `${w.from}cqw`,
                  // The second mug's wisps rise out of step with the first's.
                  animationDelay: `${w.delay + m * 0.7}s`,
                  "--sway": w.sway,
                } as React.CSSProperties
              }
            />
          ))}
        </span>
      ))}
      {LIGHTS.map(([x, y], i) => (
        <span key={`light-${i}`} className="wr-fx wr-fx-light" style={{ ...at(x, y), animationDelay: `${i * 0.55}s` }} />
      ))}
    </div>
  );
}
