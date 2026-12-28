import { COLOR_NAMES, type RGB } from './scheme';

/**
 * A sticker reading in the space colors are compared in: two chroma axes that
 * do not change when a surface is merely darker, and log-brightness.
 */
export interface Reading {
  u: number;
  v: number;
  light: number;
}

/** Chroma this strong is compressed logarithmically; saturated blues vary wildly. */
const CHROMA_KNEE = 60;

export function toReading([r, g, b]: RGB): Reading {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [lr, lg, lb] = [lin(r), lin(g), lin(b)];
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((lr * 0.4124 + lg * 0.3576 + lb * 0.1805) / 0.95047);
  const luminance = lr * 0.2126 + lg * 0.7152 + lb * 0.0722;
  const y = f(luminance);
  const z = f((lr * 0.0193 + lg * 0.1192 + lb * 0.9505) / 1.08883);
  // CIELAB a and b divided by lightness: shading cancels out of the ratio.
  const lightness = 1.16 * y + 0.04;
  return compress((5 * (x - y) * 100) / lightness, (2 * (y - z) * 100) / lightness, luminance);
}

function compress(a: number, b: number, luminance: number): Reading {
  const c = Math.hypot(a, b);
  const k = c < 1e-6 ? 1 : (CHROMA_KNEE * Math.log1p(c / CHROMA_KNEE)) / c;
  return { u: a * k, v: b * k, light: Math.log(luminance + 0.01) };
}

/** Gaussian cloud of one sticker color. */
interface Cluster {
  mean: [number, number, number];
  /** Inverse covariance, upper triangle: uu uv ul vv vl ll. */
  precision: [number, number, number, number, number, number];
  /** Half the log-determinant of the covariance. */
  halfLogDet: number;
}

/** What each color tends to look like before anything is known about the light or camera. */
const PRIOR: Record<(typeof COLOR_NAMES)[number], [a: number, b: number, luminance: number]> = {
  white: [0, 0, 0.75],
  yellow: [-6, 66, 0.55],
  green: [-52, 14, 0.18],
  blue: [40, -105, 0.09],
  red: [98, 66, 0.09],
  orange: [82, 70, 0.22],
};

const PRIOR_SPREAD = [13, 13, 0.55] as const;
/** Readings of one color never agree better than this. */
const MIN_SPREAD = [3.5, 3.5, 0.13] as const;

/** Cost of a reading that fits no color: a finger, a reflection, a wrong grid. */
export const OUTLIER_COST = 11;

export interface WeightedReading extends Reading {
  weight: number;
}

/** The six sticker colors as this camera sees them in this light. */
export class ColorModel {
  private constructor(private readonly clusters: Cluster[]) {}

  static prior(): ColorModel {
    return new ColorModel(
      COLOR_NAMES.map((name) => {
        const [a, b, y] = PRIOR[name];
        const m = compress(a, b, y);
        return cluster([m.u, m.v, m.light], diagonal(PRIOR_SPREAD));
      }),
    );
  }

  /** Negative log-likelihood of the reading under color k, for a face lit by `gain`. */
  cost(r: Reading, k: number, gain: number): number {
    const c = this.clusters[k]!;
    const du = r.u - c.mean[0];
    const dv = r.v - c.mean[1];
    const dl = r.light - gain - c.mean[2];
    const p = c.precision;
    const d2 =
      p[0] * du * du +
      p[3] * dv * dv +
      p[5] * dl * dl +
      2 * (p[1] * du * dv + p[2] * du * dl + p[4] * dv * dl);
    return d2 / 2 + c.halfLogDet;
  }

  /**
   * How much brighter a face is lit than the model expects, judged from its
   * stickers. Red and orange are often told apart only by which is lighter, so
   * this has to be known per face.
   */
  faceGain(readings: readonly WeightedReading[]): number {
    let gain = 0;
    for (let iter = 0; iter < 4; iter++) {
      let sum = 0;
      let total = GAIN_PRIOR;
      for (const r of readings) {
        const costs = this.clusters.map((_, k) => this.cost(r, k, gain));
        const min = Math.min(...costs);
        let norm = 0;
        let expected = 0;
        costs.forEach((c, k) => {
          const w = Math.exp(min - c);
          norm += w;
          expected += w * this.clusters[k]!.mean[2];
        });
        const w = r.weight * Math.exp(-Math.max(0, min - 6) / 4);
        sum += w * (r.light - expected / norm);
        total += w;
      }
      gain = sum / total;
    }
    return gain;
  }

  /**
   * Re-estimates the clouds from readings with soft color memberships
   * (`share[i][k]`), staying near `anchor` where there is little evidence.
   */
  refit(
    readings: readonly { reading: Reading; gain: number; share: ArrayLike<number> }[],
    anchor: ColorModel,
    anchorWeight: number,
  ): ColorModel {
    return new ColorModel(
      this.clusters.map((_, k) => {
        const m0 = anchor.clusters[k]!.mean;
        const sum = [m0[0] * anchorWeight, m0[1] * anchorWeight, m0[2] * anchorWeight];
        let total = anchorWeight;
        for (const { reading: r, gain, share } of readings) {
          const w = share[k]!;
          if (w < 1e-3) continue;
          total += w;
          sum[0]! += w * r.u;
          sum[1]! += w * r.v;
          sum[2]! += w * (r.light - gain);
        }
        const mean = sum.map((s) => s / total) as [number, number, number];
        // Covariance, pulled towards a round cloud of typical size.
        const shrink = 6;
        const s0 = [7, 7, 0.28];
        const cov = [s0[0]! ** 2, 0, 0, s0[1]! ** 2, 0, s0[2]! ** 2].map((v) => v * shrink);
        let n = shrink;
        for (const { reading: r, gain, share } of readings) {
          const w = share[k]!;
          if (w < 1e-3) continue;
          const d = [r.u - mean[0], r.v - mean[1], r.light - gain - mean[2]];
          n += w;
          cov[0]! += w * d[0]! * d[0]!;
          cov[1]! += w * d[0]! * d[1]!;
          cov[2]! += w * d[0]! * d[2]!;
          cov[3]! += w * d[1]! * d[1]!;
          cov[4]! += w * d[1]! * d[2]!;
          cov[5]! += w * d[2]! * d[2]!;
        }
        const c = cov.map((v) => v / n) as Cluster['precision'];
        c[0] += MIN_SPREAD[0] ** 2;
        c[3] += MIN_SPREAD[1] ** 2;
        c[5] += MIN_SPREAD[2] ** 2;
        return cluster(mean, c);
      }),
    );
  }

  /** How orange-ish the cloud is relative to another: used to sanity check red vs orange. */
  meanOf(k: number): Reading {
    const [u, v, light] = this.clusters[k]!.mean;
    return { u, v, light };
  }
}

const GAIN_PRIOR = 0.6;

function diagonal(s: readonly [number, number, number]): Cluster['precision'] {
  return [s[0] ** 2, 0, 0, s[1] ** 2, 0, s[2] ** 2];
}

/** Typical spread, subtracted so that costs of a good fit are around zero. */
const REFERENCE_LOG_DET = 2 * Math.log(8) + Math.log(0.3);

function cluster(mean: Cluster['mean'], cov: Cluster['precision']): Cluster {
  const [a, b, c, d, e, f] = cov;
  const det = a * (d * f - e * e) - b * (b * f - c * e) + c * (b * e - c * d);
  return {
    mean,
    precision: [
      (d * f - e * e) / det,
      (c * e - b * f) / det,
      (b * e - c * d) / det,
      (a * f - c * c) / det,
      (b * c - a * e) / det,
      (a * d - b * b) / det,
    ],
    halfLogDet: Math.max(0, Math.log(det) / 2 - REFERENCE_LOG_DET),
  };
}
