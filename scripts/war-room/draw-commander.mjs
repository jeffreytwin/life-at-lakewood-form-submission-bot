/**
 * Draws Major Leverage, the commander who gives the War Room's AI
 * Recommendations (Jeff, 2026-12-29): a 2-D sprite to stand beside the
 * hub's other pixel characters. Every pixel is placed here, so a change
 * to his looks is a change to this file:
 *
 *   node scripts/war-room/draw-commander.mjs [preview.png]
 *
 * writes public/war-room/commander/{idle,talking,thinking}.gif, and .png
 * for the pose standing still, on a clear background, one square to a pixel, enlarged SCALE times.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../public/war-room/commander");
const W = 56;
const H = 66;
const SCALE = 6;

const C = {
  line: "#1c1410",
  skin: "#e8a878", skinHi: "#f6c49a", skinLo: "#c07c50", skinDeep: "#96593a",
  hair: "#2f2018", hairHi: "#4a3324", hairLo: "#20150f",
  beard: "#3a271c", beardHi: "#573b29", beardLo: "#261811",
  white: "#ffffff", iris: "#4a2f1a", strip: "#15161a", stripHi: "#3b3e47",
  mouth: "#6e2b26", teeth: "#f7f0e4",
  band: "#b3262b", bandHi: "#d8413f", bandLo: "#7c181e",
  paint: "#3d4a2c",
  shirt: "#23262b", shirtHi: "#363b43", shirtLo: "#17191d",
  vest: "#5b6236", vestHi: "#7a8249", vestLo: "#3f4526", pouch: "#4c522d",
  strap: "#2b2f1c",
  camo: "#69703c", camoDk: "#434a26", camoLt: "#8e9257", camoBr: "#5a4427",
  belt: "#2a2018", buckle: "#c9ccd2",
  boot: "#231d1a", bootHi: "#40352e", sole: "#100d0c",
  glove: "#4b4234", gloveHi: "#6f6350",
  tag: "#cfd4db", tagLo: "#8b919b", brass: "#d9a63a", brassHi: "#f4cf6d", brassLo: "#946a1e",
  shadow: "#5a5763",
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function canvas() {
  const px = new Map();
  const key = (x, y) => y * W + x;
  const g = {
    px,
    set(x, y, c) {
      if (x >= 0 && x < W && y >= 0 && y < H) {
        if (c === null) px.delete(key(x, y));
        else px.set(key(x, y), c);
      }
    },
    has: (x, y) => px.has(key(x, y)),
    /** A filled box, corners included */
    box(x0, y0, x1, y1, c) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g.set(x, y, c);
    },
    /** Rows of [y, x0, x1] */
    rows(list, c) {
      for (const [y, a, b] of list) g.box(a, y, b, y, c);
    },
    dots(list, c) {
      for (const [x, y] of list) g.set(x, y, c);
    },
    /** A dark line round everything drawn so far */
    outline(c) {
      const add = [];
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (!g.has(x, y) && (g.has(x - 1, y) || g.has(x + 1, y) || g.has(x, y - 1) || g.has(x, y + 1))) add.push([x, y]);
      g.dots(add, c);
    },
    /** Lays another drawing over this one */
    lay(other, dx = 0, dy = 0) {
      for (const [k, c] of other.px) g.set((k % W) + dx, Math.floor(k / W) + dy, c);
    },
  };
  return g;
}

/** Legs, boots and belt: they never move. */
function legs() {
  const g = canvas();
  g.rows([[47, 19, 36], [48, 18, 37], [49, 18, 37], [50, 18, 37], [51, 18, 37], [52, 18, 26], [53, 18, 26], [54, 18, 26], [55, 18, 25], [56, 18, 25]], C.camo);
  g.rows([[52, 29, 37], [53, 29, 37], [54, 29, 37], [55, 30, 37], [56, 30, 37]], C.camo);
  // Camouflage.
  g.rows([[48, 19, 21], [49, 20, 22], [51, 23, 25], [52, 23, 24], [54, 18, 20], [55, 19, 21], [49, 31, 33], [50, 32, 35], [53, 30, 32], [54, 31, 32], [55, 35, 37]], C.camoDk);
  g.rows([[50, 18, 19], [49, 25, 26], [53, 21, 22], [56, 23, 24], [48, 35, 36], [52, 35, 36], [51, 29, 30], [56, 32, 33]], C.camoLt);
  g.rows([[51, 20, 21], [48, 23, 24], [55, 23, 24], [51, 33, 34], [54, 35, 36], [48, 29, 30]], C.camoBr);
  // The inside of each leg is in shade.
  g.box(26, 52, 26, 54, C.camoDk);
  g.box(29, 52, 29, 54, C.camoDk);
  // Boots.
  g.rows([[57, 18, 25], [58, 17, 25], [59, 16, 25], [60, 15, 25]], C.boot);
  g.rows([[57, 30, 37], [58, 30, 38], [59, 30, 39], [60, 30, 40]], C.boot);
  g.rows([[57, 19, 21], [58, 18, 19], [59, 17, 18], [57, 33, 35], [58, 34, 35], [59, 35, 36]], C.bootHi);
  g.rows([[61, 15, 25], [61, 30, 40]], C.sole);
  // Belt.
  g.rows([[45, 19, 36], [46, 19, 36]], C.belt);
  g.box(26, 45, 29, 46, C.buckle);
  g.rows([[46, 27, 28]], C.tagLo);
  g.outline(C.line);
  return g;
}

/** Chest and shoulders: a black tank top under an open tactical vest, dog tags, a belt of brass. */
function torso() {
  const g = canvas();
  g.rows([[31, 19, 36], [32, 17, 38], [33, 16, 39], [34, 16, 39], [35, 16, 39], [36, 16, 39], [37, 17, 38], [38, 17, 38], [39, 18, 37], [40, 18, 37], [41, 18, 37], [42, 19, 36], [43, 19, 36], [44, 19, 36]], C.shirt);
  // Neck and the skin above the tank top.
  g.rows([[30, 23, 32], [31, 22, 33], [32, 23, 32], [33, 24, 31]], C.skin);
  g.rows([[30, 23, 32], [31, 23, 30]], C.skinLo);
  g.rows([[36, 23, 26], [36, 29, 32]], C.shirtHi);
  g.rows([[38, 24, 31], [41, 24, 31]], C.shirtLo);
  g.box(27, 37, 28, 43, C.shirtLo);
  // The vest, down both sides.
  g.rows([[32, 18, 21], [33, 17, 22], [34, 17, 22], [35, 17, 22], [36, 17, 22], [37, 17, 22], [38, 17, 22], [39, 18, 22], [40, 18, 22], [41, 18, 22], [42, 19, 22], [43, 19, 22], [44, 19, 22]], C.vest);
  g.rows([[32, 34, 37], [33, 33, 38], [34, 33, 38], [35, 33, 38], [36, 33, 38], [37, 33, 38], [38, 33, 38], [39, 33, 37], [40, 33, 37], [41, 33, 37], [42, 33, 36], [43, 33, 36], [44, 33, 36]], C.vest);
  g.rows([[32, 18, 20], [33, 17, 18], [32, 34, 36]], C.vestHi);
  g.box(22, 34, 22, 44, C.vestLo);
  g.box(33, 34, 33, 44, C.vestLo);
  // Pouches.
  g.box(18, 40, 21, 43, C.pouch);
  g.rows([[40, 18, 21]], C.vestHi);
  g.set(20, 41, C.buckle);
  g.box(34, 40, 37, 43, C.pouch);
  g.rows([[40, 34, 37]], C.vestHi);
  g.set(35, 41, C.buckle);
  // A belt of brass from his left shoulder to his right hip.
  for (let i = 0; i < 12; i++) {
    const x = 35 - Math.round(i * 1.25);
    const y = 32 + i;
    g.rows([[y, x - 1, x + 1]], i % 2 === 0 ? C.brass : C.strap);
    if (i % 2 === 0) {
      g.set(x - 1, y, C.brassHi);
      g.set(x + 1, y, C.brassLo);
    }
  }
  // Dog tags.
  g.dots([[24, 33], [25, 34], [25, 35], [31, 33], [26, 35]], C.tagLo);
  g.box(25, 36, 26, 38, C.tag);
  g.set(26, 38, C.tagLo);
  g.outline(C.line);
  return g;
}

/** An arm bent to the hip, bare and heavy. `side` -1 is on the left of the picture. */
function armOnHip(side) {
  const g = canvas();
  const at = (x) => (side < 0 ? x : 55 - x);
  const row = (y, a, b, c) => g.rows([[y, Math.min(at(a), at(b)), Math.max(at(a), at(b))]], c);
  // Shoulder and upper arm.
  [[31, 14, 17], [32, 12, 17], [33, 11, 17], [34, 10, 16], [35, 9, 16], [36, 9, 15], [37, 8, 15], [38, 8, 14], [39, 8, 14]].forEach(([y, a, b]) => row(y, a, b, C.skin));
  // Forearm, back in to the hip.
  [[40, 9, 15], [41, 10, 16], [42, 11, 17]].forEach(([y, a, b]) => row(y, a, b, C.skin));
  // Light on the shoulder and bicep; shade under them.
  [[32, 13, 14], [33, 12, 13], [35, 10, 11], [36, 10, 11]].forEach(([y, a, b]) => row(y, a, b, side < 0 ? C.skinHi : C.skin));
  [[34, 14, 16], [38, 12, 14], [39, 10, 14], [42, 12, 14]].forEach(([y, a, b]) => row(y, a, b, C.skinLo));
  row(37, 14, 15, C.skinLo);
  row(41, 14, 15, C.skinLo);
  // Glove.
  [[42, 15, 19], [43, 14, 19], [44, 14, 19], [45, 15, 18]].forEach(([y, a, b]) => row(y, a, b, C.glove));
  row(43, 15, 17, C.gloveHi);
  g.outline(C.line);
  return g;
}

/** The arm on the right of the picture, up and pointing out at the numbers. `up` lifts the hand a pixel. */
function armPointing(up) {
  const g = canvas();
  g.rows([[31, 38, 41], [32, 38, 43], [33, 38, 44], [34, 39, 45], [35, 39, 46], [36, 40, 46], [37, 41, 45]], C.skin);
  g.rows([[36, 40, 43], [37, 41, 45]], C.skinLo);
  g.rows([[32, 40, 42]], C.skinHi);
  const h = canvas();
  h.rows([[27, 44, 48], [28, 43, 48], [29, 43, 47], [30, 43, 47], [31, 43, 47], [32, 43, 47], [33, 43, 47], [34, 43, 47], [35, 43, 47]], C.skin);
  h.rows([[31, 44, 45], [32, 44, 45], [33, 44, 45]], C.skinHi);
  h.box(47, 30, 47, 35, C.skinLo);
  h.rows([[23, 43, 48], [24, 42, 49], [25, 42, 49], [26, 42, 49], [27, 43, 48], [28, 43, 48]], C.glove);
  h.rows([[24, 43, 45], [25, 43, 44]], C.gloveHi);
  // The finger, bare past the glove.
  h.rows([[17, 45, 46], [18, 44, 46], [19, 44, 46], [20, 44, 46], [21, 44, 46]], C.skin);
  h.rows([[22, 44, 46]], C.glove);
  h.box(46, 18, 46, 21, C.skinLo);
  g.lay(h, 0, up ? -1 : 0);
  g.outline(C.line);
  return g;
}

/** The arm on the right of the picture, hand to his beard while he works it out. */
function armThinking() {
  const g = canvas();
  g.rows([[31, 38, 41], [32, 38, 43], [33, 38, 44], [34, 38, 45], [35, 38, 45], [36, 38, 45], [37, 38, 45], [38, 37, 44], [39, 36, 43]], C.skin);
  g.rows([[37, 40, 45], [38, 39, 44], [39, 36, 43]], C.skinLo);
  g.rows([[32, 40, 42], [33, 41, 42]], C.skinHi);
  g.rows([[31, 33, 37], [32, 33, 38], [33, 33, 38], [34, 34, 39], [35, 34, 40], [36, 35, 40], [37, 35, 40], [38, 35, 39]], C.skin);
  g.rows([[34, 34, 34], [35, 34, 35], [36, 35, 36], [37, 35, 36], [38, 35, 36]], C.skinLo);
  g.rows([[27, 32, 35], [28, 31, 36], [29, 31, 37], [30, 32, 37], [31, 33, 37]], C.glove);
  g.rows([[28, 32, 34], [29, 33, 34]], C.gloveHi);
  g.outline(C.line);
  return g;
}

/**
 * The head: cropped dark hair, a red headband, the black strip across the
 * nose and the big square beard. `blink`, `talk` (0 shut, 1 open, 2 wide)
 * and `look` (1 = eyes up and to the side, thinking).
 */
function head({ blink = false, talk = 0, look = 0, tails = 0 } = {}) {
  const g = canvas();
  // The knot's tails, behind the head.
  const t = canvas();
  const [a, b] = tails ? [0, 1] : [1, 0];
  t.rows([[12, 40, 43], [13, 41, 46], [12 + a, 45, 48], [14, 41, 44], [15 + b, 43, 46], [16 + b, 45, 48]], C.band);
  t.rows([[13, 43, 46], [16 + b, 45, 47]], C.bandLo);
  t.outline(C.line);

  // Skull and jaw.
  g.rows([[4, 19, 34], [5, 17, 36], [6, 16, 37], [7, 15, 38], [8, 15, 38], [9, 15, 38], [10, 15, 38]], C.hair);
  g.box(14, 11, 39, 22, C.skin);
  g.rows([[23, 15, 38], [24, 15, 38], [25, 15, 38]], C.skin);
  // Hair: short and textured, faded at the sides.
  g.rows([[3, 21, 32], [4, 19, 34]], C.hair);
  g.dots([[20, 4], [23, 3], [24, 3], [28, 3], [29, 3], [26, 4], [31, 4], [18, 6], [22, 5], [27, 5], [32, 5], [35, 6], [20, 7], [24, 6], [30, 6]], C.hairHi);
  g.dots([[21, 6], [25, 5], [29, 5], [34, 5], [17, 7], [23, 7], [28, 7], [33, 7], [37, 8]], C.hairLo);
  g.box(14, 14, 15, 18, C.hair);
  g.box(36, 14, 38, 17, C.hair);
  // Headband.
  g.rows([[9, 15, 38], [10, 14, 39], [11, 14, 39], [12, 14, 39]], C.band);
  g.rows([[9, 17, 33]], C.bandHi);
  g.rows([[12, 14, 39]], C.bandLo);
  g.dots([[22, 10], [23, 11], [30, 10], [31, 11]], C.bandLo);
  // Ear on the right; he is turned a little to the left.
  g.box(38, 17, 41, 21, C.skin);
  g.rows([[16, 38, 40], [22, 38, 40]], C.skin);
  g.box(39, 18, 40, 20, C.skinLo);
  g.set(39, 19, C.skinDeep);
  // Light on the brow and cheek, shade by the ear and under the band.
  g.rows([[13, 16, 35]], C.skinLo);
  g.rows([[14, 17, 21], [20, 16, 18], [21, 16, 18]], C.skinHi);
  g.box(35, 15, 35, 20, C.skinLo);
  // Brows, low and heavy.
  g.rows([[14, 17, 20], [15, 18, 23], [14, 30, 33], [15, 27, 32]], C.hair);
  // Eyes.
  if (blink) {
    g.rows([[17, 18, 22], [17, 28, 32]], C.skinDeep);
    g.rows([[16, 18, 22], [16, 28, 32]], C.skinLo);
  } else {
    g.box(18, 16, 22, 18, C.white);
    g.box(28, 16, 32, 18, C.white);
    const dx = look ? 1 : 0;
    const y0 = look ? 16 : 16;
    const y1 = look ? 17 : 18;
    g.box(20 + dx, y0, 21 + dx, y1, C.iris);
    g.box(28 + dx * 2, y0, 29 + dx * 2, y1, C.iris);
  }
  // War paint, two bars on each cheek.
  g.rows([[20, 15, 19], [22, 15, 18], [20, 31, 35], [22, 32, 35]], C.paint);
  // Nose, and the black strip across its bridge.
  g.box(24, 17, 26, 21, C.skin);
  g.rows([[21, 23, 27]], C.skinLo);
  g.rows([[20, 23, 24]], C.skinHi);
  g.rows([[18, 23, 27], [19, 22, 28]], C.strip);
  g.rows([[18, 24, 25]], C.stripHi);
  // The beard: sideburns down into a full square block of it.
  g.box(14, 19, 14, 24, C.beard);
  g.box(36, 18, 38, 24, C.beard);
  g.rows([[23, 14, 38], [24, 14, 38], [25, 14, 38], [26, 14, 38], [27, 15, 38], [28, 15, 37], [29, 16, 37], [30, 17, 36], [31, 18, 35], [32, 20, 33], [33, 22, 31]], C.beard);
  g.rows([[22, 20, 30]], C.beard);
  g.rows([[23, 15, 17], [23, 34, 35]], C.skinLo);
  g.dots([[17, 25], [18, 27], [20, 29], [23, 31], [19, 24], [32, 24], [34, 26], [30, 30], [27, 32], [33, 28], [22, 27], [25, 29], [29, 28]], C.beardHi);
  g.rows([[32, 21, 24], [31, 30, 34], [33, 23, 30], [30, 33, 36]], C.beardLo);
  g.box(37, 25, 37, 28, C.beardLo);
  // Mouth.
  if (talk === 0) {
    g.rows([[25, 22, 28]], C.beardLo);
    g.rows([[26, 23, 27]], C.skinLo);
  } else if (talk === 1) {
    g.rows([[25, 22, 28]], C.teeth);
    g.rows([[26, 22, 28]], C.mouth);
    g.rows([[27, 23, 27]], C.skinLo);
  } else {
    g.rows([[24, 22, 28]], C.teeth);
    g.box(22, 25, 28, 27, C.mouth);
    g.rows([[28, 23, 27]], C.skinLo);
  }
  g.outline(C.line);
  const whole = canvas();
  whole.lay(t);
  whole.lay(g);
  return whole;
}

/** One frame: `breath` drops the chest, arms and head a pixel. */
function frame({ pose = "hips", breath = 0, up = false, ...face }) {
  const g = canvas();
  g.rows([[60, 12, 43], [61, 9, 46], [62, 8, 47], [63, 9, 46], [64, 13, 42]], C.shadow);
  g.lay(legs());
  g.lay(torso(), 0, breath);
  g.lay(armOnHip(-1), 0, breath);
  if (pose === "hips") g.lay(armOnHip(1), 0, breath);
  g.lay(head(face), 0, breath);
  if (pose === "pointing") g.lay(armPointing(up), 0, breath);
  if (pose === "thinking") g.lay(armThinking(), 0, breath);
  return g;
}

const ANIMATIONS = {
  // Breathing, a blink now and then, the headband's tails in the wind.
  idle: [
    [{}, 500], [{ breath: 1, tails: 1 }, 500], [{}, 500], [{ breath: 1, tails: 1 }, 500],
    [{}, 400], [{ blink: true }, 120], [{ tails: 1 }, 380], [{ breath: 1 }, 500],
  ],
  // Laying down the law, one finger up.
  talking: [
    [{ pose: "pointing", talk: 1 }, 130], [{ pose: "pointing", talk: 2, up: true, tails: 1 }, 150], [{ pose: "pointing", talk: 0 }, 110],
    [{ pose: "pointing", talk: 2, up: true }, 150], [{ pose: "pointing", talk: 1, tails: 1 }, 130], [{ pose: "pointing", talk: 0, blink: true }, 110],
    [{ pose: "pointing", talk: 1, breath: 1 }, 140], [{ pose: "pointing", talk: 0, breath: 1, tails: 1 }, 220],
  ],
  // Hand to beard, running the numbers.
  thinking: [
    [{ pose: "thinking", look: 1 }, 600], [{ pose: "thinking", look: 1, breath: 1, tails: 1 }, 600],
    [{ pose: "thinking", look: 1 }, 500], [{ pose: "thinking", blink: true }, 130], [{ pose: "thinking", tails: 1 }, 600], [{ pose: "thinking", breath: 1 }, 600],
  ],
};

function raw(g) {
  const buffer = Buffer.alloc(W * H * 4);
  for (const [k, c] of g.px) {
    const [r, gr, b] = rgb(c);
    buffer.set([r, gr, b, 255], k * 4);
  }
  return buffer;
}
const enlarge = (g, scale) => sharp(raw(g), { raw: { width: W, height: H, channels: 4 } }).resize(W * scale, H * scale, { kernel: "nearest" });

for (const [name, frames] of Object.entries(ANIMATIONS)) {
  const pngs = await Promise.all(frames.map(([f]) => enlarge(frame(f), SCALE).png().toBuffer()));
  await sharp(pngs, { join: { animated: true } })
    .gif({ delay: frames.map(([, ms]) => ms), loop: 0, dither: 0, effort: 10 })
    .toFile(path.join(OUT, `${name}.gif`));
  // The same pose standing still, for a visitor who has asked for less motion.
  await sharp(pngs[0]).png({ palette: true }).toFile(path.join(OUT, `${name}.png`));
}

const preview = process.argv[2];
if (preview) {
  const shots = [{}, { pose: "pointing", talk: 2, up: true }, { pose: "thinking", look: 1 }, { blink: true, breath: 1 }];
  const tiles = await Promise.all(shots.map((f) => enlarge(frame(f), 8).png().toBuffer()));
  await sharp({ create: { width: W * 8 * shots.length, height: H * 8, channels: 3, background: "#1a1d27" } })
    .composite(tiles.map((input, i) => ({ input, left: i * W * 8, top: 0 })))
    .png()
    .toFile(preview);
}
