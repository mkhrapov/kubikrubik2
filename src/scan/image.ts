/** RGBA pixels, laid out like the DOM's ImageData (which is assignable to this). */
export interface FrameImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface Point {
  x: number;
  y: number;
}
