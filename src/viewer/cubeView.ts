import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  AXIS_VECTORS,
  FACES,
  FACE_NORMALS,
  isRotation,
  stickerIndexAt,
  type Action,
  type Face,
  type Facelets,
} from '../cube';
import { findPiece, stickersOfSlot } from '../teach/pieces';

const CUBIE_SIZE = 0.96;
const STICKER_SIZE = 0.82;
const STICKER_OFFSET = CUBIE_SIZE / 2 + 0.004;
const CAMERA_DISTANCE = 9.6;
const FIELD_OF_VIEW = 35;
const ARROW_COLOR = 0xffffff;
const ROTATION_ARROW_COLOR = 0x7db2ff;
const DIMMED = new THREE.Color(0x23262d);

/** From which side the front of the cube is seen; left-hand moves are clearer from the left. */
export type ViewSide = 'right' | 'left';

/**
 * 3D cube made of 26 cubies with a colored sticker on each outer side.
 * The cubies never move permanently: a turn is animated by rotating the
 * affected cubies around a pivot, after which they snap back and every sticker
 * is recolored from the new state.
 */
export class CubeView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 100);
  private readonly controls: OrbitControls;
  private readonly cubeGroup = new THREE.Group();
  private readonly pivot = new THREE.Group();
  private readonly cubies: THREE.Mesh[] = [];
  private readonly stickers: THREE.MeshLambertMaterial[] = [];
  private readonly resizeObserver: ResizeObserver;
  private arrow: THREE.Group | undefined;
  private focus: readonly Face[][] = [];
  private queue: Promise<void> = Promise.resolve();
  private generation = 0;
  private cameraGoal: THREE.Vector3 | undefined;
  private side: ViewSide = 'right';
  private frame = 0;
  private stale = true;
  private disposed = false;

  constructor(
    private readonly container: HTMLElement,
    private facelets: Facelets,
    private readonly faceColors: Record<Face, string>,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const canvas = this.renderer.domElement;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '3D picture of the cube. Drag to look around it.');
    container.appendChild(canvas);

    this.camera.position.copy(cameraPosition('right'));
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.enableZoom = false;
    this.controls.enableDamping = true;
    this.controls.addEventListener('change', () => (this.stale = true));
    this.controls.addEventListener('start', () => (this.cameraGoal = undefined));

    // Mostly even light: red and orange must look different on every side.
    this.scene.add(new THREE.AmbientLight(0xffffff, 2.7));
    const key = new THREE.DirectionalLight(0xffffff, 0.55);
    key.position.set(2, 8, 7);
    this.scene.add(key);

    this.buildCubies();
    this.scene.add(this.cubeGroup, this.pivot);
    this.applyColors();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.loop();
  }

  private buildCubies(): void {
    const body = new THREE.MeshLambertMaterial({ color: 0x15171b });
    const box = new THREE.BoxGeometry(CUBIE_SIZE, CUBIE_SIZE, CUBIE_SIZE);
    const plane = new THREE.ShapeGeometry(roundedSquare(STICKER_SIZE, 0.11));
    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        for (let z = -1; z <= 1; z++) {
          if (x === 0 && y === 0 && z === 0) continue;
          const cubie = new THREE.Mesh(box, body);
          cubie.position.set(x, y, z);
          cubie.userData.home = new THREE.Vector3(x, y, z);
          for (const face of FACES) {
            const index = stickerIndexAt([x, y, z], face);
            if (index === undefined) continue;
            const material = new THREE.MeshLambertMaterial();
            const sticker = new THREE.Mesh(plane, material);
            const normal = new THREE.Vector3(...FACE_NORMALS[face]);
            sticker.position.copy(normal).multiplyScalar(STICKER_OFFSET);
            sticker.lookAt(normal.clone().multiplyScalar(2));
            cubie.add(sticker);
            this.stickers[index] = material;
          }
          this.cubies.push(cubie);
          this.cubeGroup.add(cubie);
        }
      }
    }
  }

  private applyColors(): void {
    const inFocus = new Set(
      this.focus.flatMap((piece) => stickersOfSlot(findPiece(this.facelets, piece).slot)),
    );
    this.facelets.forEach((face, i) => {
      const color = this.stickers[i]!.color.set(this.faceColors[face]);
      if (inFocus.size === 0 || inFocus.has(i)) return;
      // Centers stay recognizable: they tell where a piece belongs.
      color.lerp(DIMMED, i % 9 === 4 ? 0.12 : 0.62);
    });
    this.stale = true;
  }

  /** Shows a state at once, dropping any animation still waiting. */
  show(facelets: Facelets): void {
    this.generation++;
    this.facelets = facelets;
    this.applyColors();
  }

  /** Emphasizes some pieces, given by their colors, and dims the rest. Empty: everything normal. */
  setFocus(pieces: readonly Face[][]): void {
    this.focus = pieces;
    this.applyColors();
  }

  /** Swings the camera around so that this side of the cube is visible next to the front. */
  lookFrom(side: ViewSide): void {
    // Leaves the camera alone if the person has turned it but the side stays the same.
    if (side === this.side) return;
    this.side = side;
    this.cameraGoal = cameraPosition(side);
  }

  /** Draws an arrow for the turn that comes next. */
  showArrow(action: Action | undefined): void {
    this.arrow?.traverse((o) => {
      if (o instanceof THREE.Mesh) (o.geometry as THREE.BufferGeometry).dispose();
    });
    this.arrow?.removeFromParent();
    this.arrow = action && buildArrow(action, this.cameraGoal ?? this.camera.position);
    if (this.arrow) this.scene.add(this.arrow);
    this.stale = true;
  }

  /**
   * Animates a turn and then shows `after`. Calls queue up, so quick presses
   * play back in order.
   */
  animate(action: Action, after: Facelets, durationMs = 550): Promise<void> {
    const generation = this.generation;
    this.queue = this.queue.then(() =>
      generation === this.generation ? this.turn(action, after, durationMs, generation) : undefined,
    );
    return this.queue;
  }

  private turn(
    action: Action,
    after: Facelets,
    durationMs: number,
    generation: number,
  ): Promise<void> {
    const axis = new THREE.Vector3(
      ...(isRotation(action) ? AXIS_VECTORS[action.axis] : FACE_NORMALS[action.face]),
    );
    const moving = isRotation(action)
      ? this.cubies.slice()
      : this.cubies.filter((c) => (c.userData.home as THREE.Vector3).dot(axis) === 1);
    // Clockwise as seen from outside = negative rotation about the outward normal.
    const angle = -(Math.PI / 2) * (action.turns === 3 ? -1 : action.turns);
    const duration = durationMs * (action.turns === 2 ? 1.4 : 1);

    this.pivot.rotation.set(0, 0, 0);
    this.pivot.updateMatrixWorld();
    for (const c of moving) this.pivot.attach(c);

    return new Promise<void>((resolve) => {
      const start = performance.now();
      const tick = (now: number) => {
        const superseded = this.disposed || generation !== this.generation;
        const t = superseded ? 1 : Math.min(1, Math.max(0, now - start) / duration);
        const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        this.pivot.setRotationFromAxisAngle(axis, angle * eased);
        this.stale = true;
        if (t < 1) {
          scheduleFrame(tick);
          return;
        }
        for (const c of moving) {
          this.cubeGroup.attach(c);
          c.position.copy(c.userData.home as THREE.Vector3);
          c.rotation.set(0, 0, 0);
        }
        this.pivot.rotation.set(0, 0, 0);
        if (!superseded) {
          this.facelets = after;
          this.applyColors();
        }
        resolve();
      };
      scheduleFrame(tick);
    });
  }

  private resize(): void {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Keep the whole cube in view in narrow containers too.
    const half = Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2));
    this.camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half / Math.min(1, w / h)));
    this.camera.updateProjectionMatrix();
    this.stale = true;
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.frame = requestAnimationFrame(this.loop);
    if (this.cameraGoal) {
      const p = this.camera.position;
      p.lerp(this.cameraGoal, 0.14).setLength(CAMERA_DISTANCE);
      if (p.distanceTo(this.cameraGoal) < 0.02) this.cameraGoal = undefined;
      this.stale = true;
    }
    this.controls.update();
    if (!this.stale) return;
    this.stale = false;
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function cameraPosition(side: ViewSide): THREE.Vector3 {
  return new THREE.Vector3(side === 'right' ? 4 : -4, 4.3, 6.6).setLength(CAMERA_DISTANCE);
}

function roundedSquare(size: number, radius: number): THREE.Shape {
  const h = size / 2;
  const r = radius;
  const s = new THREE.Shape();
  s.moveTo(-h + r, -h);
  s.lineTo(h - r, -h).quadraticCurveTo(h, -h, h, -h + r);
  s.lineTo(h, h - r).quadraticCurveTo(h, h, h - r, h);
  s.lineTo(-h + r, h).quadraticCurveTo(-h, h, -h, h - r);
  s.lineTo(-h, -h + r).quadraticCurveTo(-h, -h, -h + r, -h);
  return s;
}

/** An arc around the layer that turns, on the side the camera is on, with a head at its end. */
function buildArrow(action: Action, camera: THREE.Vector3): THREE.Group {
  const whole = isRotation(action);
  const axis = new THREE.Vector3(
    ...(whole ? AXIS_VECTORS[action.axis] : FACE_NORMALS[action.face]),
  );
  const radius = whole ? 2.5 : 2.28;
  const middle = camera.clone().projectOnPlane(axis).normalize();
  const sweep = (action.turns === 2 ? 1.5 : 0.95) * (action.turns === 3 ? 1 : -1);
  const at = (t: number) =>
    middle
      .clone()
      .applyAxisAngle(axis, sweep * (t - 0.5) * (action.turns === 2 ? 1.5 : 1.25))
      .multiplyScalar(radius)
      .addScaledVector(axis, whole ? 0 : 1);
  const material = new THREE.MeshBasicMaterial({
    color: whole ? ROTATION_ARROW_COLOR : ARROW_COLOR,
  });
  const points = Array.from({ length: 24 }, (_, i) => at((i / 23) * 0.86));
  const group = new THREE.Group();
  group.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 40, 0.055, 8),
      material,
    ),
  );
  const headAt = (from: number, to: number) => {
    const a = at(from);
    const b = at(to);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.19, a.distanceTo(b), 20), material);
    head.position.copy(a).add(b).multiplyScalar(0.5);
    head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
    group.add(head);
  };
  headAt(0.84, 1);
  // A half turn gets a double head, like the "2" in its name.
  if (action.turns === 2) headAt(0.7, 0.85);
  return group;
}

/**
 * requestAnimationFrame is paused while the page is hidden, which would leave a
 * turn (and the UI waiting on it) stuck; fall back to a timer in that case.
 */
function scheduleFrame(cb: (now: number) => void): void {
  if (document.visibilityState === 'hidden') {
    setTimeout(() => cb(performance.now()), 16);
  } else {
    requestAnimationFrame(cb);
  }
}
