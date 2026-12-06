import { useState, useMemo, useRef, useEffect, useCallback, Suspense } from 'react';
import { Canvas, useFrame, extend } from '@react-three/fiber';
import {
  OrbitControls,
  Environment,
  PerspectiveCamera,
  shaderMaterial,
  Sparkles,
  useTexture
} from '@react-three/drei';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';
import { MathUtils } from 'three';
import * as random from 'maath/random';
import { GestureRecognizer, FilesetResolver, DrawingUtils } from "@mediapipe/tasks-vision";
import { formatMusicTime, useMusicPlayer } from './useMusicPlayer';
import { loadPhotoLibrary, savePhotoLibraryChanges, saveUploadedPhotos, type StoredPhoto } from './photoStorage';

// --- 动态生成照片列表 (top.png + 1.png 到 31.png) ---
const TOTAL_NUMBERED_PHOTOS = 7;
const PHOTO_ASSET_BASE = `${import.meta.env.BASE_URL}photos/`;
const bodyPhotoPaths = [
  `${PHOTO_ASSET_BASE}top.png`,
  ...Array.from({ length: TOTAL_NUMBERED_PHOTOS }, (_, i) => `${PHOTO_ASSET_BASE}${i + 1}.png`)
];

type MemoryPhoto = {
  id: string;
  name: string;
  src: string;
  kind: 'builtin' | 'uploaded';
};

const DEFAULT_MEMORY_PHOTOS: MemoryPhoto[] = [
  { id: 'builtin:top.png', name: 'top.png', src: bodyPhotoPaths[0], kind: 'builtin' },
  ...Array.from({ length: TOTAL_NUMBERED_PHOTOS }, (_, index) => ({
    id: `builtin:${index + 1}.png`,
    name: `${index + 1}.png`,
    src: bodyPhotoPaths[index + 1],
    kind: 'builtin' as const
  }))
];

type ThemeId = 'champagne' | 'rose' | 'frozen' | 'emerald' | 'celestial';
type QualityLevel = 'high' | 'medium' | 'low';
type SnowfallLevel = 'off' | 'light' | 'medium' | 'heavy';
type SceneState = 'TREE' | 'GATHERING' | 'SCATTERING' | 'NEBULA' | 'PHOTO_FOCUS';
type GestureState = 'NONE' | 'FIST' | 'OPEN_PALM';
type TrackingState = 'DISABLED' | 'ACQUIRING' | 'TRACKING' | 'TEMPORARILY_LOST' | 'LOST';
type SceneVisualState = 'CHAOS' | 'FORMED';
type Landmark = { x: number; y: number; z?: number };
type GestureDebugInfo = {
  gesture: string;
  tracking: string;
  handX: number;
  handY: number;
  yaw: number;
  pitch: number;
  yawVelocity: number;
  pitchVelocity: number;
  fps: number;
};
type ThemePalette = {
  id: ThemeId;
  name: string;
  foliage: string;
  accent: string;
  pearl: string;
  warm: string;
  swatches: [string, string, string, string];
  star: {
    baseColor: string;
    highlightColor: string;
    emissiveColor: string;
    emissiveIntensity: number;
  };
};

const THEMES: Record<ThemeId, ThemePalette> = {
  champagne: {
    id: 'champagne', name: 'Champagne Dream', foliage: '#E8C98E', accent: '#D8A7A0',
    pearl: '#FFF5E4', warm: '#FFD580', swatches: ['#E8C98E', '#D8A7A0', '#FFF5E4', '#FFD580'],
    star: { baseColor: '#E8C98E', highlightColor: '#FFF1C2', emissiveColor: '#D4AF37', emissiveIntensity: 0.2 }
  },
  rose: {
    id: 'rose', name: 'Rose Romance', foliage: '#E6B7B0', accent: '#F5C2D4',
    pearl: '#FFF0F5', warm: '#F2D4A0', swatches: ['#E6B7B0', '#F5C2D4', '#FFF0F5', '#F2D4A0'],
    star: { baseColor: '#E6B7B0', highlightColor: '#FFE3E8', emissiveColor: '#D89AA5', emissiveIntensity: 0.2 }
  },
  frozen: {
    id: 'frozen', name: 'Frozen Starlight', foliage: '#A8D8FF', accent: '#C7B8EA',
    pearl: '#F0F8FF', warm: '#C0CCD8', swatches: ['#A8D8FF', '#F0F8FF', '#C0CCD8', '#C7B8EA'],
    star: { baseColor: '#DDEEFF', highlightColor: '#FFFFFF', emissiveColor: '#A8D8FF', emissiveIntensity: 0.22 }
  },
  emerald: {
    id: 'emerald', name: 'Emerald Christmas', foliage: '#237B62', accent: '#E8C98E',
    pearl: '#FFF4DC', warm: '#104D3A', swatches: ['#237B62', '#E8C98E', '#104D3A', '#FFF4DC'],
    star: { baseColor: '#E8C98E', highlightColor: '#FFF4DC', emissiveColor: '#C9A94F', emissiveIntensity: 0.2 }
  },
  celestial: {
    id: 'celestial', name: 'Celestial Galaxy', foliage: '#9D8CDB', accent: '#526DAE',
    pearl: '#DCE6FF', warm: '#E8B8DE', swatches: ['#9D8CDB', '#526DAE', '#DCE6FF', '#E8B8DE'],
    star: { baseColor: '#C8B8F2', highlightColor: '#EEF0FF', emissiveColor: '#9D8CDB', emissiveIntensity: 0.21 }
  }
};

const CONFIG = {
  counts: {
    foliage: 10000,
    ornaments: 48,    // 拍立得照片数量
    elements: 48,     // 圣诞元素数量
    lights: 140       // 彩灯数量
  },
  tree: { height: 22, radius: 9 }, // 树体尺寸
  photos: { body: bodyPhotoPaths },
  physics: { gathering: 4.2, dispersion: 3.4, themeTransition: 0.45 },
  gestures: {
    confidence: 0.62,
    confirmFrames: 2,
    confirmMs: 95,
    trackingLostGraceMs: 350,
    handReacquireMs: 450,
    waveDeadZone: 0.002,
    maxHandDelta: 0.12,
    maxAngularVelocity: 3,
    yawDamping: 4.2,
    pitchDamping: 4.2,
    pitchLimit: MathUtils.degToRad(75),
    yawRadiansPerScreen: 4.5,
    pitchRadiansPerScreen: 1.7,
    gatherDurationMs: 900,
    scatterDurationMs: 700
  },
  snow: {
    counts: { light: 140, medium: 320, heavy: 620 },
    speed: { min: 0.45, max: 1.55 },
    sway: 0.75,
    focusDensity: 0.42,
    focusIntensity: 0.24
  }
};

class OneEuroFilter {
  private value: number | null = null;
  private derivative = 0;
  private lastTime = 0;

  constructor(private readonly minCutoff: number, private readonly beta: number, private readonly derivativeCutoff = 1) {}

  reset() {
    this.value = null;
    this.derivative = 0;
    this.lastTime = 0;
  }

  filter(input: number, time: number) {
    if (this.value === null || this.lastTime === 0) {
      this.value = input;
      this.lastTime = time;
      return input;
    }
    const delta = Math.max(1 / 120, time - this.lastTime);
    const rawDerivative = (input - this.value) / delta;
    const derivativeAlpha = this.alpha(this.derivativeCutoff, delta);
    this.derivative += derivativeAlpha * (rawDerivative - this.derivative);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.derivative);
    this.value += this.alpha(cutoff, delta) * (input - this.value);
    this.lastTime = time;
    return this.value;
  }

  private alpha(cutoff: number, delta: number) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / delta);
  }
}

const metricDistance = (points: Float32Array, first: number, second: number) => {
  const firstOffset = first * 3;
  const secondOffset = second * 3;
  const dx = points[firstOffset] - points[secondOffset];
  const dy = points[firstOffset + 1] - points[secondOffset + 1];
  const dz = points[firstOffset + 2] - points[secondOffset + 2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

const metricAngle = (points: Float32Array, first: number, joint: number, last: number) => {
  const firstOffset = first * 3;
  const jointOffset = joint * 3;
  const lastOffset = last * 3;
  const ax = points[firstOffset] - points[jointOffset];
  const ay = points[firstOffset + 1] - points[jointOffset + 1];
  const az = points[firstOffset + 2] - points[jointOffset + 2];
  const bx = points[lastOffset] - points[jointOffset];
  const by = points[lastOffset + 1] - points[jointOffset + 1];
  const bz = points[lastOffset + 2] - points[jointOffset + 2];
  const lengths = Math.hypot(ax, ay, az) * Math.hypot(bx, by, bz);
  if (!lengths) return 0;
  return Math.acos(MathUtils.clamp((ax * bx + ay * by + az * bz) / lengths, -1, 1)) * 180 / Math.PI;
};

const getHandMetrics = (landmarks: Landmark[], aspect: number, scratch: Float32Array) => {
  for (let index = 0; index < landmarks.length; index++) {
    const offset = index * 3;
    scratch[offset] = landmarks[index].x * aspect;
    scratch[offset + 1] = landmarks[index].y;
    scratch[offset + 2] = (landmarks[index].z ?? 0) * aspect;
  }
  const palmSize = Math.max(
    (metricDistance(scratch, 5, 17) + metricDistance(scratch, 0, 9) * 1.3) * 0.5,
    0.04
  );
  const palmX = (landmarks[0].x + landmarks[5].x + landmarks[9].x + landmarks[13].x + landmarks[17].x) / 5;
  const palmY = (landmarks[0].y + landmarks[5].y + landmarks[9].y + landmarks[13].y + landmarks[17].y) / 5;
  const fingerPaths = [
    { mcp: 5, pip: 6, dip: 7, tip: 8 },
    { mcp: 9, pip: 10, dip: 11, tip: 12 },
    { mcp: 13, pip: 14, dip: 15, tip: 16 },
    { mcp: 17, pip: 18, dip: 19, tip: 20 }
  ];
  let extendedFingers = 0;
  let curledFingers = 0;
  for (let index = 0; index < fingerPaths.length; index++) {
    const finger = fingerPaths[index];
    const segmentLength =
      metricDistance(scratch, finger.mcp, finger.pip) +
      metricDistance(scratch, finger.pip, finger.dip) +
      metricDistance(scratch, finger.dip, finger.tip);
    const reachRatio = metricDistance(scratch, finger.mcp, finger.tip) / Math.max(segmentLength, 0.001);
    const tipToPalm = metricDistance(scratch, finger.tip, 9) / palmSize;
    const pipAngle = metricAngle(scratch, finger.mcp, finger.pip, finger.dip);
    const extended = reachRatio > 0.74 && pipAngle > 132 && tipToPalm > 0.78;
    const curled = reachRatio < 0.68 || pipAngle < 132 || tipToPalm < 0.7;
    if (extended) extendedFingers++;
    if (curled) curledFingers++;
  }
  const thumbReach = metricDistance(scratch, 2, 4) /
    Math.max(metricDistance(scratch, 1, 2) + metricDistance(scratch, 2, 3) + metricDistance(scratch, 3, 4), 0.001);
  const thumbToPalm = metricDistance(scratch, 4, 9) / palmSize;
  const thumbExtended = thumbReach > 0.68 && thumbToPalm > 0.85 && metricAngle(scratch, 2, 3, 4) > 125;
  const fist = curledFingers >= 3 && (!thumbExtended || curledFingers === 4);
  const openPalm = extendedFingers >= 3;
  return { palmX, palmY, fist, openPalm, curledFingers, extendedFingers };
};

const QUALITY: Record<QualityLevel, { dpr: [number, number]; particles: number; ornaments: number; sparkles: number }> = {
  high: { dpr: [1, 1.25], particles: 1, ornaments: 1, sparkles: 300 },
  medium: { dpr: [0.85, 1], particles: 0.7, ornaments: 0.7, sparkles: 180 },
  low: { dpr: [0.7, 0.85], particles: 0.45, ornaments: 0.45, sparkles: 90 }
};

function readSetting<T>(key: string, fallback: T, isValid: (value: unknown) => value is T): T {
  try {
    const stored = localStorage.getItem(key);
    if (stored === null) return fallback;
    const parsed: unknown = JSON.parse(stored);
    return isValid(parsed) ? parsed : fallback;
  } catch (error) {
    console.warn(`Unable to read saved setting "${key}".`, error);
    return fallback;
  }
}

function useSavedSetting<T>(key: string, fallback: T, isValid: (value: unknown) => value is T) {
  const [value, setValue] = useState<T>(() => readSetting(key, fallback, isValid));
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.warn(`Unable to save setting "${key}".`, error);
    }
  }, [key, value]);
  return [value, setValue] as const;
}

const isThemeId = (value: unknown): value is ThemeId =>
  typeof value === 'string' && Object.hasOwn(THEMES, value);
const isQuality = (value: unknown): value is QualityLevel =>
  value === 'high' || value === 'medium' || value === 'low';
const isSnowfallLevel = (value: unknown): value is SnowfallLevel =>
  value === 'off' || value === 'light' || value === 'medium' || value === 'heavy';
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isSensitivity = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0.4 && value <= 4;
const isSnowSpeed = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0.25 && value <= 2.5;
const isSnowWind = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= -2 && value <= 2;

// --- Shader Material (Foliage) ---
const FoliageMaterial = shaderMaterial(
  { uTime: 0, uColor: new THREE.Color(THEMES.champagne.foliage), uProgress: 0, uDim: 1 },
  `uniform float uTime; uniform float uProgress; attribute vec3 aTargetPos; attribute float aRandom;
  varying float vMix; varying float vSeed;
  float cubicInOut(float t) { return t < 0.5 ? 4.0 * t * t * t : 0.5 * pow(2.0 * t - 2.0, 3.0) + 1.0; }
  void main() {
    float lag = aRandom * 0.24;
    float t = cubicInOut(clamp((uProgress - lag) / (1.0 - lag), 0.0, 1.0));
    float angle = (1.0 - t) * (1.2 + aRandom * 1.4);
    float c = cos(angle); float s = sin(angle);
    vec3 orbital = vec3(c * position.x - s * position.z, position.y, s * position.x + c * position.z);
    float breathing = sin(uTime * 0.65 + aRandom * 6.283) * 0.025;
    vec3 finalPos = mix(orbital, aTargetPos, t);
    finalPos += vec3(sin(uTime * 0.45 + aRandom * 19.0), cos(uTime * 0.38 + aRandom * 17.0), 0.0) * breathing;
    vec4 mvPosition = modelViewMatrix * vec4(finalPos, 1.0);
    gl_PointSize = (88.0 + 56.0 * aRandom) / -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
    vMix = t;
    vSeed = aRandom;
  }`,
  `uniform float uTime; uniform float uDim; uniform vec3 uColor; varying float vMix; varying float vSeed;
  void main() {
    float r = distance(gl_PointCoord, vec2(0.5)); if (r > 0.5) discard;
    float core = 1.0 - smoothstep(0.0, 0.5, r);
    float shimmer = 0.82 + 0.18 * sin(uTime + vSeed * 48.0);
    vec3 finalColor = uColor * mix(0.7, 1.32, vMix) * shimmer * uDim;
    gl_FragColor = vec4(finalColor, mix(0.5, 0.96, vMix) * core);
  }`
);
extend({ FoliageMaterial });

const SnowMaterial = shaderMaterial(
  { uTime: 0, uSpeed: 1, uWind: 0, uIntensity: 1, uDensity: 1 },
  `uniform float uTime; uniform float uSpeed; uniform float uWind;
  attribute float aSize; attribute float aAlpha; attribute float aPhase;
  varying float vAlpha; varying float vPhase;
  void main() {
    float fall = mod(uTime * uSpeed * (0.55 + aSize * 0.1) + aPhase * 50.0, 50.0);
    vec3 p = position;
    p.y = mod(position.y + 25.0 - fall, 50.0) - 25.0;
    p.x += sin(uTime * (0.38 + aPhase * 0.18) + aPhase * 18.0) * ${CONFIG.snow.sway.toFixed(2)}
      + uWind * (fall / 50.0) * 4.0;
    p.x = mod(p.x + 26.0, 52.0) - 26.0;
    p.z += cos(uTime * 0.31 + aPhase * 20.0) * 0.28;
    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = clamp(aSize * 34.0 / -mvPosition.z, 1.0, 4.5);
    gl_Position = projectionMatrix * mvPosition;
    vAlpha = aAlpha;
    vPhase = aPhase;
  }`,
  `uniform float uIntensity; uniform float uDensity; varying float vAlpha; varying float vPhase;
  void main() {
    if (vPhase > uDensity) discard;
    float r = distance(gl_PointCoord, vec2(0.5));
    float softEdge = 1.0 - smoothstep(0.12, 0.5, r);
    float center = 1.0 - smoothstep(0.0, 0.16, r);
    float alpha = (softEdge * 0.42 + center * 0.24) * vAlpha * uIntensity;
    gl_FragColor = vec4(vec3(0.84, 0.9, 0.98), alpha);
  }`
);
extend({ SnowMaterial });

const Snowfall = ({ level, speed, wind, quality, subdued }: {
  level: SnowfallLevel;
  speed: number;
  wind: number;
  quality: QualityLevel;
  subdued: boolean;
}) => {
  const materialRef = useRef<any>(null);
  const count = level === 'off' ? 0 : Math.floor(CONFIG.snow.counts[level] * QUALITY[quality].particles);
  const attributes = useMemo(() => {
    const positions = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 52;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 50;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 34;
      sizes[i] = 1.1 + Math.random() * 3;
      alphas[i] = 0.2 + Math.random() * 0.48;
      phases[i] = Math.random();
    }
    return { positions, sizes, alphas, phases };
  }, [count]);

  useFrame(({ clock }, delta) => {
    if (!materialRef.current) return;
    materialRef.current.uTime = clock.elapsedTime;
    materialRef.current.uSpeed = speed;
    materialRef.current.uWind = wind;
    materialRef.current.uIntensity = MathUtils.damp(
      materialRef.current.uIntensity,
      subdued ? CONFIG.snow.focusIntensity : 1,
      3,
      delta
    );
    materialRef.current.uDensity = MathUtils.damp(
      materialRef.current.uDensity,
      subdued ? CONFIG.snow.focusDensity : 1,
      3,
      delta
    );
  });

  if (count === 0) return null;
  return (
    <points frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[attributes.positions, 3]} />
        <bufferAttribute attach="attributes-aSize" args={[attributes.sizes, 1]} />
        <bufferAttribute attach="attributes-aAlpha" args={[attributes.alphas, 1]} />
        <bufferAttribute attach="attributes-aPhase" args={[attributes.phases, 1]} />
      </bufferGeometry>
      {/* @ts-ignore */}
      <snowMaterial ref={materialRef} transparent depthWrite={false} blending={THREE.NormalBlending} />
    </points>
  );
};

// --- Helper: Tree Shape ---
const getTreePosition = () => {
  const h = CONFIG.tree.height; const rBase = CONFIG.tree.radius;
  const y = (Math.random() * h) - (h / 2); const normalizedY = (y + (h/2)) / h;
  const currentRadius = rBase * (1 - normalizedY); const theta = Math.random() * Math.PI * 2;
  const r = Math.random() * currentRadius;
  return [r * Math.cos(theta), y, r * Math.sin(theta)];
};

// --- Component: Foliage ---
const Foliage = ({ state, theme, quality, focusActive }: { state: 'CHAOS' | 'FORMED'; theme: ThemePalette; quality: QualityLevel; focusActive: boolean }) => {
  const materialRef = useRef<any>(null);
  const currentColorRef = useRef(new THREE.Color(THEMES.champagne.foliage));
  const targetColor = useMemo(() => new THREE.Color(theme.foliage), [theme.foliage]);
  const { positions, targetPositions, randoms } = useMemo(() => {
    const count = Math.floor(CONFIG.counts.foliage * QUALITY[quality].particles);
    const positions = new Float32Array(count * 3); const targetPositions = new Float32Array(count * 3); const randoms = new Float32Array(count);
    const spherePoints = random.inSphere(new Float32Array(count * 3), { radius: 25 }) as Float32Array;
    for (let i = 0; i < count; i++) {
      positions[i*3] = spherePoints[i*3]; positions[i*3+1] = spherePoints[i*3+1]; positions[i*3+2] = spherePoints[i*3+2];
      const [tx, ty, tz] = getTreePosition();
      targetPositions[i*3] = tx; targetPositions[i*3+1] = ty; targetPositions[i*3+2] = tz;
      randoms[i] = Math.random();
    }
    return { positions, targetPositions, randoms };
  }, [quality]);
  useFrame((rootState, delta) => {
    if (materialRef.current) {
      materialRef.current.uTime = rootState.clock.elapsedTime;
      const targetProgress = state === 'FORMED' ? 1 : 0;
      materialRef.current.uProgress = MathUtils.damp(
        materialRef.current.uProgress,
        targetProgress,
        state === 'FORMED' ? CONFIG.physics.gathering : CONFIG.physics.dispersion,
        delta
      );
      currentColorRef.current.lerp(targetColor, 1 - Math.exp(-delta / CONFIG.physics.themeTransition));
      materialRef.current.uColor.copy(currentColorRef.current);
      materialRef.current.uDim = MathUtils.damp(materialRef.current.uDim, focusActive ? 0.3 : 1, 4, delta);
    }
  });
  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-aTargetPos" args={[targetPositions, 3]} />
        <bufferAttribute attach="attributes-aRandom" args={[randoms, 1]} />
      </bufferGeometry>
      {/* @ts-ignore */}
      <foliageMaterial ref={materialRef} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
};

// --- Component: Photo Ornaments (Double-Sided Polaroid) ---
const PhotoOrnaments = (props: {
  state: 'CHAOS' | 'FORMED';
  photos: MemoryPhoto[];
  deletingPhotoIds: ReadonlySet<string>;
  onSelectPhoto: (id: string) => void;
  quality: QualityLevel;
}) => props.photos.length > 0 ? <PhotoOrnamentsWithTextures {...props} /> : null;

const PhotoOrnamentsWithTextures = ({ state, photos, deletingPhotoIds, onSelectPhoto, quality }: {
  state: 'CHAOS' | 'FORMED';
  photos: MemoryPhoto[];
  deletingPhotoIds: ReadonlySet<string>;
  onSelectPhoto: (id: string) => void;
  quality: QualityLevel;
}) => {
  const photoSources = useMemo(() => photos.map(photo => photo.src), [photos]);
  const textures = useTexture(photoSources);
  const count = Math.max(12, Math.floor(CONFIG.counts.ornaments * QUALITY[quality].ornaments));
  const groupRef = useRef<THREE.Group>(null);
  const lookTargetRef = useRef(new THREE.Vector3());
  const previousAssignmentsRef = useRef<string[]>([]);
  const textureCacheRef = useRef(new Map<string, THREE.Texture>());

  const borderGeometry = useMemo(() => new THREE.PlaneGeometry(1.2, 1.5), []);
  const photoGeometry = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const photoIds = useMemo(() => photos.map(photo => photo.id), [photos]);
  const photoById = useMemo(() => new Map(photos.map(photo => [photo.id, photo])), [photos]);
  const assignedPhotos = useMemo(() => {
    const activeIds = new Set(photoIds);
    const assignments = new Array(count).fill('').map((_, index) => {
      const previousId = previousAssignmentsRef.current[index];
      return previousId && activeIds.has(previousId) ? previousId : photoIds[index % photoIds.length];
    });
    const assignmentCounts = new Map<string, number>();
    assignments.forEach(id => assignmentCounts.set(id, (assignmentCounts.get(id) ?? 0) + 1));

    photoIds.forEach(id => {
      if ((assignmentCounts.get(id) ?? 0) > 0) return;
      const donorIndex = assignments.findIndex(assignedId => (assignmentCounts.get(assignedId) ?? 0) > 1);
      if (donorIndex < 0) return;
      const previousId = assignments[donorIndex];
      assignmentCounts.set(previousId, (assignmentCounts.get(previousId) ?? 1) - 1);
      assignments[donorIndex] = id;
      assignmentCounts.set(id, 1);
    });

    previousAssignmentsRef.current = assignments;
    return assignments.map(id => photoById.get(id)).filter((photo): photo is MemoryPhoto => photo !== undefined);
  }, [count, photoById, photoIds]);

  const data = useMemo(() => {
    return new Array(count).fill(0).map(() => {
      const chaosPos = new THREE.Vector3((Math.random()-0.5)*44, (Math.random()-0.5)*44, (Math.random()-0.5)*44);
      const h = CONFIG.tree.height; const y = (Math.random() * h) - (h / 2);
      const rBase = CONFIG.tree.radius;
      const currentRadius = (rBase * (1 - (y + (h/2)) / h)) + 0.5;
      const theta = Math.random() * Math.PI * 2;
      const targetPos = new THREE.Vector3(currentRadius * Math.cos(theta), y, currentRadius * Math.sin(theta));

      const isBig = Math.random() < 0.1;
      const baseScale = isBig ? 1.45 : 0.62 + Math.random() * 0.38;
      const weight = 0.8 + Math.random() * 1.2;
      const borderColor = ['#F8F1E5', '#E8C98E', '#D8A7A0', '#FFF5E4'][Math.floor(Math.random() * 4)];

      const rotationSpeed = {
        x: (Math.random() - 0.5) * 1.0,
        y: (Math.random() - 0.5) * 1.0,
        z: (Math.random() - 0.5) * 1.0
      };
      const chaosRotation = new THREE.Euler(Math.random()*Math.PI, Math.random()*Math.PI, Math.random()*Math.PI);

      return {
        chaosPos, targetPos, scale: baseScale, weight,
        borderColor,
        currentPos: chaosPos.clone(),
        chaosRotation,
        rotationSpeed,
        wobbleOffset: Math.random() * 10,
        wobbleSpeed: 0.5 + Math.random() * 0.5,
        opacity: 1,
        assignedPhotoId: ''
      };
    });
  }, [count]);

  useEffect(() => {
    photoSources.forEach((source, index) => textureCacheRef.current.set(source, textures[index]));
    const activeSources = new Set(photoSources);
    textureCacheRef.current.forEach((texture, source) => {
      if (activeSources.has(source)) return;
      texture.dispose();
      useTexture.clear(source);
      textureCacheRef.current.delete(source);
    });
  }, [photoSources, textures]);

  useEffect(() => () => {
    textureCacheRef.current.forEach((texture, source) => {
      texture.dispose();
      useTexture.clear(source);
    });
    textureCacheRef.current.clear();
    borderGeometry.dispose();
    photoGeometry.dispose();
  }, [borderGeometry, photoGeometry]);

  useFrame((stateObj, delta) => {
    if (!groupRef.current) return;
    const isFormed = state === 'FORMED';
    const time = stateObj.clock.elapsedTime;

    groupRef.current.children.forEach((group, i) => {
      const objData = data[i];
      const photo = assignedPhotos[i];
      if (!photo) return;
      if (objData.assignedPhotoId !== photo.id) {
        objData.assignedPhotoId = photo.id;
        objData.opacity = 1;
      }
      objData.opacity = MathUtils.damp(objData.opacity, deletingPhotoIds.has(photo.id) ? 0 : 1, 12, delta);
      group.scale.setScalar(objData.scale * objData.opacity);
      const target = isFormed ? objData.targetPos : objData.chaosPos;
      objData.currentPos.lerp(target, 1 - Math.exp(-delta * (isFormed ? 3.2 : 2.6) * objData.weight));
      group.position.copy(objData.currentPos);
      group.children.forEach(child => {
        if (!(child instanceof THREE.Mesh)) return;
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.forEach(material => {
          material.opacity = objData.opacity;
        });
      });

      if (isFormed) {
         lookTargetRef.current.set(group.position.x * 2, group.position.y + 0.5, group.position.z * 2);
         group.lookAt(lookTargetRef.current);

         const wobbleX = Math.sin(time * objData.wobbleSpeed + objData.wobbleOffset) * 0.05;
         const wobbleZ = Math.cos(time * objData.wobbleSpeed * 0.8 + objData.wobbleOffset) * 0.05;
         group.rotation.x += wobbleX;
         group.rotation.z += wobbleZ;

      } else {
         group.rotation.x += delta * objData.rotationSpeed.x;
         group.rotation.y += delta * objData.rotationSpeed.y;
         group.rotation.z += delta * objData.rotationSpeed.z;
      }
    });
  });

  return (
    <group ref={groupRef}>
      {data.map((obj, i) => {
        const photo = assignedPhotos[i];
        if (!photo) return null;
        const texture = textures[photos.findIndex(item => item.id === photo.id)];
        const image = texture.image as { width?: number; height?: number } | undefined;
        const aspect = image?.width && image?.height ? image.width / image.height : 1;
        const photoScale = aspect >= 1 ? [1, 1 / aspect] : [aspect, 1];
        return (
        <group
          key={`${i}:${photo.id}`}
          scale={[obj.scale, obj.scale, obj.scale]}
          rotation={state === 'CHAOS' ? obj.chaosRotation : [0,0,0]}
          onClick={() => onSelectPhoto(photo.id)}
        >
          <mesh geometry={photoGeometry} position={[0, 0, 0.015]} scale={[photoScale[0], photoScale[1], 1]}>
            <meshStandardMaterial
              map={texture}
              roughness={0.5} metalness={0}
              emissive="#FFF5E4" emissiveMap={texture} emissiveIntensity={0.65}
              side={THREE.DoubleSide}
              transparent
              depthWrite={false}
            />
          </mesh>
          <mesh geometry={borderGeometry} position={[0, -0.15, -0.01]}>
            <meshStandardMaterial color={obj.borderColor} roughness={0.9} metalness={0} side={THREE.DoubleSide} transparent depthWrite={false} />
          </mesh>
        </group>
        );
      })}
    </group>
  );
};

// --- Component: Christmas Elements ---
const ChristmasElements = ({ state, theme, quality }: { state: 'CHAOS' | 'FORMED'; theme: ThemePalette; quality: QualityLevel }) => {
  const count = Math.floor(CONFIG.counts.elements * QUALITY[quality].particles);

  const boxGeometry = useMemo(() => new THREE.BoxGeometry(0.8, 0.8, 0.8), []);
  const sphereGeometry = useMemo(() => new THREE.SphereGeometry(0.5, 16, 16), []);
  const caneGeometry = useMemo(() => new THREE.CylinderGeometry(0.15, 0.15, 1.2, 8), []);

  const data = useMemo(() => {
    return new Array(count).fill(0).map(() => {
      const chaosPos = new THREE.Vector3((Math.random()-0.5)*38, (Math.random()-0.5)*38, (Math.random()-0.5)*38);
      const h = CONFIG.tree.height;
      const y = (Math.random() * h) - (h / 2);
      const rBase = CONFIG.tree.radius;
      const currentRadius = (rBase * (1 - (y + (h/2)) / h)) * 0.95;
      const theta = Math.random() * Math.PI * 2;

      const targetPos = new THREE.Vector3(currentRadius * Math.cos(theta), y, currentRadius * Math.sin(theta));

      const type = Math.floor(Math.random() * 3);
      let scale = 1;
      if (type === 0) scale = 0.8 + Math.random() * 0.4;
      else if (type === 1) scale = 0.6 + Math.random() * 0.4;
      else scale = 0.7 + Math.random() * 0.3;

      const rotationSpeed = { x: (Math.random()-0.5)*2.0, y: (Math.random()-0.5)*2.0, z: (Math.random()-0.5)*2.0 };
      const chaosRotation = new THREE.Euler(Math.random()*Math.PI, Math.random()*Math.PI, Math.random()*Math.PI);
      return {
        type,
        chaosPos,
        targetPos,
        paletteIndex: Math.floor(Math.random() * 4),
        scale,
        currentPos: chaosPos.clone(),
        chaosRotation,
        currentRotation: chaosRotation.clone(),
        rotationSpeed
      };
    });
  }, [boxGeometry, sphereGeometry, caneGeometry, count]);

  const batches = useMemo(() => [0, 1, 2].map(type => data.filter(item => item.type === type)), [data]);
  const instancedRefs = useRef<Array<THREE.InstancedMesh | null>>([]);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const geometries = [boxGeometry, sphereGeometry, caneGeometry];
  const currentColorsRef = useRef(THEMES.champagne.swatches.map(color => new THREE.Color(color)));
  const targetColors = useMemo(() => theme.swatches.map(color => new THREE.Color(color)), [theme]);

  useFrame((_, delta) => {
    const isFormed = state === 'FORMED';
    currentColorsRef.current.forEach((color, index) => {
      color.lerp(targetColors[index], 1 - Math.exp(-delta / CONFIG.physics.themeTransition));
    });
    batches.forEach((items, type) => {
      const mesh = instancedRefs.current[type];
      if (!mesh) return;
      items.forEach((objData, index) => {
        const target = isFormed ? objData.targetPos : objData.chaosPos;
        objData.currentPos.lerp(target, 1 - Math.exp(-delta * (isFormed ? 3.8 : 3.1)));
        objData.currentRotation.x += delta * objData.rotationSpeed.x;
        objData.currentRotation.y += delta * objData.rotationSpeed.y;
        objData.currentRotation.z += delta * objData.rotationSpeed.z;
        dummy.position.copy(objData.currentPos);
        dummy.rotation.copy(objData.currentRotation);
        dummy.scale.setScalar(objData.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        mesh.setColorAt(index, currentColorsRef.current[objData.paletteIndex]);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });
  });

  return (
    <>
      {batches.map((items, type) => (
        <instancedMesh
          key={type}
          ref={mesh => { instancedRefs.current[type] = mesh; }}
          args={[geometries[type], undefined, items.length]}
        >
          <meshStandardMaterial color="white" roughness={0.28} metalness={0.65} emissive="#27221B" emissiveIntensity={0.18} />
        </instancedMesh>
      ))}
    </>
  );
};

// --- Component: Fairy Lights ---
const FairyLights = ({ state, theme, quality, focusActive }: { state: 'CHAOS' | 'FORMED'; theme: ThemePalette; quality: QualityLevel; focusActive: boolean }) => {
  const count = Math.floor(CONFIG.counts.lights * QUALITY[quality].particles);
  const geometry = useMemo(() => new THREE.SphereGeometry(0.8, 8, 8), []);

  const data = useMemo(() => {
    return new Array(count).fill(0).map(() => {
      const chaosPos = new THREE.Vector3((Math.random()-0.5)*38, (Math.random()-0.5)*38, (Math.random()-0.5)*38);
      const h = CONFIG.tree.height; const y = (Math.random() * h) - (h / 2); const rBase = CONFIG.tree.radius;
      const currentRadius = (rBase * (1 - (y + (h/2)) / h)) + 0.3; const theta = Math.random() * Math.PI * 2;
      const targetPos = new THREE.Vector3(currentRadius * Math.cos(theta), y, currentRadius * Math.sin(theta));
      const colorIndex = Math.floor(Math.random() * 4);
      const speed = 2 + Math.random() * 3;
      return { chaosPos, targetPos, colorIndex, speed, currentPos: chaosPos.clone(), timeOffset: Math.random() * 100 };
    });
  }, [count]);

  const batches = useMemo(
    () => [0, 1, 2, 3].map(colorIndex => data.filter(item => item.colorIndex === colorIndex)),
    [data]
  );
  const instancedRefs = useRef<Array<THREE.InstancedMesh | null>>([]);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const currentColorsRef = useRef(THEMES.champagne.swatches.map(color => new THREE.Color(color)));
  const targetColors = useMemo(() => theme.swatches.map(color => new THREE.Color(color)), [theme]);

  useFrame((stateObj, delta) => {
    const isFormed = state === 'FORMED';
    const time = stateObj.clock.elapsedTime;
    currentColorsRef.current.forEach((color, index) => {
      color.lerp(targetColors[index], 1 - Math.exp(-delta / CONFIG.physics.themeTransition));
    });
    batches.forEach((items, batchIndex) => {
      const mesh = instancedRefs.current[batchIndex];
      if (!mesh) return;
      const material = mesh.material as THREE.MeshStandardMaterial;
      material.color.copy(currentColorsRef.current[batchIndex]);
      material.emissive.copy(currentColorsRef.current[batchIndex]);
      material.emissiveIntensity = (isFormed ? 1.1 : 0.12) * (focusActive ? 0.3 : 1);
      items.forEach((objData, index) => {
        const target = isFormed ? objData.targetPos : objData.chaosPos;
        objData.currentPos.lerp(target, 1 - Math.exp(-delta * (isFormed ? 4.2 : 3.5)));
        const intensity = (Math.sin(time * objData.speed + objData.timeOffset) + 1) / 2;
        const scale = isFormed ? 0.08 + intensity * 0.12 : 0.04;
        dummy.position.copy(objData.currentPos);
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    });
  });

  return (
    <>
      {batches.map((items, index) => (
        <instancedMesh
          key={index}
          ref={mesh => { instancedRefs.current[index] = mesh; }}
          args={[geometry, undefined, items.length]}
        >
          <meshStandardMaterial
            color={THEMES.champagne.swatches[index]}
            emissive={THEMES.champagne.swatches[index]}
            emissiveIntensity={0.15}
            toneMapped={false}
          />
        </instancedMesh>
      ))}
    </>
  );
};

// --- Component: Top Star (No Photo, Pure Gold 3D Star) ---
const TopStar = ({ state, theme, audioLevelRef }: {
  state: 'CHAOS' | 'FORMED';
  theme: ThemePalette;
  audioLevelRef: React.MutableRefObject<number>;
}) => {
  const groupRef = useRef<THREE.Group>(null);
  const glowRef = useRef<THREE.PointLight>(null);
  const pulseRef = useRef(0);
  const pulseAgeRef = useRef(2);
  const wasFormedRef = useRef(false);
  const cameraPosition = useMemo(() => new THREE.Vector3(), []);
  const starPosition = useMemo(() => new THREE.Vector3(), []);
  const facingDirection = useMemo(() => new THREE.Vector3(), []);
  const worldUp = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const outerRadius = 1.45;
  const innerRadius = outerRadius * 0.45;
  const targetFaceColors = useMemo(() => {
    const main = new THREE.Color(theme.star.baseColor);
    const highlight = new THREE.Color(theme.star.highlightColor);
    const emissive = new THREE.Color(theme.star.emissiveColor);
    return [
      main.clone(),
      highlight,
      main.clone().lerp(emissive, 0.48),
      main.clone().multiplyScalar(0.72),
      main.clone().lerp(highlight, 0.3)
    ];
  }, [theme.star]);
  const targetEmissiveColors = useMemo(() => {
    const emissive = new THREE.Color(theme.star.emissiveColor);
    const highlight = new THREE.Color(theme.star.highlightColor);
    return [
      emissive.clone(),
      highlight.clone().lerp(emissive, 0.35),
      emissive.clone().lerp(new THREE.Color(theme.star.baseColor), 0.2),
      emissive.clone().multiplyScalar(0.55),
      emissive.clone().lerp(highlight, 0.3)
    ];
  }, [theme.star]);
  const targetGlowColor = useMemo(() => new THREE.Color(theme.star.emissiveColor), [theme.star.emissiveColor]);
  const currentEmissiveIntensity = useRef(theme.star.emissiveIntensity);
  const facetEmissiveFactors = [1, 0.72, 0.64, 0.42, 0.8];

  const starGeometry = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    const positions: number[] = [];
    const materialGroups: number[] = [];
    const frontContour: THREE.Vector3[] = [];
    const backContour: THREE.Vector3[] = [];
    const pointCount = 10;
    const frontCenter = new THREE.Vector3(0, 0, outerRadius * 0.28);
    const backCenter = new THREE.Vector3(0, 0, -outerRadius * 0.28);
    const frontFacetMaterials = [1, 0, 2, 0, 4, 0, 1, 0, 2, 0];

    for (let index = 0; index < pointCount; index++) {
      const radius = index % 2 === 0 ? outerRadius : innerRadius;
      const angle = Math.PI / 2 + index * Math.PI / 5;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      const boundary = new THREE.Vector3(x, y, 0);
      frontContour.push(boundary);
      backContour.push(boundary.clone());
    }

    const addTriangle = (first: THREE.Vector3, second: THREE.Vector3, third: THREE.Vector3, materialIndex: number) => {
      positions.push(
        first.x, first.y, first.z,
        second.x, second.y, second.z,
        third.x, third.y, third.z
      );
      materialGroups.push(materialIndex);
    };

    for (let index = 0; index < pointCount; index++) {
      const next = (index + 1) % pointCount;
      addTriangle(frontCenter, frontContour[index], frontContour[next], frontFacetMaterials[index]);
      addTriangle(backCenter, backContour[next], backContour[index], index % 2 === 0 ? 3 : 2);
    }

    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    let vertexStart = 0;
    for (const materialIndex of materialGroups) {
      geometry.addGroup(vertexStart, 3, materialIndex);
      vertexStart += 3;
    }
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }, []);
  const baseY = CONFIG.tree.height / 2 - (starGeometry.boundingBox?.min.y ?? -outerRadius);

  const starMaterials = useMemo(() => {
    const materials = [
      new THREE.MeshPhysicalMaterial({ color: '#E8C98E', emissive: '#E8C98E', emissiveIntensity: 0.18, metalness: 0.75, roughness: 0.28, clearcoat: 0.35, clearcoatRoughness: 0.24, flatShading: true }),
      new THREE.MeshPhysicalMaterial({ color: '#FFF1C2', emissive: '#FFF1C2', emissiveIntensity: 0.18, metalness: 0.68, roughness: 0.26, clearcoat: 0.42, clearcoatRoughness: 0.18, flatShading: true }),
      new THREE.MeshPhysicalMaterial({ color: '#D4AF37', emissive: '#D4AF37', emissiveIntensity: 0.18, metalness: 0.75, roughness: 0.29, clearcoat: 0.3, clearcoatRoughness: 0.26, flatShading: true }),
      new THREE.MeshPhysicalMaterial({ color: '#A67C32', emissive: '#A67C32', emissiveIntensity: 0.18, metalness: 0.7, roughness: 0.32, clearcoat: 0.22, clearcoatRoughness: 0.3, flatShading: true }),
      new THREE.MeshPhysicalMaterial({ color: '#E8C98E', emissive: '#E8C98E', emissiveIntensity: 0.18, metalness: 0.72, roughness: 0.27, clearcoat: 0.34, clearcoatRoughness: 0.22, flatShading: true })
    ];
    return materials;
  }, []);

  useFrame((stateObj, delta) => {
    if (groupRef.current) {
      if (state === 'FORMED' && !wasFormedRef.current) pulseAgeRef.current = 0;
      wasFormedRef.current = state === 'FORMED';
      pulseAgeRef.current += delta;
      pulseRef.current = pulseAgeRef.current < 1.1 ? Math.exp(-pulseAgeRef.current * 3.2) : 0;

      stateObj.camera.getWorldPosition(cameraPosition);
      groupRef.current.getWorldPosition(starPosition);
      facingDirection.set(cameraPosition.x - starPosition.x, 0, cameraPosition.z - starPosition.z);
      if (facingDirection.lengthSq() > 0.0001) {
        facingDirection.normalize();
        const yaw = Math.atan2(facingDirection.x, facingDirection.z);
        groupRef.current.quaternion.setFromAxisAngle(worldUp, yaw);
      }

      const targetScale = state === 'FORMED' ? 1 : 0;
      groupRef.current.scale.setScalar(MathUtils.damp(groupRef.current.scale.x, targetScale, 3, delta));

      const colorBlend = 1 - Math.exp(-delta / CONFIG.physics.themeTransition);
      currentEmissiveIntensity.current += (theme.star.emissiveIntensity - currentEmissiveIntensity.current) * colorBlend;
      starMaterials.forEach((material, index) => {
        material.color.lerp(targetFaceColors[index], colorBlend);
        material.emissive.lerp(targetEmissiveColors[index], colorBlend);
        material.emissiveIntensity = currentEmissiveIntensity.current * facetEmissiveFactors[index];
      });
      starMaterials[0].emissiveIntensity += pulseRef.current * 0.14 + (Math.sin(stateObj.clock.elapsedTime * 1.4) + 1) * 0.018 + audioLevelRef.current * 0.04;
      if (glowRef.current) glowRef.current.color.lerp(targetGlowColor, colorBlend);
      if (glowRef.current) glowRef.current.intensity = 0.38 + pulseRef.current * 0.8 + audioLevelRef.current * 0.24;
    }
  });

  return (
    <group ref={groupRef} position={[0, baseY, 0]}>
      <mesh geometry={starGeometry} material={starMaterials} frustumCulled={false}>
        <pointLight ref={glowRef} color="#D4AF37" intensity={0.48} distance={12} />
      </mesh>
    </group>
  );
};

const SpiralLight = ({ theme, state, audioLevelRef, focusActive }: {
  theme: ThemePalette;
  state: 'CHAOS' | 'FORMED';
  audioLevelRef: React.MutableRefObject<number>;
  focusActive: boolean;
}) => {
  const groupRef = useRef<THREE.Group>(null);
  const materialRef = useRef<THREE.MeshBasicMaterial>(null);
  const targetColor = useMemo(() => new THREE.Color(theme.accent), [theme.accent]);
  const geometry = useMemo(() => {
    const points: THREE.Vector3[] = [];
    const steps = 520;
    for (let i = 0; i <= steps; i++) {
      const progress = i / steps;
      const angle = progress * Math.PI * 10;
      const radius = CONFIG.tree.radius * (1 - progress) * 0.84 + 0.18;
      points.push(new THREE.Vector3(Math.cos(angle) * radius, (progress - 0.5) * CONFIG.tree.height, Math.sin(angle) * radius));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), steps, 0.035, 5, false);
  }, []);

  useFrame((stateObj, delta) => {
    if (groupRef.current) groupRef.current.rotation.y = stateObj.clock.elapsedTime * 0.035;
    if (materialRef.current) {
      materialRef.current.color.lerp(targetColor, 1 - Math.exp(-delta / CONFIG.physics.themeTransition));
      materialRef.current.opacity = MathUtils.damp(
        materialRef.current.opacity,
        ((state === 'FORMED' ? 0.5 : 0.13) + audioLevelRef.current * 0.055) * (focusActive ? 0.3 : 1),
        1.1,
        delta
      );
    }
  });

  return (
    <group ref={groupRef}>
      <mesh geometry={geometry}>
        <meshBasicMaterial ref={materialRef} color={theme.accent} transparent opacity={0.16} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
    </group>
  );
};

// --- Main Scene Experience ---
const Experience = ({ sceneState, sceneModeRef, manualOrbitRef, yawVelocityRef, pitchVelocityRef, debugInfoRef, photos, deletingPhotoIds, onSelectPhoto, theme, quality, resetSignal, audioLevelRef, focusActive, pauseOrbit, snowfall, snowSpeed, snowWind }: {
  sceneState: SceneVisualState;
  sceneModeRef: React.MutableRefObject<SceneState>;
  manualOrbitRef: React.MutableRefObject<boolean>;
  yawVelocityRef: React.MutableRefObject<number>;
  pitchVelocityRef: React.MutableRefObject<number>;
  debugInfoRef: React.MutableRefObject<GestureDebugInfo>;
  photos: MemoryPhoto[];
  deletingPhotoIds: ReadonlySet<string>;
  onSelectPhoto: (id: string) => void;
  theme: ThemePalette;
  quality: QualityLevel;
  resetSignal: number;
  audioLevelRef: React.MutableRefObject<number>;
  focusActive: boolean;
  pauseOrbit: boolean;
  snowfall: SnowfallLevel;
  snowSpeed: number;
  snowWind: number;
}) => {
  const controlsRef = useRef<any>(null);
  useEffect(() => {
    controlsRef.current?.reset();
  }, [resetSignal]);
  useFrame((_, delta) => {
    if (controlsRef.current && !pauseOrbit) {
      const currentYaw = controlsRef.current.getAzimuthalAngle();
      const currentPolar = controlsRef.current.getPolarAngle();
      debugInfoRef.current.yaw = currentYaw;
      debugInfoRef.current.pitch = Math.PI / 2 - currentPolar;
      debugInfoRef.current.yawVelocity = yawVelocityRef.current;
      debugInfoRef.current.pitchVelocity = pitchVelocityRef.current;
      if (!focusActive && !manualOrbitRef.current) {
        if (sceneModeRef.current === 'NEBULA') {
          controlsRef.current.setAzimuthalAngle(currentYaw + yawVelocityRef.current * delta);
          const polar = controlsRef.current.getPolarAngle();
          controlsRef.current.setPolarAngle(MathUtils.clamp(
            polar - pitchVelocityRef.current * delta,
            Math.PI / 2 - CONFIG.gestures.pitchLimit,
            Math.PI / 2 + CONFIG.gestures.pitchLimit
          ));
          yawVelocityRef.current *= Math.exp(-CONFIG.gestures.yawDamping * delta);
          pitchVelocityRef.current *= Math.exp(-CONFIG.gestures.pitchDamping * delta);
        } else if (sceneModeRef.current === 'TREE') {
          controlsRef.current.setAzimuthalAngle(currentYaw + delta * 0.035);
          yawVelocityRef.current = 0;
          pitchVelocityRef.current = 0;
        } else {
          yawVelocityRef.current *= Math.exp(-CONFIG.gestures.yawDamping * delta);
          pitchVelocityRef.current *= Math.exp(-CONFIG.gestures.pitchDamping * delta);
        }
      } else {
        yawVelocityRef.current = 0;
        pitchVelocityRef.current = 0;
      }
    }
  });

  return (
    <>
      <PerspectiveCamera makeDefault position={[0, 8, 60]} fov={45} />
      <OrbitControls
        ref={controlsRef}
        enabled={!pauseOrbit}
        enablePan={false}
        enableZoom
        enableDamping
        dampingFactor={0.07}
        minDistance={30}
        maxDistance={120}
        autoRotate={false}
        minPolarAngle={Math.PI / 2 - CONFIG.gestures.pitchLimit}
        maxPolarAngle={Math.PI / 2 + CONFIG.gestures.pitchLimit}
        onStart={() => {
          manualOrbitRef.current = true;
          yawVelocityRef.current = 0;
          pitchVelocityRef.current = 0;
        }}
        onEnd={() => {
          manualOrbitRef.current = false;
          yawVelocityRef.current = 0;
          pitchVelocityRef.current = 0;
        }}
      />

      <color attach="background" args={['#000000']} />
      <Environment preset="night" background={false} />
      <Snowfall level={snowfall} speed={snowSpeed} wind={snowWind} quality={quality} subdued={focusActive} />

      <ambientLight intensity={0.22} color={theme.warm} />
      <pointLight position={[30, 30, 30]} intensity={42} color={theme.warm} />
      <pointLight position={[-30, 10, -30]} intensity={24} color={theme.accent} />
      <pointLight position={[0, -20, 10]} intensity={16} color={theme.pearl} />

      <group position={[0, -6, 0]}>
        <Foliage state={sceneState} theme={theme} quality={quality} focusActive={focusActive} />
        <Suspense fallback={null}>
         <PhotoOrnaments
           state={sceneState}
           photos={photos}
           deletingPhotoIds={deletingPhotoIds}
           onSelectPhoto={onSelectPhoto}
           quality={quality}
         />
           <ChristmasElements state={sceneState} theme={theme} quality={quality} />
           <FairyLights state={sceneState} theme={theme} quality={quality} focusActive={focusActive} />
           <TopStar state={sceneState} theme={theme} audioLevelRef={audioLevelRef} />
        </Suspense>
        <SpiralLight theme={theme} state={sceneState} audioLevelRef={audioLevelRef} focusActive={focusActive} />
        <Sparkles count={QUALITY[quality].sparkles} scale={38} size={3.5} speed={0.16} opacity={focusActive ? 0.08 : 0.28} color={theme.pearl} />
      </group>

      <EffectComposer multisampling={0}>
        <Bloom luminanceThreshold={0.9} luminanceSmoothing={0.06} intensity={quality === 'low' ? 0.45 : 0.75} radius={0.42} mipmapBlur />
        <Vignette eskil={false} offset={0.2} darkness={0.85} />
      </EffectComposer>
    </>
  );
};

// --- Gesture Controller ---
const GestureController = ({ enabled, previewVisible, onGesture, onRotationDelta, onStatus, onGestureState, onTrackingState, sceneStateRef, debugInfoRef, debugMode, interactionsPaused, photoFocused }: {
  enabled: boolean;
  previewVisible: boolean;
  onGesture: (gesture: 'FIST' | 'OPEN_PALM') => void;
  onRotationDelta: (deltaX: number, deltaY: number, deltaTime: number) => void;
  onStatus: (status: string) => void;
  onGestureState: (state: GestureState) => void;
  onTrackingState: (state: TrackingState) => void;
  sceneStateRef: React.MutableRefObject<SceneState>;
  debugInfoRef: React.MutableRefObject<GestureDebugInfo>;
  debugMode: boolean;
  interactionsPaused: boolean;
  photoFocused: boolean;
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const debugModeRef = useRef(debugMode);
  const pausedRef = useRef(interactionsPaused);
  const photoFocusedRef = useRef(photoFocused);

  useEffect(() => { debugModeRef.current = debugMode; }, [debugMode]);
  useEffect(() => { pausedRef.current = interactionsPaused; }, [interactionsPaused]);
  useEffect(() => { photoFocusedRef.current = photoFocused; }, [photoFocused]);
  useEffect(() => {
    if (interactionsPaused) {
      onGestureState('NONE');
    } else if (!enabled) {
      onGestureState('NONE');
      onTrackingState('DISABLED');
    }
  }, [enabled, interactionsPaused, onGestureState, onTrackingState]);

  useEffect(() => {
    let gestureRecognizer: GestureRecognizer;
    let requestRef = 0;
    let stream: MediaStream | null = null;
    let active = true;
    let previousVideoTime = -1;
    let previousPalmX: number | null = null;
    let previousPalmY: number | null = null;
    let previousPalmTime = 0;
    let previousHandDetected = false;
    let hasTrackedHand = false;
    let trackingLostAt = 0;
    let candidateGesture: 'NONE' | 'FIST' | 'OPEN_PALM' = 'NONE';
    let candidateSince = 0;
    let candidateFrames = 0;
    let confirmedGesture: 'NONE' | 'FIST' | 'OPEN_PALM' = 'NONE';
    let lastGestureState: GestureState = 'NONE';
    let lastTrackingState: TrackingState = 'DISABLED';
    let wasPaused = false;
    let fpsFrames = 0;
    let fpsWindowStart = performance.now();
    const palmXFilter = new OneEuroFilter(1.8, 0.065);
    const palmYFilter = new OneEuroFilter(1.8, 0.065);
    const metricsScratch = new Float32Array(21 * 3);
    const setGestureState = (state: GestureState) => {
      if (state === lastGestureState) return;
      lastGestureState = state;
      debugInfoRef.current.gesture = state;
      onGestureState(state);
    };
    const setTrackingState = (state: TrackingState) => {
      if (state === lastTrackingState) return;
      lastTrackingState = state;
      debugInfoRef.current.tracking = state;
      onTrackingState(state);
    };
    const resetPositionTracking = () => {
      previousPalmX = null;
      previousPalmY = null;
      previousPalmTime = 0;
      palmXFilter.reset();
      palmYFilter.reset();
    };
    const resetGestureCandidate = () => {
      candidateGesture = 'NONE';
      candidateSince = 0;
      candidateFrames = 0;
    };
    const classifyPosture = (landmarks: Landmark[], aspect: number, modelName: string, modelScore: number) => {
      const metrics = getHandMetrics(landmarks, aspect, metricsScratch);
      if (metrics.fist && metrics.extendedFingers <= 1) return 'FIST' as const;
      if (metrics.openPalm) return 'OPEN_PALM' as const;
      if (modelScore >= CONFIG.gestures.confidence) {
        if (modelName === 'Closed_Fist' && metrics.curledFingers >= 2 && metrics.extendedFingers <= 2) return 'FIST' as const;
        if (modelName === 'Open_Palm' && metrics.extendedFingers >= 2 && metrics.curledFingers <= 1) return 'OPEN_PALM' as const;
      }
      return 'NONE' as const;
    };

    if (!enabled) {
      onStatus('CAMERA OFF');
      onGestureState('NONE');
      onTrackingState('DISABLED');
      return;
    }

    const setup = async () => {
      setTrackingState('ACQUIRING');
      onStatus('DOWNLOADING AI...');
      try {
        const vision = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm');
        gestureRecognizer = await GestureRecognizer.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
              delegate: 'GPU'
            },
            runningMode: 'VIDEO',
            numHands: 1
        });
        if (!active) {
            gestureRecognizer.close();
            return;
        }
        onStatus('REQUESTING CAMERA...');
        if (!navigator.mediaDevices?.getUserMedia) {
            onStatus('ERROR: CAMERA NOT AVAILABLE');
            setTrackingState('LOST');
            return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } }
        });
        if (!active || !videoRef.current) {
            stream.getTracks().forEach(track => track.stop());
            return;
        }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        onStatus('AI READY: SHOW HAND');
        setTrackingState('ACQUIRING');
        predictWebcam();
      } catch (error: unknown) {
        onStatus(`ERROR: ${error instanceof Error ? error.message : 'MODEL FAILED'}`);
        setTrackingState('LOST');
      }
    };

    const predictWebcam = () => {
      if (gestureRecognizer && videoRef.current && canvasRef.current) {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (pausedRef.current) {
            if (!wasPaused) {
              wasPaused = true;
              previousHandDetected = false;
              resetPositionTracking();
              resetGestureCandidate();
              setGestureState('NONE');
            }
            previousVideoTime = video.currentTime;
        } else if (video.videoWidth > 0 && video.currentTime !== previousVideoTime) {
            wasPaused = false;
            previousVideoTime = video.currentTime;
            const now = performance.now();
            const time = now / 1000;
            fpsFrames++;
            if (now - fpsWindowStart >= 500) {
              debugInfoRef.current.fps = fpsFrames * 1000 / (now - fpsWindowStart);
              fpsFrames = 0;
              fpsWindowStart = now;
            }
            const results = gestureRecognizer.recognizeForVideo(video, now);
            const detected = results.landmarks.length > 0;
            const wasDetected = previousHandDetected;
            previousHandDetected = detected;

            const context = canvas.getContext('2d');
            if (context && debugModeRef.current) {
              if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
              }
              context.clearRect(0, 0, canvas.width, canvas.height);
              for (const hand of results.landmarks) {
                const drawingUtils = new DrawingUtils(context);
                drawingUtils.drawConnectors(hand, GestureRecognizer.HAND_CONNECTIONS, { color: '#FFD700', lineWidth: 2 });
                drawingUtils.drawLandmarks(hand, { color: '#FF0000', lineWidth: 1 });
              }
            } else if (context) {
              context.clearRect(0, 0, canvas.width, canvas.height);
            }

            if (!detected) {
              resetPositionTracking();
              resetGestureCandidate();
              if (wasDetected) trackingLostAt = now;
              if (trackingLostAt && now - trackingLostAt < CONFIG.gestures.trackingLostGraceMs) {
                setTrackingState('TEMPORARILY_LOST');
                setGestureState(confirmedGesture);
              } else if (hasTrackedHand) {
                setTrackingState('LOST');
                setGestureState(confirmedGesture);
              } else {
                setTrackingState('ACQUIRING');
                setGestureState('NONE');
              }
            } else {
              hasTrackedHand = true;
              trackingLostAt = 0;
              setTrackingState('TRACKING');
              const landmarks = results.landmarks[0] as Landmark[];
              const aspect = video.videoWidth / video.videoHeight;
              const metrics = getHandMetrics(landmarks, aspect, metricsScratch);
              debugInfoRef.current.handX = 1 - metrics.palmX;
              debugInfoRef.current.handY = metrics.palmY;
              if (photoFocusedRef.current) {
                resetGestureCandidate();
                setGestureState('NONE');
              } else {
                const modelGesture = results.gestures[0]?.[0];
                const posture = classifyPosture(
                  landmarks,
                  aspect,
                  modelGesture?.categoryName ?? '',
                  modelGesture?.score ?? 0
                );
                if (posture === 'NONE') {
                  candidateGesture = 'NONE';
                  candidateSince = 0;
                  candidateFrames = 0;
                } else if (posture !== candidateGesture) {
                  candidateGesture = posture;
                  candidateSince = now;
                  candidateFrames = 1;
                } else {
                  candidateFrames++;
                }
                if (candidateGesture !== 'NONE' &&
                    candidateFrames >= CONFIG.gestures.confirmFrames &&
                    now - candidateSince >= CONFIG.gestures.confirmMs &&
                    candidateGesture !== confirmedGesture) {
                  confirmedGesture = candidateGesture;
                  if (confirmedGesture === 'FIST') {
                    setGestureState('FIST');
                    if (sceneStateRef.current === 'NEBULA') onGesture('FIST');
                  } else if (confirmedGesture === 'OPEN_PALM') {
                    setGestureState('OPEN_PALM');
                    if (sceneStateRef.current === 'TREE') onGesture('OPEN_PALM');
                  } else {
                    setGestureState('NONE');
                  }
                }

                const palmX = 1 - metrics.palmX;
                const filteredPalmX = palmXFilter.filter(palmX, time);
                const filteredPalmY = palmYFilter.filter(metrics.palmY, time);
                const gap = previousPalmTime ? now - previousPalmTime : 0;
                const trackingReset = previousPalmX === null || gap > CONFIG.gestures.handReacquireMs;
                if (trackingReset) {
                  previousPalmX = filteredPalmX;
                  previousPalmY = filteredPalmY;
                  previousPalmTime = now;
                } else {
                  const deltaX = filteredPalmX - (previousPalmX ?? filteredPalmX);
                  const deltaY = filteredPalmY - (previousPalmY ?? filteredPalmY);
                  if (posture === 'OPEN_PALM' &&
                      confirmedGesture === 'OPEN_PALM' &&
                      sceneStateRef.current === 'NEBULA' &&
                      Math.abs(deltaX) <= CONFIG.gestures.maxHandDelta &&
                      Math.abs(deltaY) <= CONFIG.gestures.maxHandDelta) {
                    onRotationDelta(
                      Math.abs(deltaX) > CONFIG.gestures.waveDeadZone ? deltaX : 0,
                      Math.abs(deltaY) > CONFIG.gestures.waveDeadZone ? deltaY : 0,
                      gap
                    );
                  }
                  previousPalmY = filteredPalmY;
                  previousPalmX = filteredPalmX;
                  previousPalmTime = now;
                }
              }
            }
        }
        if (active) requestRef = requestAnimationFrame(predictWebcam);
      }
    };

    setup();
    return () => {
      active = false;
      cancelAnimationFrame(requestRef);
      stream?.getTracks().forEach(track => track.stop());
      if (videoRef.current) videoRef.current.srcObject = null;
      gestureRecognizer?.close();
    };
  }, [enabled, onGesture, onRotationDelta, onStatus, onGestureState, onTrackingState, sceneStateRef, debugInfoRef]);

  return (
    <>
      <video ref={videoRef} className={`camera-feed ${enabled && previewVisible ? 'camera-feed-visible' : ''}`} playsInline muted autoPlay />
      <canvas ref={canvasRef} className={`camera-overlay ${enabled && previewVisible && debugMode ? 'camera-overlay-visible' : ''}`} />
    </>
  );
};

// --- App Entry ---
export default function GrandTreeApp() {
  const [sceneState, setSceneState] = useState<SceneVisualState>('CHAOS');
  const [sceneMode, setSceneMode] = useState<SceneState>('TREE');
  const sceneModeRef = useRef<SceneState>('TREE');
  const sceneTransitionTimerRef = useRef<number | null>(null);
  const previousSceneModeRef = useRef<SceneState>('TREE');
  const [aiStatus, setAiStatus] = useState("CAMERA OFF");
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [cameraPreview, setCameraPreview] = useSavedSetting('magic-tree-camera-preview', true, isBoolean);
  const [showLandmarks, setShowLandmarks] = useState(false);
  const [photos, setPhotos] = useState<MemoryPhoto[]>([]);
  const [deletedBuiltinIds, setDeletedBuiltinIds] = useState<string[]>([]);
  const [photoLibraryReady, setPhotoLibraryReady] = useState(false);
  const [photoLibraryError, setPhotoLibraryError] = useState<string | null>(null);
  const [photoMutationBusy, setPhotoMutationBusy] = useState(false);
  const [selectedPhoto, setSelectedPhoto] = useState<string | null>(null);
  const [gestureState, setGestureState] = useState<GestureState>('NONE');
  const [trackingState, setTrackingState] = useState<TrackingState>('DISABLED');
  const [themeId, setThemeId] = useSavedSetting('magic-tree-theme', 'champagne' as ThemeId, isThemeId);
  const [quality, setQuality] = useSavedSetting('magic-tree-quality', 'high' as QualityLevel, isQuality);
  const [snowfall, setSnowfall] = useSavedSetting('magic-tree-snowfall', 'light' as SnowfallLevel, isSnowfallLevel);
  const [snowSpeed, setSnowSpeed] = useSavedSetting('magic-tree-snow-speed', 1, isSnowSpeed);
  const [snowWind, setSnowWind] = useSavedSetting('magic-tree-snow-wind', 0, isSnowWind);
  const [rotationSensitivity, setRotationSensitivity] = useSavedSetting('magic-tree-rotation-sensitivity', 1.5, isSensitivity);
  const [panelOpen, setPanelOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [uiVisible, setUiVisible] = useState(true);
  const [introComplete, setIntroComplete] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [galleryMode, setGalleryMode] = useState<'grid' | 'slideshow'>('grid');
  const [galleryEditing, setGalleryEditing] = useState(false);
  const [selectedMemoryIds, setSelectedMemoryIds] = useState<Set<string>>(() => new Set());
  const [deletingPhotoIds, setDeletingPhotoIds] = useState<Set<string>>(() => new Set());
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [slideshowPlaying, setSlideshowPlaying] = useState(false);
  const [slideshowLoop, setSlideshowLoop] = useState(true);
  const yawVelocityRef = useRef(0);
  const pitchVelocityRef = useRef(0);
  const manualOrbitRef = useRef(false);
  const debugInfoRef = useRef<GestureDebugInfo>({
    gesture: 'NONE', tracking: 'DISABLED', handX: 0, handY: 0,
    yaw: 0, pitch: 0, yawVelocity: 0, pitchVelocity: 0, fps: 0
  });
  const [debugSnapshot, setDebugSnapshot] = useState(debugInfoRef.current);
  const audioLevelRef = useRef(0);
  const music = useMusicPlayer(audioLevelRef);
  const uploadedPhotoUrlsRef = useRef(new Map<string, string>());
  const photoRemovalTimersRef = useRef(new Set<number>());
  const photoMutationRef = useRef(false);
  const rotationSensitivityRef = useRef(rotationSensitivity);
  const galleryTouchStartRef = useRef<number | null>(null);
  const galleryIndexRef = useRef(galleryIndex);
  const theme = THEMES[themeId];
  const focusedPhoto = photos.find(photo => photo.id === selectedPhoto) ?? null;
  rotationSensitivityRef.current = rotationSensitivity;
  galleryIndexRef.current = galleryIndex;

  const handleRotationDelta = useCallback((deltaX: number, deltaY: number, deltaTimeMs: number) => {
    if (sceneModeRef.current !== 'NEBULA' || manualOrbitRef.current || deltaTimeMs <= 0) return;
    const deltaTime = Math.max(deltaTimeMs / 1000, 1 / 120);
    const yawSensitivity = CONFIG.gestures.yawRadiansPerScreen * rotationSensitivityRef.current;
    const pitchSensitivity = CONFIG.gestures.pitchRadiansPerScreen * rotationSensitivityRef.current;
    if (deltaX !== 0) {
      const desiredYawVelocity = -deltaX * yawSensitivity / deltaTime;
      yawVelocityRef.current = MathUtils.damp(
        yawVelocityRef.current,
        MathUtils.clamp(desiredYawVelocity, -CONFIG.gestures.maxAngularVelocity, CONFIG.gestures.maxAngularVelocity),
        14,
        deltaTime
      );
    }
    if (deltaY !== 0) {
      const desiredPitchVelocity = -deltaY * pitchSensitivity / deltaTime;
      pitchVelocityRef.current = MathUtils.damp(
        pitchVelocityRef.current,
        MathUtils.clamp(desiredPitchVelocity, -CONFIG.gestures.maxAngularVelocity, CONFIG.gestures.maxAngularVelocity),
        14,
        deltaTime
      );
    }
  }, []);
  const updateSceneMode = useCallback((mode: SceneState) => {
    sceneModeRef.current = mode;
    setSceneMode(mode);
  }, []);
  const handleSceneGesture = useCallback((gesture: 'FIST' | 'OPEN_PALM') => {
    const currentMode = sceneModeRef.current;
    if (gesture === 'OPEN_PALM' && (currentMode === 'TREE' || currentMode === 'GATHERING')) {
      if (sceneTransitionTimerRef.current !== null) window.clearTimeout(sceneTransitionTimerRef.current);
      yawVelocityRef.current = 0;
      pitchVelocityRef.current = 0;
      updateSceneMode('SCATTERING');
      setSceneState('CHAOS');
      sceneTransitionTimerRef.current = window.setTimeout(() => {
        updateSceneMode('NEBULA');
        sceneTransitionTimerRef.current = null;
      }, CONFIG.gestures.scatterDurationMs);
    } else if (gesture === 'FIST' && (currentMode === 'NEBULA' || currentMode === 'SCATTERING')) {
      if (sceneTransitionTimerRef.current !== null) window.clearTimeout(sceneTransitionTimerRef.current);
      yawVelocityRef.current = 0;
      pitchVelocityRef.current = 0;
      updateSceneMode('GATHERING');
      setSceneState('FORMED');
      sceneTransitionTimerRef.current = window.setTimeout(() => {
        updateSceneMode('TREE');
        sceneTransitionTimerRef.current = null;
      }, CONFIG.gestures.gatherDurationMs);
    }
  }, [updateSceneMode]);
  const handleSelectPhoto = useCallback((id: string) => {
    setSelectedPhoto(id);
    if (sceneModeRef.current !== 'PHOTO_FOCUS') {
      previousSceneModeRef.current = sceneModeRef.current;
      updateSceneMode('PHOTO_FOCUS');
    }
  }, [updateSceneMode]);
  const closeFocusedPhoto = useCallback(() => {
    if (!selectedPhoto && sceneModeRef.current !== 'PHOTO_FOCUS') return;
    setSelectedPhoto(null);
    updateSceneMode(previousSceneModeRef.current === 'PHOTO_FOCUS' ? 'NEBULA' : previousSceneModeRef.current);
  }, [selectedPhoto, updateSceneMode]);
  const handleGestureState = useCallback((state: GestureState) => {
    setGestureState(current => current === state ? current : state);
  }, []);
  const handleTrackingState = useCallback((state: TrackingState) => {
    setTrackingState(current => current === state ? current : state);
  }, []);

  const addPhotoFiles = useCallback(async (files: File[]) => {
    if (!photoLibraryReady) {
      setPhotoLibraryError('The local photo library is still loading. Please try again shortly.');
      return;
    }
    const imageFiles = files.filter(file => file.type.startsWith('image/'));
    if (imageFiles.length === 0) {
      setPhotoLibraryError('Choose one or more supported image files.');
      return;
    }

    const createdAt = Date.now();
    const storedPhotos: StoredPhoto[] = imageFiles.map((file, index) => ({
      id: `upload:${crypto.randomUUID()}`,
      name: file.name,
      mimeType: file.type,
      lastModified: file.lastModified,
      createdAt: createdAt + index,
      blob: file
    }));
    const urls = storedPhotos.map(photo => URL.createObjectURL(photo.blob));
    if (photoMutationRef.current) {
      urls.forEach(url => URL.revokeObjectURL(url));
      setPhotoLibraryError('Another photo library update is in progress. Please try again.');
      return;
    }
    photoMutationRef.current = true;
    setPhotoMutationBusy(true);

    try {
      await saveUploadedPhotos(storedPhotos);
      const uploadedPhotos = storedPhotos.map((photo, index) => {
        const src = urls[index];
        uploadedPhotoUrlsRef.current.set(photo.id, src);
        return { id: photo.id, name: photo.name, src, kind: 'uploaded' as const };
      });
      setPhotos(current => [...current, ...uploadedPhotos]);
      setPhotoLibraryError(null);
    } catch (error) {
      urls.forEach(url => URL.revokeObjectURL(url));
      setPhotoLibraryError(error instanceof Error ? error.message : 'Unable to save the selected photos.');
    } finally {
      photoMutationRef.current = false;
      setPhotoMutationBusy(false);
    }
  }, [photoLibraryReady]);

  const handleUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length > 0) void addPhotoFiles(files);
  };

  const handleDeleteMemories = useCallback(async (ids: string[]) => {
    const targets = photos.filter(photo => ids.includes(photo.id) && !deletingPhotoIds.has(photo.id));
    if (targets.length === 0 || photoMutationRef.current) return;

    const uploadIds = targets.filter(photo => photo.kind === 'uploaded').map(photo => photo.id);
    const nextDeletedBuiltinIds = new Set(deletedBuiltinIds);
    targets.filter(photo => photo.kind === 'builtin').forEach(photo => nextDeletedBuiltinIds.add(photo.id));

    photoMutationRef.current = true;
    setPhotoMutationBusy(true);
    try {
      await savePhotoLibraryChanges(uploadIds, Array.from(nextDeletedBuiltinIds));
      setPhotoLibraryError(null);
      setDeletedBuiltinIds(Array.from(nextDeletedBuiltinIds));
      setDeletingPhotoIds(current => new Set([...current, ...targets.map(photo => photo.id)]));
      setSelectedMemoryIds(current => {
        const next = new Set(current);
        targets.forEach(photo => next.delete(photo.id));
        return next;
      });
      if (selectedPhoto && targets.some(photo => photo.id === selectedPhoto)) closeFocusedPhoto();

      const removalTimer = window.setTimeout(() => {
        photoRemovalTimersRef.current.delete(removalTimer);
        const targetIds = new Set(targets.map(photo => photo.id));
        setPhotos(current => current.filter(photo => !targetIds.has(photo.id)));
        setDeletingPhotoIds(current => {
          const next = new Set(current);
          targetIds.forEach(id => next.delete(id));
          return next;
        });

        const releaseTimer = window.setTimeout(() => {
          photoRemovalTimersRef.current.delete(releaseTimer);
          targets.forEach(photo => {
            const url = uploadedPhotoUrlsRef.current.get(photo.id);
            if (!url) return;
            URL.revokeObjectURL(url);
            uploadedPhotoUrlsRef.current.delete(photo.id);
          });
        }, 80);
        photoRemovalTimersRef.current.add(releaseTimer);
      }, 420);
      photoRemovalTimersRef.current.add(removalTimer);
    } catch (error) {
      setPhotoLibraryError(error instanceof Error ? error.message : 'Unable to update the photo library.');
    } finally {
      photoMutationRef.current = false;
      setPhotoMutationBusy(false);
    }
  }, [closeFocusedPhoto, deletedBuiltinIds, deletingPhotoIds, photos, selectedPhoto]);

  const deleteSingleMemory = (photo: MemoryPhoto) => {
    if (window.confirm(`Delete "${photo.name}" from this browser's memories?`)) {
      void handleDeleteMemories([photo.id]);
    }
  };

  const deleteSelectedMemories = () => {
    const count = selectedMemoryIds.size;
    if (count === 0) return;
    if (window.confirm(`Delete ${count} selected ${count === 1 ? 'memory' : 'memories'}?`)) {
      void handleDeleteMemories(Array.from(selectedMemoryIds));
    }
  };

  const clearAllMemories = () => {
    if (photos.length === 0) return;
    if (window.confirm(`Clear all ${photos.length} memories from this browser? Built-in photos will be hidden locally and uploaded photos will be removed from local storage.`)) {
      void handleDeleteMemories(photos.map(photo => photo.id));
    }
  };

  const restoreDefaultMemories = async () => {
    if (deletedBuiltinIds.length === 0 || deletingPhotoIds.size > 0 || photoMutationRef.current) return;
    if (!window.confirm('Restore the original built-in memories? Your uploaded photos will remain unchanged.')) return;

    photoMutationRef.current = true;
    setPhotoMutationBusy(true);
    try {
      await savePhotoLibraryChanges([], []);
      setDeletedBuiltinIds([]);
      setPhotos(current => [
        ...DEFAULT_MEMORY_PHOTOS,
        ...current.filter(photo => photo.kind === 'uploaded')
      ]);
      setPhotoLibraryError(null);
    } catch (error) {
      setPhotoLibraryError(error instanceof Error ? error.message : 'Unable to restore the built-in memories.');
    } finally {
      photoMutationRef.current = false;
      setPhotoMutationBusy(false);
    }
  };

  const toggleMemorySelection = (id: string) => {
    setSelectedMemoryIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  useEffect(() => {
    let active = true;
    loadPhotoLibrary().then(library => {
      if (!active) return;
      const validBuiltinIds = new Set(DEFAULT_MEMORY_PHOTOS.map(photo => photo.id));
      const deleted = library.deletedBuiltinIds.filter(id => validBuiltinIds.has(id));
      const deletedSet = new Set(deleted);
      const uploads = library.uploads.map(photo => {
        const src = URL.createObjectURL(photo.blob);
        uploadedPhotoUrlsRef.current.set(photo.id, src);
        return { id: photo.id, name: photo.name, src, kind: 'uploaded' as const };
      });
      setDeletedBuiltinIds(deleted);
      setPhotos([
        ...DEFAULT_MEMORY_PHOTOS.filter(photo => !deletedSet.has(photo.id)),
        ...uploads
      ]);
      setPhotoLibraryError(null);
    }).catch(error => {
      if (!active) return;
      uploadedPhotoUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
      uploadedPhotoUrlsRef.current.clear();
      setPhotos(DEFAULT_MEMORY_PHOTOS);
      setPhotoLibraryError(error instanceof Error ? error.message : 'Unable to load the local photo library.');
    }).finally(() => {
      if (active) setPhotoLibraryReady(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (photos.length === 0) {
      if (galleryIndex !== 0) setGalleryIndex(0);
    } else if (galleryIndex >= photos.length) {
      setGalleryIndex(photos.length - 1);
    }
  }, [galleryIndex, photos.length]);

  const finishIntro = useCallback(() => {
    setIntroComplete(true);
    setSceneState('FORMED');
    updateSceneMode('TREE');
  }, [updateSceneMode]);
  const changeSlide = useCallback((direction: number) => {
    if (photos.length === 0) return;
    setGalleryIndex(index => (index + direction + photos.length) % photos.length);
  }, [photos.length]);
  const openGallery = () => {
    setSelectedPhoto(null);
    if (sceneModeRef.current === 'PHOTO_FOCUS') {
      updateSceneMode(previousSceneModeRef.current === 'PHOTO_FOCUS' ? 'NEBULA' : previousSceneModeRef.current);
    }
    setGalleryIndex(0);
    setGalleryMode('grid');
    setGalleryEditing(false);
    setSelectedMemoryIds(new Set());
    setSlideshowPlaying(false);
    setGalleryOpen(true);
    setUiVisible(true);
  };
  const closeGallery = useCallback(() => {
    setGalleryOpen(false);
    setGalleryEditing(false);
    setSelectedMemoryIds(new Set());
    setSlideshowPlaying(false);
  }, []);
  const resetView = () => {
    yawVelocityRef.current = 0;
    pitchVelocityRef.current = 0;
    setResetSignal(value => value + 1);
  };

  useEffect(() => {
    if (introComplete) return;
    const timer = window.setTimeout(finishIntro, 4700);
    return () => window.clearTimeout(timer);
  }, [introComplete, finishIntro]);

  useEffect(() => {
    if (!showLandmarks) return;
    const timer = window.setInterval(() => setDebugSnapshot({ ...debugInfoRef.current }), 180);
    return () => window.clearInterval(timer);
  }, [showLandmarks]);

  useEffect(() => () => {
    uploadedPhotoUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
    uploadedPhotoUrlsRef.current.clear();
    photoRemovalTimersRef.current.forEach(timer => window.clearTimeout(timer));
    photoRemovalTimersRef.current.clear();
    if (sceneTransitionTimerRef.current !== null) window.clearTimeout(sceneTransitionTimerRef.current);
  }, []);

  useEffect(() => {
    if (!uiVisible) return;
    const timeout = window.setTimeout(() => setUiVisible(false), 14000);
    return () => window.clearTimeout(timeout);
  }, [uiVisible]);

  useEffect(() => {
    if (!galleryOpen || galleryMode !== 'slideshow' || !slideshowPlaying || photos.length < 2) return;
    const timer = window.setInterval(() => {
      const currentIndex = galleryIndexRef.current;
      if (currentIndex + 1 < photos.length) {
        setGalleryIndex(currentIndex + 1);
      } else if (slideshowLoop) {
        setGalleryIndex(0);
      } else {
        setSlideshowPlaying(false);
      }
    }, 3600);
    return () => window.clearInterval(timer);
  }, [galleryOpen, galleryMode, slideshowPlaying, slideshowLoop, photos.length]);

  useEffect(() => {
    const reveal = () => setUiVisible(true);
    window.addEventListener('pointermove', reveal, { passive: true });
    return () => {
      window.removeEventListener('pointermove', reveal);
    };
  }, []);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.matches('input, textarea, select')) return;
      if (galleryOpen) {
        if (event.key === 'Escape') {
          closeGallery();
          setUiVisible(true);
        } else if (galleryMode === 'slideshow' && event.key === 'ArrowLeft') {
          event.preventDefault();
          changeSlide(-1);
        } else if (galleryMode === 'slideshow' && event.key === 'ArrowRight') {
          event.preventDefault();
          changeSlide(1);
        }
        return;
      }
      if (event.key === 'Escape') {
        closeFocusedPhoto();
        setUiVisible(true);
      }
      if (event.key.toLowerCase() === 'h') setUiVisible(current => !current);
      else setUiVisible(true);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [galleryOpen, galleryMode, changeSlide, closeGallery, closeFocusedPhoto]);

  const requestFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };
  const cameraIsRunning = cameraEnabled && aiStatus.startsWith('AI READY');
  const cameraStatusText = aiStatus.startsWith('ERROR')
    ? aiStatus.toLowerCase().includes('denied') ? 'Camera permission denied' : 'Gesture control unavailable'
    : !cameraEnabled
      ? 'Gesture control off'
      : aiStatus.startsWith('DOWNLOADING')
        ? 'Loading hand tracking'
        : aiStatus.startsWith('REQUESTING')
          ? 'Requesting camera'
          : `${trackingState === 'TRACKING' ? 'Hand detected' : 'Camera active'}${cameraPreview ? '' : ' · Preview hidden'}`;

  return (
    <main className="tree-app" data-theme={themeId}>
      <Canvas dpr={QUALITY[quality].dpr} gl={{ toneMapping: THREE.ACESFilmicToneMapping, antialias: false, powerPreference: 'high-performance' }}>
        <Experience
          sceneState={sceneState}
          sceneModeRef={sceneModeRef}
          manualOrbitRef={manualOrbitRef}
          yawVelocityRef={yawVelocityRef}
          pitchVelocityRef={pitchVelocityRef}
          debugInfoRef={debugInfoRef}
          photos={photos}
          deletingPhotoIds={deletingPhotoIds}
          onSelectPhoto={handleSelectPhoto}
          theme={theme}
          quality={quality}
          resetSignal={resetSignal}
          audioLevelRef={audioLevelRef}
          focusActive={Boolean(selectedPhoto) || galleryOpen}
          pauseOrbit={galleryOpen || Boolean(selectedPhoto)}
          snowfall={snowfall}
          snowSpeed={snowSpeed}
          snowWind={snowWind}
        />
      </Canvas>
      <GestureController
        enabled={cameraEnabled}
        previewVisible={cameraPreview}
        onGesture={handleSceneGesture}
        onRotationDelta={handleRotationDelta}
        onStatus={setAiStatus}
        onGestureState={handleGestureState}
        onTrackingState={handleTrackingState}
        sceneStateRef={sceneModeRef}
        debugInfoRef={debugInfoRef}
        debugMode={showLandmarks}
        interactionsPaused={galleryOpen || Boolean(selectedPhoto)}
        photoFocused={Boolean(selectedPhoto)}
      />
      <audio
        ref={music.audioRef}
        loop={music.loopMode === 'one' || (music.loopMode === 'all' && music.playlist.length === 1)}
        preload="none"
        onPlay={music.onPlay}
        onPause={music.onPause}
        onTimeUpdate={music.onTimeUpdate}
        onLoadedMetadata={music.onLoadedMetadata}
        onEnded={music.onEnded}
        onError={music.onAudioError}
      />
      {music.autoplayPrompt && <div className="music-autoplay-prompt" role="status">Tap anywhere to enable music.</div>}

      <div className={`interface-layer ${introComplete ? 'interface-layer-ready' : ''} ${uiVisible ? '' : 'interface-layer-hidden'}`}>
        <header className={`greeting ${introComplete ? 'greeting-ready' : ''}`}>
          <h1>Merry Christmas</h1>
          <p>A little universe of our memories.</p>
        </header>

        <div className="camera-status" aria-live="polite">
          <span className={`status-dot ${cameraIsRunning ? 'status-dot-active' : ''}`} />
          <span className={aiStatus.startsWith('ERROR') ? 'status-error' : ''}>
            {cameraStatusText}
          </span>
          {cameraEnabled && (
            <button className="text-button preview-toggle" onClick={() => setShowLandmarks(value => !value)}>
              {showLandmarks ? 'Hide debug' : 'Gesture debug'}
            </button>
          )}
        </div>
        {cameraEnabled && showLandmarks && (
          <aside className="gesture-debug" aria-live="off">
            <span>{debugSnapshot.gesture} · {debugSnapshot.tracking}</span>
            <span>Hand {debugSnapshot.handX.toFixed(2)}, {debugSnapshot.handY.toFixed(2)} · {debugSnapshot.fps.toFixed(0)} FPS</span>
            <span>Yaw {MathUtils.radToDeg(debugSnapshot.yaw).toFixed(1)}° · Pitch {MathUtils.radToDeg(debugSnapshot.pitch).toFixed(1)}°</span>
            <span>Velocity {debugSnapshot.yawVelocity.toFixed(2)}, {debugSnapshot.pitchVelocity.toFixed(2)} rad/s</span>
          </aside>
        )}

        <details className="gesture-guide" open={guideOpen} onToggle={event => setGuideOpen(event.currentTarget.open)}>
          <summary>GESTURE CONTROLS <span aria-hidden="true">⌄</span></summary>
          <ul>
            <li><span className="gesture-symbol">O</span><span>Open Palm <small>Disperse</small></span></li>
            <li><span className="gesture-symbol">F</span><span>Closed Fist <small>Assemble</small></span></li>
            <li><span className="gesture-symbol">↔</span><span>Move Hand <small>Horizontal rotation</small></span></li>
            <li><span className="gesture-symbol">↕</span><span>Move Hand <small>Vertical pitch</small></span></li>
          </ul>
          <p className="gesture-hint">Drag with mouse or touch to rotate when dispersed.</p>
        </details>

        <section className={`control-panel ${panelOpen ? 'control-panel-open' : ''}`}>
          <button className="panel-heading" onClick={() => setPanelOpen(value => !value)} aria-expanded={panelOpen}>
            <span><small>PERSONAL UNIVERSE</small>Controls</span>
            <span className="panel-chevron">{panelOpen ? '−' : '+'}</span>
          </button>
          <div className="panel-content">
            <div className="panel-section">
              <span className="section-label">Theme selection</span>
              <div className="theme-picker" role="group" aria-label="Color theme">
                {(Object.values(THEMES) as ThemePalette[]).map(option => (
                  <button
                    className={`theme-swatch ${themeId === option.id ? 'theme-swatch-selected' : ''}`}
                    key={option.id}
                    title={option.name}
                    aria-label={option.name}
                    aria-pressed={themeId === option.id}
                    onClick={() => setThemeId(option.id)}
                    style={{ background: `conic-gradient(${option.swatches.join(', ')})` }}
                  />
                ))}
              </div>
              <span className="theme-name">{theme.name}</span>
            </div>

            <div className="control-grid">
              <button
                className={`action-button ${sceneMode === 'NEBULA' || sceneMode === 'SCATTERING' ? 'action-button-active' : ''}`}
                onClick={() => handleSceneGesture('OPEN_PALM')}
                disabled={sceneMode !== 'TREE' || galleryOpen || Boolean(selectedPhoto)}
                aria-pressed={sceneMode === 'NEBULA' || sceneMode === 'SCATTERING'}
              >
                <span>↗</span> Disperse
              </button>
              <button
                className={`action-button ${sceneMode === 'TREE' || sceneMode === 'GATHERING' ? 'action-button-active' : ''}`}
                onClick={() => handleSceneGesture('FIST')}
                disabled={sceneMode !== 'NEBULA' || galleryOpen || Boolean(selectedPhoto)}
                aria-pressed={sceneMode === 'TREE' || sceneMode === 'GATHERING'}
              >
                <span>✳</span> Assemble
              </button>
              <label className="action-button upload-button">
                <span>＋</span> Upload memories
                <input type="file" accept="image/*" multiple disabled={!photoLibraryReady || photoMutationBusy} onChange={handleUpload} />
              </label>
              <button className={`action-button ${cameraEnabled ? 'action-button-active' : ''}`} onClick={() => setCameraEnabled(value => !value)}>
                <span>{cameraEnabled ? '◉' : '◎'}</span> Gesture {cameraEnabled ? 'On' : 'Off'}
              </button>
              <button className={`action-button ${cameraPreview ? 'action-button-active' : ''}`} onClick={() => setCameraPreview(value => !value)} aria-pressed={cameraPreview}>
                <span>◫</span> Preview {cameraPreview ? 'Shown' : 'Hidden'}
              </button>
              <button className="action-button" onClick={openGallery}>
                <span>▧</span> Memory Gallery · {photos.length}
              </button>
            </div>
            {photoLibraryError && <p className="photo-library-error" role="status">{photoLibraryError}</p>}
            <details className="music-player">
              <summary>
                <span className={`music-wave ${music.isPlaying ? 'music-wave-playing' : ''}`} aria-hidden="true"><i /><i /><i /><i /></span>
                <span>Music Player</span>
                <span className="music-player-state">{music.isPlaying ? 'Playing' : 'Paused'}</span>
              </summary>
              <div className="music-player-content">
                <div className="music-now-playing">
                  <span><small>Now Playing</small>{music.currentTrack?.name ?? 'No music selected'}</span>
                  {music.playlist.some(track => track.source === 'uploaded') && (
                    <button className="music-text-button" onClick={() => void music.resetMusic()}>Reset Music</button>
                  )}
                </div>
                <div className="music-transport">
                  <button className="music-icon-button" onClick={music.previousTrack} disabled={music.playlist.length === 0} aria-label="Previous track">|◀</button>
                  <button className="music-icon-button music-play-button" onClick={music.playPause} disabled={!music.currentTrack} aria-label={music.isPlaying ? 'Pause music' : 'Play music'}>
                    {music.isPlaying ? 'Ⅱ' : '▶'}
                  </button>
                  <button className="music-icon-button" onClick={music.nextTrack} disabled={music.playlist.length === 0} aria-label="Next track">▶|</button>
                  <button className="music-mode-button" onClick={() => music.setLoopMode(mode => mode === 'all' ? 'one' : 'all')} aria-pressed={music.loopMode === 'one'}>
                    {music.loopMode === 'one' ? 'Loop One' : 'Loop All'}
                  </button>
                  <button className={`music-mode-button ${music.shuffle ? 'music-mode-active' : ''}`} onClick={() => music.setShuffle(value => !value)} aria-pressed={music.shuffle}>
                    Shuffle
                  </button>
                </div>
                <label className="music-progress">
                  <input
                    type="range"
                    min="0"
                    max={music.duration || 1}
                    step="0.1"
                    value={Math.min(music.currentTime, music.duration || 1)}
                    onChange={event => music.seek(Number(event.target.value))}
                    aria-label="Music progress"
                    disabled={!music.currentTrack || !music.duration}
                  />
                  <span>{formatMusicTime(music.currentTime)} / {formatMusicTime(music.duration)}</span>
                </label>
                <label className="music-volume">
                  <span>Volume</span>
                  <input type="range" min="0" max="1" step="0.01" value={music.volume} onChange={event => music.setVolume(Number(event.target.value))} aria-label="Music volume" />
                  <span>{Math.round(music.volume * 100)}%</span>
                </label>
                <div className="music-playlist-heading"><span>Playlist</span><span>{music.playlist.length}</span></div>
                <div className="music-playlist">
                  {music.playlist.map(track => (
                    <div className={`music-track ${track.id === music.currentTrack?.id ? 'music-track-current' : ''}`} key={track.id}>
                      <button className="music-track-select" onClick={() => music.setCurrentTrackId(track.id)} aria-current={track.id === music.currentTrack?.id ? 'true' : undefined}>
                        <span>{track.name}</span><small>{track.source === 'uploaded' ? 'Local' : 'Project'}</small>
                      </button>
                      {track.source === 'uploaded' && (
                        <button className="music-remove-button" onClick={() => void music.removeTrack(track.id)} aria-label={`Remove ${track.name}`}>×</button>
                      )}
                    </div>
                  ))}
                  {music.playlist.length === 0 && <p className="music-empty">Add music to begin.</p>}
                </div>
                <label className="music-add-button">
                  <span>＋ Add Music</span>
                  <input type="file" accept="audio/*,.aac,.flac,.m4a,.mp3,.oga,.ogg,.opus,.wav,.webm" multiple onChange={event => {
                    void music.addMusicFiles(event.target.files);
                    event.target.value = '';
                  }} />
                </label>
                <p className="music-storage-note">Uploads stay in this browser and are not sent to the project.</p>
                {music.musicError && <p className="control-error">{music.musicError}</p>}
              </div>
            </details>

            <details className="advanced-settings">
              <summary>Advanced settings <span aria-hidden="true">⌄</span></summary>
              <label className="setting-control">
                <span>Snowfall</span>
                <select value={snowfall} onChange={event => setSnowfall(event.target.value as SnowfallLevel)}>
                  <option value="off">Off</option>
                  <option value="light">Light</option>
                  <option value="medium">Medium</option>
                  <option value="heavy">Heavy</option>
                </select>
              </label>
              <label className="setting-control">
                <span>Gesture debug</span>
                <input type="checkbox" checked={showLandmarks} onChange={event => setShowLandmarks(event.target.checked)} />
              </label>
              <label className="setting-control setting-range">
                <span>Snow speed <output>{snowSpeed.toFixed(1)}×</output></span>
                <input type="range" min={CONFIG.snow.speed.min} max={CONFIG.snow.speed.max} step="0.05" value={snowSpeed} onChange={event => setSnowSpeed(Number(event.target.value))} />
              </label>
              <label className="setting-control setting-range">
                <span>Wind <output>{snowWind.toFixed(1)}</output></span>
                <input type="range" min="-2" max="2" step="0.05" value={snowWind} onChange={event => setSnowWind(Number(event.target.value))} />
              </label>
              <label className="setting-control setting-range">
                <span>Rotation sensitivity <output>{rotationSensitivity.toFixed(1)}×</output></span>
                <input type="range" min="0.4" max="4" step="0.1" value={rotationSensitivity} onChange={event => setRotationSensitivity(Number(event.target.value))} />
              </label>
            </details>

            <div className="panel-footer">
              <label className="quality-control">
                <span>Quality</span>
                <select value={quality} onChange={event => setQuality(event.target.value as QualityLevel)}>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </label>
              <button className="text-button" onClick={requestFullscreen}>Fullscreen</button>
              <button className="text-button" onClick={resetView}>Reset view</button>
              <button className="text-button" onClick={() => setUiVisible(false)}>Hide UI</button>
            </div>
            <p className="memory-count">
              {photos.length} memories <span>·</span>
              {sceneMode.toLowerCase().replace('_', ' ')}
              <span>·</span>
              {cameraEnabled ? gestureState.toLowerCase().replace('_', ' ') : 'gesture control off'}
            </p>
          </div>
        </section>
      </div>

      {introComplete ? null : (
        <div className="intro-overlay">
          <div className="intro-copy">
            <p>AN ORBIT OF LIGHT & MEMORY</p>
            <button onClick={finishIntro}>Skip introduction</button>
          </div>
        </div>
      )}

      {!uiVisible && (
        <button className="reveal-ui" onClick={() => setUiVisible(true)} aria-label="Show controls">＋</button>
      )}

      {galleryOpen && (
        <section className="gallery-overlay" role="dialog" aria-modal="true" aria-label="Memory gallery">
          <header className="gallery-header">
            <div>
              <span className="gallery-eyebrow">A PRIVATE COLLECTION</span>
              <h2>Memory Gallery <small>{photos.length.toString().padStart(2, '0')}</small></h2>
            </div>
            <button className="gallery-close" onClick={closeGallery} aria-label="Close gallery">×</button>
          </header>
          <nav className="gallery-tabs" aria-label="Gallery view">
            <button className={galleryMode === 'grid' ? 'gallery-tab-active' : ''} onClick={() => { setGalleryMode('grid'); setSlideshowPlaying(false); }}>Grid view</button>
            <button className={galleryMode === 'slideshow' ? 'gallery-tab-active' : ''} onClick={() => setGalleryMode('slideshow')}>Slideshow</button>
          </nav>
          <div className={`gallery-manager ${galleryEditing ? 'gallery-manager-editing' : ''}`}>
            <label className="gallery-manager-button">
              <span aria-hidden="true">＋</span> Add Memories
              <input type="file" accept="image/*" multiple disabled={!photoLibraryReady || photoMutationBusy} onChange={handleUpload} />
            </label>
            {galleryEditing ? (
              <>
                <button
                  className="gallery-manager-button"
                  disabled={!photoLibraryReady || photos.length === 0 || deletingPhotoIds.size > 0 || photoMutationBusy}
                  onClick={() => {
                    const availableIds = photos.filter(photo => !deletingPhotoIds.has(photo.id)).map(photo => photo.id);
                    const allSelected = availableIds.length > 0 && availableIds.every(id => selectedMemoryIds.has(id));
                    setSelectedMemoryIds(allSelected ? new Set() : new Set(availableIds));
                  }}
                >
                  {photos.length > 0 && photos.every(photo => selectedMemoryIds.has(photo.id)) ? 'Deselect All' : 'Select All'}
                </button>
                <button className="gallery-manager-button gallery-manager-danger" disabled={!photoLibraryReady || selectedMemoryIds.size === 0 || deletingPhotoIds.size > 0 || photoMutationBusy} onClick={deleteSelectedMemories}>
                  Delete Selected{selectedMemoryIds.size > 0 ? ` (${selectedMemoryIds.size})` : ''}
                </button>
                <button className="gallery-manager-button gallery-manager-danger" disabled={!photoLibraryReady || photos.length === 0 || deletingPhotoIds.size > 0 || photoMutationBusy} onClick={clearAllMemories}>
                  Clear All Memories
                </button>
                <button className="gallery-manager-button" disabled={!photoLibraryReady || deletedBuiltinIds.length === 0 || deletingPhotoIds.size > 0 || photoMutationBusy} onClick={() => void restoreDefaultMemories()}>
                  Restore Default Memories
                </button>
                <button
                  className="gallery-manager-button gallery-manager-done"
                  onClick={() => {
                    setGalleryEditing(false);
                    setSelectedMemoryIds(new Set());
                  }}
                >
                  Done
                </button>
              </>
            ) : (
              <button
                className="gallery-manager-button"
                disabled={!photoLibraryReady || photoMutationBusy}
                onClick={() => {
                  setGalleryEditing(true);
                  setGalleryMode('grid');
                  setSlideshowPlaying(false);
                  setSelectedMemoryIds(new Set());
                }}
              >
                Edit Memories
              </button>
            )}
          </div>
          {photoLibraryError && <p className="photo-library-error gallery-storage-error" role="status">{photoLibraryError}</p>}
          {!photoLibraryReady && <p className="gallery-empty gallery-loading">Loading your memories…</p>}
          {galleryMode === 'grid' ? (
            <div className={`gallery-grid ${galleryEditing ? 'gallery-grid-editing' : ''}`}>
              {photos.map((photo, index) => {
                const isSelected = selectedMemoryIds.has(photo.id);
                const isDeleting = deletingPhotoIds.has(photo.id);
                return (
                  <article
                    className={`gallery-tile ${isSelected ? 'gallery-tile-selected' : ''} ${isDeleting ? 'gallery-tile-deleting' : ''}`}
                    key={photo.id}
                  >
                    <button
                      className="gallery-tile-open"
                      type="button"
                      aria-label={galleryEditing ? `${isSelected ? 'Deselect' : 'Select'} ${photo.name}` : `Open ${photo.name}`}
                      aria-pressed={galleryEditing ? isSelected : undefined}
                      disabled={isDeleting}
                      onClick={() => {
                        if (galleryEditing) toggleMemorySelection(photo.id);
                        else {
                          setGalleryIndex(index);
                          setGalleryMode('slideshow');
                        }
                      }}
                    >
                      <span className="gallery-tile-image"><img src={photo.src} alt={photo.name} loading="lazy" /></span>
                      <span className="gallery-tile-count">{(index + 1).toString().padStart(2, '0')}</span>
                      {isSelected && <span className="gallery-tile-selected-mark" aria-hidden="true">✓</span>}
                    </button>
                    {galleryEditing && (
                      <button
                        className="gallery-delete-button"
                        type="button"
                        aria-label={`Delete ${photo.name}`}
                        title={`Delete ${photo.name}`}
                        disabled={isDeleting || !photoLibraryReady || photoMutationBusy}
                        onClick={() => deleteSingleMemory(photo)}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M4 7h16M9 7V4h6v3m3 0-.8 13H6.8L6 7m4 3v6m4-6v6" />
                        </svg>
                      </button>
                    )}
                  </article>
                );
              })}
              {photos.length === 0 && photoLibraryReady && <p className="gallery-empty">No memories yet. Add a photo or restore the default memories.</p>}
              {photos.length === 0 && !photoLibraryReady && <p className="gallery-empty">Loading your memories…</p>}
            </div>
          ) : (
            <div
              className="gallery-slideshow"
              onTouchStart={event => { galleryTouchStartRef.current = event.touches[0]?.clientX ?? null; }}
              onTouchEnd={event => {
                const start = galleryTouchStartRef.current;
                const end = event.changedTouches[0]?.clientX;
                galleryTouchStartRef.current = null;
                if (start !== null && end !== undefined && Math.abs(end - start) > 42) changeSlide(end < start ? 1 : -1);
              }}
            >
              {photos.length > 0 ? (
                <>
                  <button className="slide-arrow slide-previous" aria-label="Previous photo" onClick={() => changeSlide(-1)}>‹</button>
                  <figure className="gallery-slide-frame" key={`${photos[galleryIndex]?.id ?? 'empty'}-${galleryIndex}`}>
                    <img src={photos[galleryIndex]?.src ?? ''} alt={photos[galleryIndex]?.name ?? 'Memory'} />
                  </figure>
                  <button className="slide-arrow slide-next" aria-label="Next photo" onClick={() => changeSlide(1)}>›</button>
                  <div className="gallery-slide-controls">
                    <span>{(galleryIndex + 1).toString().padStart(2, '0')} / {photos.length.toString().padStart(2, '0')}</span>
                    <button onClick={() => setSlideshowPlaying(value => !value)}>{slideshowPlaying ? 'Pause' : 'Play'}</button>
                    <button className={slideshowLoop ? 'gallery-loop-active' : ''} onClick={() => setSlideshowLoop(value => !value)}>Loop {slideshowLoop ? 'On' : 'Off'}</button>
                  </div>
                </>
              ) : <p className="gallery-empty">{photoLibraryReady ? 'No memories yet. Add a photo or restore the default memories.' : 'Loading your memories…'}</p>}
            </div>
          )}
        </section>
      )}

      {focusedPhoto && (
        <div
          role="dialog"
          aria-label="Memory photograph"
          aria-modal="true"
          className="photo-focus"
          onClick={closeFocusedPhoto}
        >
          <div className="photo-focus-frame" onClick={event => event.stopPropagation()}>
            <img src={focusedPhoto.src} alt={focusedPhoto.name} />
            <button className="photo-close" aria-label="Close photograph" onClick={closeFocusedPhoto}>×</button>
          </div>
          <p>A moment in our universe</p>
        </div>
      )}
    </main>
  );
}