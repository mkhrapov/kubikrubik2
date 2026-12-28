import { FACES, stickerIndexAt, type Face, type Facelets, type Vec3 } from '../../src/cube';
import type { FrameImage } from '../../src/scan/image';
import { SCHEMES, type ColorName, type SchemeName } from '../../src/scan/scheme';
import { gaussian, makeRng, type Rng } from './random';

/**
 * A tiny ray caster that films a cube being turned in someone's hands: known
 * ground truth for the scanner, with the things that make real footage hard
 * (perspective, fingers, tinted light, glare, noise, motion blur, clutter).
 */

export type Quat = readonly [number, number, number, number]; // w x y z

export type BodyStyle = 'black' | 'white' | 'stickerless';

export interface CameraLook {
  body: BodyStyle;
  /** Per-channel gain: the tint of the light and the camera's white balance. */
  tint: Vec3;
  exposure: number;
  noise: number;
  /** Strength of the shiny highlight, 0..1. */
  gloss: number;
  fingers: boolean;
  /** Radius in pixels of a cheap defocus blur. */
  blur: number;
  clutter: boolean;
  palette?: Partial<Record<ColorName, Vec3>>;
  /** Draw a logo on the white center, as branded cubes have. */
  logo?: boolean;
}

export const CLEAN_LOOK: CameraLook = {
  body: 'black',
  tint: [1, 1, 1],
  exposure: 1,
  noise: 2,
  gloss: 0.2,
  fingers: false,
  blur: 0,
  clutter: false,
};

export interface Pose {
  rotation: Quat;
  /** Cube center in camera space: x right, y up, looking along -z. Cube side is 3. */
  position: Vec3;
}

/** Sticker colors in linear light. */
const PAINT: Record<ColorName, Vec3> = {
  white: [0.85, 0.86, 0.86],
  yellow: [0.85, 0.68, 0.03],
  green: [0.02, 0.42, 0.1],
  blue: [0.01, 0.09, 0.5],
  red: [0.58, 0.02, 0.03],
  orange: [0.92, 0.22, 0.02],
};

const SKIN: Vec3 = [0.55, 0.3, 0.2];

export function quatFromAxisAngle([x, y, z]: Vec3, angle: number): Quat {
  const n = Math.hypot(x, y, z) || 1;
  const s = Math.sin(angle / 2) / n;
  return [Math.cos(angle / 2), x * s, y * s, z * s];
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}

export function slerp(a: Quat, b: Quat, t: number): Quat {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = dot < 0 ? -1 : 1;
  dot = Math.min(1, Math.abs(dot));
  const theta = Math.acos(dot);
  const [ka, kb] =
    theta < 1e-4
      ? [1 - t, t]
      : [Math.sin((1 - t) * theta) / Math.sin(theta), Math.sin(t * theta) / Math.sin(theta)];
  const q = a.map((v, i) => ka * v + sign * kb * b[i]!) as unknown as Quat;
  const n = Math.hypot(...q);
  return q.map((v) => v / n) as unknown as Quat;
}

/** Row-major 3x3 rotation taking cube coordinates to camera coordinates. */
export function quatToMatrix([w, x, y, z]: Quat): number[] {
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - w * z),
    2 * (x * z + w * y),
    2 * (x * y + w * z),
    1 - 2 * (x * x + z * z),
    2 * (y * z - w * x),
    2 * (x * z - w * y),
    2 * (y * z + w * x),
    1 - 2 * (x * x + y * y),
  ];
}

const BOX_FACES: readonly { face: Face; axis: 0 | 1 | 2; sign: 1 | -1 }[] = [
  { face: 'R', axis: 0, sign: 1 },
  { face: 'L', axis: 0, sign: -1 },
  { face: 'U', axis: 1, sign: 1 },
  { face: 'D', axis: 1, sign: -1 },
  { face: 'F', axis: 2, sign: 1 },
  { face: 'B', axis: 2, sign: -1 },
];

/** Sticker index by box face and cubie position, precomputed because it is needed per ray. */
const STICKER_AT = BOX_FACES.map(({ face, axis, sign }) =>
  Array.from({ length: 27 }, (_, k) => {
    const pos = [Math.floor(k / 9) - 1, (Math.floor(k / 3) % 3) - 1, (k % 3) - 1];
    pos[axis] = sign;
    return stickerIndexAt(pos as unknown as Vec3, face)!;
  }),
);

const LIGHT: Vec3 = normalize([-0.35, 0.75, 0.8]);

function normalize(v: Vec3): Vec3 {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
}

/** Pre-rolled noise: sampling it at random offsets is far cheaper than Box–Muller per channel. */
const NOISE = (() => {
  const rng = makeRng(99);
  return Float32Array.from({ length: 1 << 16 }, () => gaussian(rng));
})();

function encode(v: number): number {
  const c = Math.max(0, Math.min(1, v));
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
}

const GAMMA = Float32Array.from({ length: 4096 }, (_, i) => encode(i / 4095));

export class SyntheticCamera {
  readonly focal: number;
  private readonly rng: Rng;
  private readonly backdrop: Float32Array;

  constructor(
    readonly width: number,
    readonly height: number,
    private readonly facelets: Facelets,
    private readonly scheme: SchemeName,
    private readonly look: CameraLook,
    seed = 1,
  ) {
    this.focal = 0.8 * Math.max(width, height);
    this.rng = makeRng(seed);
    this.backdrop = this.paintBackdrop();
  }

  /** `poses` holds one pose, or several to be averaged into motion blur. */
  shoot(poses: readonly Pose[]): FrameImage {
    const { width, height, look } = this;
    const linear = new Float32Array(width * height * 3);
    for (const pose of poses) this.accumulate(linear, pose, 1 / poses.length);
    if (look.blur > 0) boxBlur(linear, width, height, look.blur);
    const data = new Uint8ClampedArray(width * height * 4);
    let at = Math.floor(this.rng() * NOISE.length);
    for (let i = 0; i < width * height; i++) {
      // Hop to a new place in the table every row, so the noise never repeats visibly.
      if (i % width === 0) at = Math.floor(this.rng() * NOISE.length);
      for (let c = 0; c < 3; c++) {
        const v = linear[i * 3 + c]! * look.tint[c]! * look.exposure;
        at = (at + 1) & 0xffff;
        data[i * 4 + c] = GAMMA[Math.min(4095, Math.round(v * 4095))]! + NOISE[at]! * look.noise;
      }
      data[i * 4 + 3] = 255;
    }
    return { width, height, data };
  }

  private accumulate(out: Float32Array, pose: Pose, weight: number): void {
    const { width, height, focal } = this;
    const m = quatToMatrix(pose.rotation);
    const [tx, ty, tz] = pose.position;
    const cx = width / 2;
    const cy = height / 2;
    // Screen-space circle around the cube; everything outside is backdrop.
    const sx = cx + (focal * tx) / -tz;
    const sy = cy - (focal * ty) / -tz;
    const reach = (focal * 2.7) / (-tz - 2.6);
    const fingers = this.look.fingers ? this.fingerCapsules(sx, sy, reach) : [];
    const color = [0, 0, 0];
    const SUB = [-0.25, 0.25];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 3;
        let r = 0;
        let g = 0;
        let b = 0;
        const near = Math.hypot(x - sx, y - sy) < reach;
        const samples = near ? SUB : [0];
        for (const dy of samples) {
          for (const dx of samples) {
            if (!near || !this.trace(x + 0.5 + dx, y + 0.5 + dy, m, pose.position, color)) {
              for (let c = 0; c < 3; c++) color[c] = this.backdrop[o + c]!;
            }
            r += color[0]!;
            g += color[1]!;
            b += color[2]!;
          }
        }
        const n = samples.length ** 2;
        r /= n;
        g /= n;
        b /= n;
        for (const c of fingers) {
          const d = distanceToSegment(x, y, c.x0, c.y0, c.x1, c.y1) / c.radius;
          if (d < 1) {
            const shade = 0.45 + 0.55 * Math.sqrt(1 - d * d);
            [r, g, b] = [SKIN[0] * shade, SKIN[1] * shade, SKIN[2] * shade];
          }
        }
        out[o]! += r * weight;
        out[o + 1]! += g * weight;
        out[o + 2]! += b * weight;
      }
    }
  }

  /** Casts one ray; returns false when it misses the cube. */
  private trace(px: number, py: number, m: number[], t: Vec3, out: number[]): boolean {
    const dx = px - this.width / 2;
    const dy = this.height / 2 - py;
    const dz = -this.focal;
    const { o, d, p } = this;
    // Ray in cube coordinates: origin = R^T(-t), direction = R^T d.
    for (let k = 0; k < 3; k++) {
      o[k] = -(m[k]! * t[0] + m[3 + k]! * t[1] + m[6 + k]! * t[2]);
      d[k] = m[k]! * dx + m[3 + k]! * dy + m[6 + k]! * dz;
    }
    for (let f = 0; f < 6; f++) {
      const { axis, sign } = BOX_FACES[f]!;
      if (d[axis]! * sign >= 0) continue; // facing away
      const s = (1.5 * sign - o[axis]!) / d[axis]!;
      if (s <= 0) continue;
      const a = o[(axis + 1) % 3]! + s * d[(axis + 1) % 3]!;
      const b = o[(axis + 2) % 3]! + s * d[(axis + 2) % 3]!;
      if (Math.abs(a) > 1.5 || Math.abs(b) > 1.5) continue;
      for (let k = 0; k < 3; k++) p[k] = o[k]! + s * d[k]!;
      this.shade(f, a, b, m, dx, dy, dz, out);
      return true;
    }
    return false;
  }

  private readonly o = [0, 0, 0];
  private readonly d = [0, 0, 0];
  private readonly p = [0, 0, 0];

  private shade(
    f: number,
    a: number,
    b: number,
    m: number[],
    dx: number,
    dy: number,
    dz: number,
    out: number[],
  ): void {
    const { axis, sign } = BOX_FACES[f]!;
    const { p } = this;
    const near = (v: number) => (v < -0.5 ? -1 : v > 0.5 ? 1 : 0);
    const index = STICKER_AT[f]![(near(p[0]!) + 1) * 9 + (near(p[1]!) + 1) * 3 + near(p[2]!) + 1]!;
    const la = Math.abs(a - near(a));
    const lb = Math.abs(b - near(b));
    const { body, gloss, palette, logo } = this.look;
    const half = body === 'stickerless' ? 0.475 : 0.41;
    const radius = body === 'stickerless' ? 0.16 : 0.1;
    const ca = Math.max(0, la - (half - radius));
    const cb = Math.max(0, lb - (half - radius));
    let base: Vec3;
    if (ca * ca + cb * cb <= radius * radius) {
      const name = SCHEMES[this.scheme][this.facelets[index]!];
      base = palette?.[name] ?? PAINT[name];
      if (logo && name === 'white' && index % 9 === 4 && Math.hypot(la, lb * 1.6) < 0.24) {
        base = [0.05, 0.05, 0.06];
      }
    } else {
      base = body === 'white' ? [0.62, 0.62, 0.6] : [0.015, 0.015, 0.017];
      if (body === 'white' && Math.max(la, lb) > 0.47) base = [0.2, 0.2, 0.2];
    }
    const nx = m[axis]! * sign;
    const ny = m[3 + axis]! * sign;
    const nz = m[6 + axis]! * sign;
    const diffuse = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const hx = LIGHT[0] - dx / dl;
    const hy = LIGHT[1] - dy / dl;
    const hz = LIGHT[2] - dz / dl;
    const hl = Math.sqrt(hx * hx + hy * hy + hz * hz);
    const spec = gloss * Math.max(0, (nx * hx + ny * hy + nz * hz) / hl) ** 60;
    const lit = 0.35 + 0.65 * diffuse;
    for (let k = 0; k < 3; k++) out[k] = base[k]! * lit + spec;
  }

  /** Fingers of two hands reaching over the cube from both sides of the frame. */
  private fingerCapsules(sx: number, sy: number, reach: number) {
    const cell = reach / 2.7;
    const out: { x0: number; y0: number; x1: number; y1: number; radius: number }[] = [];
    for (const side of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const y = sy + (k - 0.8) * cell * 0.85;
        const depth = [1.25, 1.55, 1.35][k]!;
        out.push({
          x0: sx + side * cell * depth,
          y0: y,
          x1: sx + side * cell * 5,
          y1: y + cell * (1.5 + 0.4 * k),
          radius: cell * 0.34,
        });
      }
    }
    return out;
  }

  private paintBackdrop(): Float32Array {
    const { width, height, look } = this;
    const rng = makeRng(Math.floor(this.rng() * 1e9));
    const out = new Float32Array(width * height * 3);
    const top: Vec3 = [0.3 + rng() * 0.3, 0.3 + rng() * 0.3, 0.3 + rng() * 0.3];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const k = 1 - (0.5 * y) / height - (0.2 * x) / width;
        for (let c = 0; c < 3; c++) out[(y * width + x) * 3 + c] = top[c]! * k;
      }
    }
    if (!look.clutter) return out;
    for (let i = 0; i < 40; i++) {
      const w = (0.03 + rng() * 0.2) * width;
      const h = (0.03 + rng() * 0.25) * height;
      const x0 = Math.floor(rng() * width - w / 2);
      const y0 = Math.floor(rng() * height - h / 2);
      const color = [rng() ** 2, rng() ** 2, rng() ** 2];
      for (let y = Math.max(0, y0); y < Math.min(height, y0 + h); y++) {
        for (let x = Math.max(0, x0); x < Math.min(width, x0 + w); x++) {
          for (let c = 0; c < 3; c++) out[(y * width + x) * 3 + c] = color[c]!;
        }
      }
    }
    return out;
  }
}

function distanceToSegment(
  x: number,
  y: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - x0 - t * dx, y - y0 - t * dy);
}

function boxBlur(data: Float32Array, width: number, height: number, radius: number): void {
  const src = data.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        let n = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const yy = y + dy;
            const xx = x + dx;
            if (yy < 0 || xx < 0 || yy >= height || xx >= width) continue;
            sum += src[(yy * width + xx) * 3 + c]!;
            n++;
          }
        }
        data[(y * width + x) * 3 + c] = sum / n;
      }
    }
  }
}

/** Direction from which each face is best seen, expressed as a cube rotation. */
function rotationShowing(face: Face, rng: Rng, spread: number): Quat {
  const base: Record<Face, Quat> = {
    F: [1, 0, 0, 0],
    B: quatFromAxisAngle([0, 1, 0], Math.PI),
    R: quatFromAxisAngle([0, 1, 0], -Math.PI / 2),
    L: quatFromAxisAngle([0, 1, 0], Math.PI / 2),
    U: quatFromAxisAngle([1, 0, 0], Math.PI / 2),
    D: quatFromAxisAngle([1, 0, 0], -Math.PI / 2),
  };
  const roll = quatFromAxisAngle([0, 0, 1], rng() * 2 * Math.PI);
  const tilt = quatFromAxisAngle([gaussian(rng), gaussian(rng), 0], spread * (0.6 + 0.6 * rng()));
  return quatMultiply(tilt, quatMultiply(roll, base[face]));
}

export interface TurnOptions {
  frames: number;
  /** Camera distance in cube units (the cube is 3 wide). */
  distance: number;
  /** How far, in radians, each view is tilted away from looking straight at a face. */
  spread: number;
  seed: number;
}

/**
 * Someone idly turning the cube over: passes near every face in random order,
 * at arbitrary roll angles, never lining anything up with the camera.
 */
export function casualTurning({ frames, distance, spread, seed }: TurnOptions): Pose[] {
  const rng = makeRng(seed);
  const order = [...FACES].sort(() => rng() - 0.5);
  const keys = order.map((f) => rotationShowing(f, rng, spread));
  const poses: Pose[] = [];
  for (let i = 0; i < frames; i++) {
    const s = (i / Math.max(1, frames - 1)) * (keys.length - 1);
    const k = Math.min(keys.length - 2, Math.floor(s));
    const t = s - k;
    const eased = t * t * (3 - 2 * t); // lingers a little at each view
    poses.push({
      rotation: slerp(keys[k]!, keys[k + 1]!, eased),
      position: [
        0.6 * Math.sin(i * 0.13 + seed),
        0.35 * Math.sin(i * 0.17 + 2 * seed),
        -distance + 0.8 * Math.sin(i * 0.05),
      ],
    });
  }
  return poses;
}

/** The pose plus a slightly later one, for motion blur proportional to speed. */
export function withMotionBlur(poses: Pose[], i: number, amount: number): Pose[] {
  const a = poses[i]!;
  const b = poses[Math.min(poses.length - 1, i + 1)]!;
  if (amount <= 0) return [a];
  return [0, 0.5, 1].map((t) => ({
    rotation: slerp(a.rotation, b.rotation, t * amount),
    position: a.position.map((v, k) => v + (b.position[k]! - v) * t * amount) as unknown as Vec3,
  }));
}
