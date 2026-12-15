/**
 * 個人化體型比例與靜態基準線校準器（StanceCalibrator）。
 *
 * 對應評估報告 2.4 節與第 3 節建議：
 * 在訓練前提供 3 秒自然站立校準，量測使用者之股骨/脛骨長度比例（Femur/Tibia Ratio）、
 * 靜態站立膝角、自然垂放肘角與靜態軀幹傾角（補償相機俯仰角與個人體型差異），
 * 動態調整深蹲與上肢動作之評分門檻，避免寫死閾值誤判特定體型使用者。
 */

import {
  CURL_EXTEND_ANGLE,
  EPSILON,
  MIN_LANDMARK_VISIBILITY,
  SQUAT_STAND_ANGLE,
  SQUAT_TORSO_MAX_ANGLE,
} from '../config/constants';
import type { CalibrationProfile, LandmarksMap } from '../types/fitness';
import { calculateAngle, calculateSegmentLength, calculateVerticalAngle } from './geometry';

function median(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export class StanceCalibrator {
  private readonly durationMs: number;
  private startTsMs: number | null = null;
  private femurTibiaSamples: number[] = [];
  private kneeSamples: number[] = [];
  private elbowSamples: number[] = [];
  private torsoSamples: number[] = [];
  private has3DSamples = false;

  constructor(durationMs = 3000) {
    this.durationMs = durationMs;
  }

  public start(): void {
    this.startTsMs = performance.now();
    this.femurTibiaSamples = [];
    this.kneeSamples = [];
    this.elbowSamples = [];
    this.torsoSamples = [];
    this.has3DSamples = false;
  }

  public cancel(): void {
    this.startTsMs = null;
  }

  public get isRunning(): boolean {
    return this.startTsMs !== null;
  }

  /**
   * 採樣當幀關節點；回傳目前進度 (0~1)、剩餘秒數，以及完成時之 CalibrationProfile。
   */
  public sample(landmarks: LandmarksMap | null): {
    progress: number;
    remainingSec: number;
    profile: CalibrationProfile | null;
  } {
    if (this.startTsMs === null) {
      return { progress: 0, remainingSec: 0, profile: null };
    }

    const elapsed = performance.now() - this.startTsMs;
    const progress = Math.max(0, Math.min(1, elapsed / this.durationMs));
    const remainingSec = Math.max(0, (this.durationMs - elapsed) / 1000);

    if (landmarks) {
      const sampleSide = (sId: number, eId: number, wId: number, hId: number, kId: number, aId: number) => {
        const s = landmarks[sId];
        const e = landmarks[eId];
        const w = landmarks[wId];
        const h = landmarks[hId];
        const k = landmarks[kId];
        const a = landmarks[aId];

        if (s && typeof s.wx === 'number') {
          this.has3DSamples = true;
        }
        if (h && k && a && h.visibility >= MIN_LANDMARK_VISIBILITY && k.visibility >= MIN_LANDMARK_VISIBILITY && a.visibility >= MIN_LANDMARK_VISIBILITY) {
          const kneeAngle = calculateAngle(h, k, a);
          // 僅採樣明確直立站姿（>= 145°），避免誤將微蹲姿態記錄為站立基準
          if (kneeAngle >= 145) {
            this.kneeSamples.push(kneeAngle);
          }
          const thighLen = calculateSegmentLength(h, k);
          const shinLen = calculateSegmentLength(k, a);
          if (shinLen > EPSILON) {
            const ratio = thighLen / shinLen;
            if (ratio >= 0.65 && ratio <= 1.55) {
              this.femurTibiaSamples.push(ratio);
            }
          }
        }
        if (s && e && w && s.visibility >= MIN_LANDMARK_VISIBILITY && e.visibility >= MIN_LANDMARK_VISIBILITY && w.visibility >= MIN_LANDMARK_VISIBILITY) {
          const elbowAngle = calculateAngle(s, e, w);
          if (elbowAngle >= 135) {
            this.elbowSamples.push(elbowAngle);
          }
        }
        if (h && s && h.visibility >= MIN_LANDMARK_VISIBILITY && s.visibility >= MIN_LANDMARK_VISIBILITY) {
          this.torsoSamples.push(calculateVerticalAngle(h, s, true));
        }
      };

      sampleSide(11, 13, 15, 23, 25, 27);
      sampleSide(12, 14, 16, 24, 26, 28);
    }

    if (elapsed >= this.durationMs) {
      this.startTsMs = null;
      const femurTibiaRatio = Number(median(this.femurTibiaSamples, 1.0).toFixed(2));
      const baselineKneeAngle = Number(median(this.kneeSamples, 174.0).toFixed(1));
      const baselineElbowAngle = Number(median(this.elbowSamples, 168.0).toFixed(1));
      const baselineTorsoAngle = Number(median(this.torsoSamples, 4.0).toFixed(1));

      // 股骨偏長者深蹲自然前傾較大：依 (femurTibiaRatio - 1.0) * 16° 動態放寬，並納入鏡頭俯仰補償（限幅 40°~53°）
      const ratioBonus = Math.max(-5, Math.min(8, (femurTibiaRatio - 1.0) * 16));
      const cameraTiltComp = Math.min(4, Math.max(0, baselineTorsoAngle - 3));
      const adjustedSquatTorsoMax = Number(
        Math.max(40, Math.min(53, SQUAT_TORSO_MAX_ANGLE + ratioBonus + cameraTiltComp)).toFixed(1),
      );

      // 依靜態站立膝角與手臂伸直角微調起始判定門檻，避免天生微屈者無法進入就位
      const adjustedSquatStandAngle = Number(
        Math.max(150, Math.min(SQUAT_STAND_ANGLE, baselineKneeAngle - 10)).toFixed(1),
      );
      const adjustedCurlExtendAngle = Number(
        Math.max(145, Math.min(CURL_EXTEND_ANGLE, baselineElbowAngle - 10)).toFixed(1),
      );

      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const calibratedAt = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

      return {
        progress: 1,
        remainingSec: 0,
        profile: {
          calibratedAt,
          femurTibiaRatio,
          baselineKneeAngle,
          baselineElbowAngle,
          baselineTorsoAngle,
          adjustedSquatTorsoMax,
          adjustedSquatStandAngle,
          adjustedCurlExtendAngle,
          used3D: this.has3DSamples,
        },
      };
    }

    return { progress, remainingSec, profile: null };
  }
}
