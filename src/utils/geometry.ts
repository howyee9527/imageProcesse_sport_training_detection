/**
 * 3D / 2D 幾何夾角計算與 One Euro / EMA 時序平滑濾波模組（Geometry & Adaptive Filtering）。
 *
 * 針對視覺健身系統核心痛點之工程強化：
 * 1. 優先使用 MediaPipe 3D 世界座標 (wx, wy, wz，單位公尺) 計算三點夾角與垂直軸傾角，
 *    徹底消除單目 2D 相機擺放高度、距離與斜角拍攝所造成的透視變形誤差；無 3D 資料時自動降級為 2D 像素計算。
 * 2. 實作速度自適應 One Euro Filter（Casiez et al., CHI 2012）：
 *    - 關節靜止或低速時自動壓低截止頻率（強平滑，消除像素高頻微抖）。
 *    - 關節快速移動時動態提高截止頻率（低延遲，精準捕捉動作最低點與頂峰）。
 * 3. 同步量化「濾波前 vs 濾波後」像素抖動度，具備低可見度保護與 15 幀失聯自動重置機制。
 */

import {
  EMA_ALPHA,
  EPSILON,
  MAX_MISSING_FRAMES,
  MIN_LANDMARK_VISIBILITY,
} from '../config/constants';
import type { LandmarkPoint, LandmarksMap } from '../types/fitness';

export interface Point2D {
  x: number;
  y: number;
  wx?: number;
  wy?: number;
  wz?: number;
}

function hasValid3D(p: Point2D): p is Point2D & { wx: number; wy: number; wz: number } {
  return (
    typeof p.wx === 'number' &&
    typeof p.wy === 'number' &&
    typeof p.wz === 'number' &&
    Number.isFinite(p.wx) &&
    Number.isFinite(p.wy) &&
    Number.isFinite(p.wz)
  );
}

/**
 * 計算以 b 為頂點之三點向量夾角（回傳範圍 0.0 ~ 180.0 度）。
 * 若三點皆具備 3D worldLandmarks，優先以真實 3D 空間向量計算以消除 2D 透視誤差。
 */
export function calculateAngle(a: Point2D, b: Point2D, c: Point2D): number {
  if (hasValid3D(a) && hasValid3D(b) && hasValid3D(c)) {
    const ux = a.wx - b.wx;
    const uy = a.wy - b.wy;
    const uz = a.wz - b.wz;
    const vx = c.wx - b.wx;
    const vy = c.wy - b.wy;
    const vz = c.wz - b.wz;

    const normU = Math.hypot(ux, uy, uz);
    const normV = Math.hypot(vx, vy, vz);
    const denom = Math.max(normU * normV, EPSILON);
    const cosTheta = Math.max(-1.0, Math.min(1.0, (ux * vx + uy * vy + uz * vz) / denom));
    return (Math.acos(cosTheta) * 180.0) / Math.PI;
  }

  const ux = a.x - b.x;
  const uy = a.y - b.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;

  const normU = Math.hypot(ux, uy);
  const normV = Math.hypot(vx, vy);
  const denom = Math.max(normU * normV, EPSILON);

  const cosTheta = Math.max(-1.0, Math.min(1.0, (ux * vx + uy * vy) / denom));
  return (Math.acos(cosTheta) * 180.0) / Math.PI;
}

/**
 * 計算向量 (end - start) 相對空間垂直軸之夾角（回傳範圍 0.0 ~ 180.0 度）。
 * 於 Canvas 2D 與 MediaPipe 3D World 座標系中 Y 軸皆向下：
 * - upward = true：與垂直向上單位向量 (0, -1, 0) 之夾角（如深蹲髖指向肩之軀幹前傾角）。
 * - upward = false：與垂直向下單位向量 (0, 1, 0) 之夾角（如彎舉肩指向肘之大臂晃動角）。
 */
export function calculateVerticalAngle(
  start: Point2D,
  end: Point2D,
  upward = true,
): number {
  if (hasValid3D(start) && hasValid3D(end)) {
    const dx = end.wx - start.wx;
    const dy = end.wy - start.wy;
    const dz = end.wz - start.wz;
    const length = Math.max(Math.hypot(dx, dy, dz), EPSILON);
    const verticalDot = upward ? -dy : dy;
    const cosTheta = Math.max(-1.0, Math.min(1.0, verticalDot / length));
    return (Math.acos(cosTheta) * 180.0) / Math.PI;
  }

  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.max(Math.hypot(dx, dy), EPSILON);
  const verticalDot = upward ? -dy : dy;
  const cosTheta = Math.max(-1.0, Math.min(1.0, verticalDot / length));
  return (Math.acos(cosTheta) * 180.0) / Math.PI;
}

/**
 * 計算兩關節點間距離（優先 3D 公尺長度，無 3D 時回退為 2D 像素距離），用於股骨/脛骨比例校準。
 */
export function calculateSegmentLength(a: Point2D, b: Point2D): number {
  if (hasValid3D(a) && hasValid3D(b)) {
    return Math.hypot(a.wx - b.wx, a.wy - b.wy, a.wz - b.wz);
  }
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** 單軸 One Euro Filter 狀態器 */
class OneEuroAxis {
  private prevValue: number | null = null;
  private prevDeriv = 0;

  private static smoothingFactor(dt: number, cutoffHz: number): number {
    const r = 2 * Math.PI * cutoffHz * dt;
    return r / (r + 1);
  }

  public filter(value: number, dt: number, minCutoff: number, beta: number, dCutoff: number): number {
    if (this.prevValue === null || dt <= 0) {
      this.prevValue = value;
      this.prevDeriv = 0;
      return value;
    }

    const rawDeriv = (value - this.prevValue) / dt;
    const alphaD = OneEuroAxis.smoothingFactor(dt, dCutoff);
    const smoothedDeriv = alphaD * rawDeriv + (1 - alphaD) * this.prevDeriv;
    this.prevDeriv = smoothedDeriv;

    // 速度越快 -> 動態提高 cutoff -> 減少快速動作滯後；靜止時維持 minCutoff 強抑抖
    const dynamicCutoff = minCutoff + beta * Math.abs(smoothedDeriv);
    const alpha = OneEuroAxis.smoothingFactor(dt, dynamicCutoff);
    const filtered = alpha * value + (1 - alpha) * this.prevValue;
    this.prevValue = filtered;
    return filtered;
  }

  public get last(): number | null {
    return this.prevValue;
  }
}

interface JointOneEuroState {
  x: OneEuroAxis;
  y: OneEuroAxis;
  z: OneEuroAxis;
  wx: OneEuroAxis;
  wy: OneEuroAxis;
  wz: OneEuroAxis;
}

/**
 * One Euro 速度自適應關節平滑濾波器（同時平滑 2D 像素座標與 3D 世界座標）。
 */
export class OneEuroSmoother {
  private readonly minCutoffPx: number;
  private readonly betaPx: number;
  private readonly minCutoff3D: number;
  private readonly beta3D: number;
  private readonly dCutoff: number;
  private readonly minVisibility: number;
  private readonly maxMissingFrames: number;

  private states = new Map<number, JointOneEuroState>();
  private prevSmoothed: LandmarksMap = {};
  private prevRaw: LandmarksMap = {};
  private lastTimestampMs: number | null = null;
  private missingFrames = 0;

  constructor(options?: {
    minCutoffPx?: number;
    betaPx?: number;
    minCutoff3D?: number;
    beta3D?: number;
    dCutoff?: number;
    minVisibility?: number;
    maxMissingFrames?: number;
  }) {
    this.minCutoffPx = options?.minCutoffPx ?? 1.4;
    this.betaPx = options?.betaPx ?? 0.012;
    this.minCutoff3D = options?.minCutoff3D ?? 1.2;
    this.beta3D = options?.beta3D ?? 1.8;
    this.dCutoff = options?.dCutoff ?? 1.0;
    this.minVisibility = options?.minVisibility ?? MIN_LANDMARK_VISIBILITY;
    this.maxMissingFrames = options?.maxMissingFrames ?? MAX_MISSING_FRAMES;
  }

  private getOrCreateState(idx: number): JointOneEuroState {
    let st = this.states.get(idx);
    if (!st) {
      st = {
        x: new OneEuroAxis(),
        y: new OneEuroAxis(),
        z: new OneEuroAxis(),
        wx: new OneEuroAxis(),
        wy: new OneEuroAxis(),
        wz: new OneEuroAxis(),
      };
      this.states.set(idx, st);
    }
    return st;
  }

  public update(
    landmarks: LandmarksMap | null,
    timestampMs = performance.now(),
  ): { smoothed: LandmarksMap | null; jitterPx: number; rawJitterPx: number } {
    if (!landmarks || Object.keys(landmarks).length === 0) {
      this.missingFrames += 1;
      if (this.missingFrames >= this.maxMissingFrames) {
        this.reset();
      }
      return { smoothed: null, jitterPx: 0, rawJitterPx: 0 };
    }

    this.missingFrames = 0;
    const rawDt =
      this.lastTimestampMs !== null ? (timestampMs - this.lastTimestampMs) / 1000 : 1 / 30;
    const dt = Math.max(1 / 120, Math.min(0.25, rawDt));
    this.lastTimestampMs = timestampMs;

    const smoothed: LandmarksMap = {};
    let displacementSum = 0;
    let displacementCount = 0;
    let rawDisplacementSum = 0;
    let rawDisplacementCount = 0;

    for (const key of Object.keys(landmarks)) {
      const idx = Number(key);
      const curr = landmarks[idx];
      if (!curr) continue;

      const prev = this.prevSmoothed[idx];
      const prevRaw = this.prevRaw[idx];

      if (prevRaw && curr.visibility >= this.minVisibility) {
        rawDisplacementSum += Math.hypot(curr.x - prevRaw.x, curr.y - prevRaw.y);
        rawDisplacementCount += 1;
      }

      let nextPt: LandmarkPoint;

      if (!prev) {
        const st = this.getOrCreateState(idx);
        st.x.filter(curr.x, 0, this.minCutoffPx, this.betaPx, this.dCutoff);
        st.y.filter(curr.y, 0, this.minCutoffPx, this.betaPx, this.dCutoff);
        st.z.filter(curr.z, 0, this.minCutoffPx, this.betaPx, this.dCutoff);
        if (hasValid3D(curr)) {
          st.wx.filter(curr.wx, 0, this.minCutoff3D, this.beta3D, this.dCutoff);
          st.wy.filter(curr.wy, 0, this.minCutoff3D, this.beta3D, this.dCutoff);
          st.wz.filter(curr.wz, 0, this.minCutoff3D, this.beta3D, this.dCutoff);
        }
        nextPt = { ...curr };
      } else if (curr.visibility < this.minVisibility) {
        // 低可見度保護：暫緩噪點覆蓋歷史座標，但保留實際 visibility 供狀態機防呆判斷
        nextPt = {
          ...prev,
          visibility: curr.visibility,
        };
      } else {
        const st = this.getOrCreateState(idx);
        const newX = st.x.filter(curr.x, dt, this.minCutoffPx, this.betaPx, this.dCutoff);
        const newY = st.y.filter(curr.y, dt, this.minCutoffPx, this.betaPx, this.dCutoff);
        const newZ = st.z.filter(curr.z, dt, this.minCutoffPx, this.betaPx, this.dCutoff);

        nextPt = {
          x: newX,
          y: newY,
          z: newZ,
          visibility: curr.visibility,
        };

        if (hasValid3D(curr)) {
          nextPt.wx = st.wx.filter(curr.wx, dt, this.minCutoff3D, this.beta3D, this.dCutoff);
          nextPt.wy = st.wy.filter(curr.wy, dt, this.minCutoff3D, this.beta3D, this.dCutoff);
          nextPt.wz = st.wz.filter(curr.wz, dt, this.minCutoff3D, this.beta3D, this.dCutoff);
        }

        displacementSum += Math.hypot(newX - prev.x, newY - prev.y);
        displacementCount += 1;
      }

      smoothed[idx] = nextPt;
      this.prevSmoothed[idx] = nextPt;
      if (curr.visibility >= this.minVisibility || !prevRaw) {
        this.prevRaw[idx] = { ...curr };
      }
    }

    const jitterPx = displacementCount > 0 ? displacementSum / displacementCount : 0;
    const rawJitterPx = rawDisplacementCount > 0 ? rawDisplacementSum / rawDisplacementCount : 0;
    return { smoothed, jitterPx, rawJitterPx };
  }

  public reset(): void {
    this.states.clear();
    this.prevSmoothed = {};
    this.prevRaw = {};
    this.lastTimestampMs = null;
    this.missingFrames = 0;
  }
}

/**
 * 保留固定係數 EMA 濾波器供向後相容與消融對照使用。
 */
export class EMASmoother {
  private readonly alpha: number;
  private readonly minVisibility: number;
  private readonly maxMissingFrames: number;
  private prevLandmarks: LandmarksMap = {};
  private prevRawLandmarks: LandmarksMap = {};
  private missingFrames = 0;

  constructor(
    alpha = EMA_ALPHA,
    minVisibility = MIN_LANDMARK_VISIBILITY,
    maxMissingFrames = MAX_MISSING_FRAMES,
  ) {
    this.alpha = Math.max(0.01, Math.min(1.0, alpha));
    this.minVisibility = minVisibility;
    this.maxMissingFrames = maxMissingFrames;
  }

  public update(
    landmarks: LandmarksMap | null,
  ): { smoothed: LandmarksMap | null; jitterPx: number; rawJitterPx: number } {
    if (!landmarks || Object.keys(landmarks).length === 0) {
      this.missingFrames += 1;
      if (this.missingFrames >= this.maxMissingFrames) {
        this.reset();
      }
      return { smoothed: null, jitterPx: 0, rawJitterPx: 0 };
    }

    this.missingFrames = 0;
    const smoothed: LandmarksMap = {};
    const oneMinusAlpha = 1.0 - this.alpha;
    let displacementSum = 0;
    let displacementCount = 0;
    let rawDisplacementSum = 0;
    let rawDisplacementCount = 0;

    for (const key of Object.keys(landmarks)) {
      const idx = Number(key);
      const curr = landmarks[idx];
      if (!curr) continue;

      const prev = this.prevLandmarks[idx];
      const prevRaw = this.prevRawLandmarks[idx];
      let nextPt: LandmarkPoint;

      if (prevRaw && curr.visibility >= this.minVisibility) {
        rawDisplacementSum += Math.hypot(curr.x - prevRaw.x, curr.y - prevRaw.y);
        rawDisplacementCount += 1;
      }

      if (!prev) {
        nextPt = { ...curr };
      } else if (curr.visibility < this.minVisibility) {
        nextPt = {
          ...prev,
          visibility: curr.visibility,
        };
      } else {
        const newX = this.alpha * curr.x + oneMinusAlpha * prev.x;
        const newY = this.alpha * curr.y + oneMinusAlpha * prev.y;
        const newZ = this.alpha * curr.z + oneMinusAlpha * prev.z;
        nextPt = {
          x: newX,
          y: newY,
          z: newZ,
          visibility: curr.visibility,
          ...(hasValid3D(curr) && hasValid3D(prev)
            ? {
                wx: this.alpha * curr.wx + oneMinusAlpha * prev.wx,
                wy: this.alpha * curr.wy + oneMinusAlpha * prev.wy,
                wz: this.alpha * curr.wz + oneMinusAlpha * prev.wz,
              }
            : hasValid3D(curr)
              ? { wx: curr.wx, wy: curr.wy, wz: curr.wz }
              : {}),
        };
        displacementSum += Math.hypot(newX - prev.x, newY - prev.y);
        displacementCount += 1;
      }

      smoothed[idx] = nextPt;
      this.prevLandmarks[idx] = nextPt;
      if (curr.visibility >= this.minVisibility || !prevRaw) {
        this.prevRawLandmarks[idx] = { ...curr };
      }
    }

    const jitterPx = displacementCount > 0 ? displacementSum / displacementCount : 0;
    const rawJitterPx = rawDisplacementCount > 0 ? rawDisplacementSum / rawDisplacementCount : 0;
    return { smoothed, jitterPx, rawJitterPx };
  }

  public reset(): void {
    this.prevLandmarks = {};
    this.prevRawLandmarks = {};
    this.missingFrames = 0;
  }
}
