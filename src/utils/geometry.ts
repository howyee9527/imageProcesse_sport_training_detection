/**
 * 幾何夾角計算與關節座標平滑濾波模組（Geometry & EMA Smoothing）。
 *
 * 依據 SDD.md 第 4.4 節與第 5.1~5.2 節實作：
 * 1. 2D 像素座標三點向量夾角計算（防止零向量除以零與 acos 浮點越界）。
 * 2. 肢段向量相對垂直軸（向上 / 向下）之傾角計算（深蹲軀幹傾角 & 彎舉大臂垂直軸擺角）。
 * 3. 指數移動平均（EMA）關節座標平滑濾波器，同步量化「濾波前 vs 濾波後」像素抖動度，
 *    具備低可見度保護（< 0.5 不污染軌跡）與連續 15 幀失聯自動重置機制。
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
}

/**
 * 計算以 b 為頂點之三點 2D 向量夾角（回傳範圍 0.0 ~ 180.0 度）。
 * 輸入應為影像像素座標 (x_px, y_px)，避免 16:9 畫面比例壓縮造成角度失真。
 */
export function calculateAngle(a: Point2D, b: Point2D, c: Point2D): number {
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
 * 計算向量 (end - start) 相對影像垂直軸之夾角（回傳範圍 0.0 ~ 180.0 度）。
 * 於 Canvas 影像座標系中 X 軸向右、Y 軸向下：
 * - upward = true：與垂直向上單位向量 (0, -1) 之夾角（如深蹲髖指向肩之軀幹前傾角）。
 * - upward = false：與垂直向下單位向量 (0, 1) 之夾角（如彎舉肩指向肘之大臂晃動角）。
 */
export function calculateVerticalAngle(
  start: Point2D,
  end: Point2D,
  upward = true,
): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.max(Math.hypot(dx, dy), EPSILON);
  const verticalDot = upward ? -dy : dy;
  const cosTheta = Math.max(-1.0, Math.min(1.0, verticalDot / length));
  return (Math.acos(cosTheta) * 180.0) / Math.PI;
}

/**
 * 指數移動平均（Exponential Moving Average）關節點平滑濾波器：
 * p_hat[t] = alpha * p[t] + (1 - alpha) * p_hat[t - 1]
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
        // 首幀或新出現關節點直接初始化，零起始滯後
        nextPt = { ...curr };
      } else if (curr.visibility < this.minVisibility) {
        // 低可見度保護：暫緩以低信心噪點覆蓋歷史座標，但保留實際 visibility 供狀態機防呆判斷
        nextPt = {
          x: prev.x,
          y: prev.y,
          z: prev.z,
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
