/**
 * 健身動作分析器抽象基底類別（BaseExercise）。
 *
 * 1. 單側自適應偵測（Left / Right Auto-Select）：
 *    分別計算左右兩側必要關節的平均 Visibility 與最低 Visibility；
 *    當其中一側完整入鏡（最低 >= 0.5）而另一側被遮擋時，零遲滯立即切換至有效側。
 * 2. 依動作分流檢查必要關節點：不再強制全局全身入鏡。
 * 3. 15 幀連續掉幀防抖寬限緩衝（Grace Period）：
 *    連續掉幀 <= 15 幀時沿用上一幀有效角度與進度、不中斷計數、不跳出大紅警告；
 *    連續超過 15 幀才重置半程狀態回 IDLE（保留累計次數）並顯示調整鏡頭警告與具體缺失部位。
 * 4. 動作紀錄建立工具（RepRecord）：自動格式化時間戳並整合動作期間錯誤碼與改善建議。
 */

import {
  LANDMARK_NAMES,
  MAX_MISSING_FRAMES,
  MIN_LANDMARK_VISIBILITY,
  SIDE_SWITCH_HYSTERESIS,
  TRANSIENT_WARNING_DURATION_MS,
  WARNINGS,
} from '../config/constants';
import type {
  ActiveSide,
  CalibrationProfile,
  ExerciseFeedback,
  ExerciseKey,
  ExerciseStage,
  LandmarksMap,
  MissingJointInfo,
  RepQuality,
  RepRecord,
  SideMode,
  WarningItem,
} from '../types/fitness';

export abstract class BaseExercise {
  public abstract readonly exerciseKey: ExerciseKey;
  public abstract readonly exerciseNameZh: string;

  public sideMode: SideMode;
  public repCount = 0;
  public stage: ExerciseStage = 'IDLE';

  protected activeSide: ActiveSide;
  protected sideInitialized: boolean;
  protected lowVisFrames = 0;
  protected calibration: CalibrationProfile | null = null;

  private transientWarnings = new Map<string, { item: WarningItem; expireAt: number }>();
  private repRecordSeq = 0;

  // 寬限緩衝期（1 ~ 15 幀）沿用之上一次有效偵測快取，防止單幀反光或模糊造成畫面閃爍
  private lastValidPrimaryAngle: number | null = null;
  private lastValidSecondaryAngle: number | null = null;
  private lastValidExtraAngle: number | null = null;
  private lastValidProgress = 0;
  private lastValidIsFormValid = true;
  private lastValidFaultSegments: Array<[number, number]> = [];

  constructor(sideMode: SideMode = 'auto') {
    this.sideMode = sideMode;
    this.activeSide = sideMode === 'auto' ? 'left' : sideMode;
    this.sideInitialized = sideMode !== 'auto';
  }

  public abstract update(
    landmarks: LandmarksMap | null,
    videoTimeSec?: number | null,
  ): ExerciseFeedback;

  public setSideMode(mode: SideMode): void {
    this.sideMode = mode;
    if (mode !== 'auto') {
      this.activeSide = mode;
      this.sideInitialized = true;
    } else {
      this.sideInitialized = false;
    }
  }

  /** 套用或清除 3 秒自然站立動態校準參數（個人化體型比例與角度偏移補償） */
  public setCalibration(profile: CalibrationProfile | null): void {
    this.calibration = profile;
  }

  public reset(): void {
    this.repCount = 0;
    this.stage = 'IDLE';
    this.lowVisFrames = 0;
    this.transientWarnings.clear();
    this.clearLastValidCache();
    if (this.sideMode === 'auto') {
      this.sideInitialized = false;
    }
  }

  protected clearLastValidCache(): void {
    this.lastValidPrimaryAngle = null;
    this.lastValidSecondaryAngle = null;
    this.lastValidExtraAngle = null;
    this.lastValidProgress = 0;
    this.lastValidIsFormValid = true;
    this.lastValidFaultSegments = [];
  }

  protected createRepRecord(params: {
    repNumber: number | null;
    isCompleted: boolean;
    activeSide: ActiveSide;
    videoTimeSec: number | null;
    durationSec: number;
    peakPrimaryAngle: number;
    maxSecondaryAngle: number;
    quality: RepQuality;
    issueCodes: string[];
    adviceZh: string;
  }): RepRecord {
    this.repRecordSeq += 1;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const timestamp = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

    return {
      id: `${this.exerciseKey}_${Date.now()}_${this.repRecordSeq}`,
      repNumber: params.repNumber,
      isCompleted: params.isCompleted,
      exerciseKey: this.exerciseKey,
      exerciseNameZh: this.exerciseNameZh,
      activeSide: params.activeSide,
      timestamp,
      videoTimeSec: params.videoTimeSec,
      durationSec: Math.max(0.1, Number(params.durationSec.toFixed(2))),
      peakPrimaryAngle: Number(params.peakPrimaryAngle.toFixed(1)),
      maxSecondaryAngle: Number(params.maxSecondaryAngle.toFixed(1)),
      quality: params.quality,
      issueCodes: params.issueCodes,
      adviceZh: params.adviceZh,
    };
  }

  protected static getPrimaryAdviceForIssue(code: string): string {
    return WARNINGS[code]?.adviceZh ?? '請保持核心穩定並控制動作節奏。';
  }

  protected selectActiveSide(
    landmarks: LandmarksMap,
    leftIds: readonly number[],
    rightIds: readonly number[],
    minVisibility = MIN_LANDMARK_VISIBILITY,
  ): { side: ActiveSide; coreIds: readonly number[] } {
    if (this.sideMode === 'left') {
      this.activeSide = 'left';
      return { side: 'left', coreIds: leftIds };
    }
    if (this.sideMode === 'right') {
      this.activeSide = 'right';
      return { side: 'right', coreIds: rightIds };
    }

    const leftMean = BaseExercise.meanVisibility(landmarks, leftIds);
    const rightMean = BaseExercise.meanVisibility(landmarks, rightIds);
    const leftValid = BaseExercise.minVisibility(landmarks, leftIds) >= minVisibility;
    const rightValid = BaseExercise.minVisibility(landmarks, rightIds) >= minVisibility;

    if (leftValid && !rightValid) {
      this.activeSide = 'left';
      this.sideInitialized = true;
    } else if (rightValid && !leftValid) {
      this.activeSide = 'right';
      this.sideInitialized = true;
    } else if (!leftValid && !rightValid) {
      this.activeSide = rightMean > leftMean ? 'right' : 'left';
      this.sideInitialized = true;
    } else if (!this.sideInitialized) {
      this.activeSide = rightMean > leftMean ? 'right' : 'left';
      this.sideInitialized = true;
    } else {
      if (this.activeSide === 'left' && rightMean - leftMean > SIDE_SWITCH_HYSTERESIS) {
        this.activeSide = 'right';
      } else if (this.activeSide === 'right' && leftMean - rightMean > SIDE_SWITCH_HYSTERESIS) {
        this.activeSide = 'left';
      }
    }

    const coreIds = this.activeSide === 'left' ? leftIds : rightIds;
    return { side: this.activeSide, coreIds };
  }

  public static meanVisibility(
    landmarks: LandmarksMap | null,
    ids: readonly number[],
  ): number {
    if (!landmarks || ids.length === 0) return 0;
    let sum = 0;
    for (const id of ids) {
      const pt = landmarks[id];
      if (pt) sum += pt.visibility;
    }
    return sum / ids.length;
  }

  public static minVisibility(
    landmarks: LandmarksMap | null,
    ids: readonly number[],
  ): number {
    if (!landmarks || ids.length === 0) return 0;
    let minVis = 1.0;
    for (const id of ids) {
      const pt = landmarks[id];
      const vis = pt ? pt.visibility : 0;
      if (vis < minVis) minVis = vis;
    }
    return minVis;
  }

  protected areLandmarksVisible(
    landmarks: LandmarksMap | null,
    requiredIds: readonly number[],
    minVisibility = MIN_LANDMARK_VISIBILITY,
  ): boolean {
    if (!landmarks || requiredIds.length === 0) return false;
    return BaseExercise.minVisibility(landmarks, requiredIds) >= minVisibility;
  }

  protected getMissingJoints(
    landmarks: LandmarksMap | null,
    requiredIds: readonly number[],
    minVisibility = MIN_LANDMARK_VISIBILITY,
  ): MissingJointInfo[] {
    if (!landmarks || Object.keys(landmarks).length === 0) {
      return [{ id: -1, nameZh: '未偵測到人物', nameEn: 'Pose', visibility: 0 }];
    }

    const missing: MissingJointInfo[] = [];
    for (const id of requiredIds) {
      const pt = landmarks[id];
      const vis = pt ? pt.visibility : 0;
      if (!pt || vis < minVisibility) {
        const meta = LANDMARK_NAMES[id] ?? { zh: `關節${id}`, en: `Joint${id}` };
        missing.push({
          id,
          nameZh: meta.zh,
          nameEn: meta.en,
          visibility: vis,
        });
      }
    }

    missing.sort((a, b) => a.visibility - b.visibility);
    return missing;
  }

  protected recordValidFeedback(feedback: ExerciseFeedback): ExerciseFeedback {
    this.lowVisFrames = 0;
    this.lastValidPrimaryAngle = feedback.primaryAngle;
    this.lastValidSecondaryAngle = feedback.secondaryAngle;
    this.lastValidExtraAngle = feedback.extraAngle ?? null;
    this.lastValidProgress = feedback.progress;
    this.lastValidIsFormValid = feedback.isFormValid;
    this.lastValidFaultSegments = [...feedback.faultSegments];
    return feedback;
  }

  protected handleLowVisibilityWithGrace(
    landmarks: LandmarksMap | null,
    coreIds: readonly number[],
    lowVisWarning: WarningItem,
    resetPhaseCallback: () => void,
  ): ExerciseFeedback {
    this.lowVisFrames += 1;
    const missingJoints = this.getMissingJoints(landmarks, coreIds);

    if (this.lowVisFrames <= MAX_MISSING_FRAMES) {
      const activeTransients = this.collectTransientWarnings();
      const isValid = this.lastValidIsFormValid && activeTransients.length === 0;
      return {
        exerciseKey: this.exerciseKey,
        exerciseNameZh: this.exerciseNameZh,
        repCount: this.repCount,
        stage: this.stage,
        primaryAngle: this.lastValidPrimaryAngle,
        secondaryAngle: this.lastValidSecondaryAngle,
        extraAngle: this.lastValidExtraAngle,
        progress: this.lastValidProgress,
        isFormValid: isValid,
        warnings: activeTransients,
        activeSide: this.activeSide,
        coreLandmarkIds: coreIds,
        faultSegments: [...this.lastValidFaultSegments],
        missingJoints,
        lowVisFrames: this.lowVisFrames,
        completedRep: null,
      };
    }

    resetPhaseCallback();
    this.clearLastValidCache();

    return {
      exerciseKey: this.exerciseKey,
      exerciseNameZh: this.exerciseNameZh,
      repCount: this.repCount,
      stage: this.stage,
      primaryAngle: null,
      secondaryAngle: null,
      extraAngle: null,
      progress: 0,
      isFormValid: false,
      warnings: [lowVisWarning],
      activeSide: this.activeSide,
      coreLandmarkIds: coreIds,
      faultSegments: [],
      missingJoints,
      lowVisFrames: this.lowVisFrames,
      completedRep: null,
    };
  }

  protected triggerTransientWarning(
    warning: WarningItem,
    durationMs = TRANSIENT_WARNING_DURATION_MS,
  ): void {
    this.transientWarnings.set(warning.code, {
      item: warning,
      expireAt: performance.now() + durationMs,
    });
  }

  protected clearTransientWarning(code: string): void {
    this.transientWarnings.delete(code);
  }

  protected collectTransientWarnings(): WarningItem[] {
    if (this.transientWarnings.size === 0) return [];
    const now = performance.now();
    const active: WarningItem[] = [];
    for (const [code, entry] of this.transientWarnings.entries()) {
      if (now >= entry.expireAt) {
        this.transientWarnings.delete(code);
      } else {
        active.push(entry.item);
      }
    }
    return active;
  }
}
