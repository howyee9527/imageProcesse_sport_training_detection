/**
 * 健身動作分析器抽象基底類別（BaseExercise）。
 *
 * 1:1 移植原 Python 版本重構後之核心防呆與自適應邏輯：
 * 1. 單側自適應偵測（Left / Right Auto-Select）：
 *    分別計算左右兩側必要關節的平均 Visibility 與最低 Visibility；
 *    當其中一側完整入鏡（最低 >= 0.5）而另一側被遮擋時，零遲滯立即切換至有效側。
 * 2. 依動作分流檢查必要關節點：不再強制全局全身入鏡。
 * 3. 15 幀連續掉幀防抖寬限緩衝（Grace Period）：
 *    連續掉幀 <= 15 幀時沿用上一幀有效角度與進度、不中斷計數、不跳出大紅警告；
 *    連續超過 15 幀才重置半程狀態回 IDLE（保留累計次數）並顯示調整鏡頭警告與具體缺失部位。
 */

import {
  LANDMARK_NAMES,
  MAX_MISSING_FRAMES,
  MIN_LANDMARK_VISIBILITY,
  SIDE_SWITCH_HYSTERESIS,
  TRANSIENT_WARNING_DURATION_MS,
} from '../config/constants';
import type {
  ActiveSide,
  ExerciseFeedback,
  ExerciseKey,
  ExerciseStage,
  LandmarksMap,
  MissingJointInfo,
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

  private transientWarnings = new Map<string, { item: WarningItem; expireAt: number }>();

  // 寬限緩衝期（1 ~ 15 幀）沿用之上一次有效偵測快取，防止單幀反光或模糊造成畫面閃爍
  private lastValidPrimaryAngle: number | null = null;
  private lastValidSecondaryAngle: number | null = null;
  private lastValidProgress = 0;
  private lastValidIsFormValid = true;
  private lastValidFaultSegments: Array<[number, number]> = [];

  constructor(sideMode: SideMode = 'auto') {
    this.sideMode = sideMode;
    this.activeSide = sideMode === 'auto' ? 'left' : sideMode;
    this.sideInitialized = sideMode !== 'auto';
  }

  public abstract update(landmarks: LandmarksMap | null): ExerciseFeedback;

  public setSideMode(mode: SideMode): void {
    this.sideMode = mode;
    if (mode !== 'auto') {
      this.activeSide = mode;
      this.sideInitialized = true;
    } else {
      this.sideInitialized = false;
    }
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
    this.lastValidProgress = 0;
    this.lastValidIsFormValid = true;
    this.lastValidFaultSegments = [];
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
      // 僅左側達標（右側被遮擋或出框），無遲滯立即切至左側
      this.activeSide = 'left';
      this.sideInitialized = true;
    } else if (rightValid && !leftValid) {
      // 僅右側達標（左側被遮擋或出框），無遲滯立即切至右側
      this.activeSide = 'right';
      this.sideInitialized = true;
    } else if (!leftValid && !rightValid) {
      // 兩側皆未達標時，取平均可見度較高側，方便 Debug 指出最接近達標側還缺哪個部位
      this.activeSide = rightMean > leftMean ? 'right' : 'left';
      this.sideInitialized = true;
    } else if (!this.sideInitialized) {
      this.activeSide = rightMean > leftMean ? 'right' : 'left';
      this.sideInitialized = true;
    } else {
      // 兩側皆達標：另一側平均分數高出微小遲滯門檻（0.05）即切換，防止正面微幅跳動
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
        progress: this.lastValidProgress,
        isFormValid: isValid,
        warnings: activeTransients,
        activeSide: this.activeSide,
        coreLandmarkIds: coreIds,
        faultSegments: [...this.lastValidFaultSegments],
        missingJoints,
        lowVisFrames: this.lowVisFrames,
      };
    }

    // 連續掉幀超過 15 幀門檻：重置半程狀態回 IDLE（保留累計次數）並顯示調整鏡頭警告
    resetPhaseCallback();
    this.clearLastValidCache();

    return {
      exerciseKey: this.exerciseKey,
      exerciseNameZh: this.exerciseNameZh,
      repCount: this.repCount,
      stage: this.stage,
      primaryAngle: null,
      secondaryAngle: null,
      progress: 0,
      isFormValid: false,
      warnings: [lowVisWarning],
      activeSide: this.activeSide,
      coreLandmarkIds: coreIds,
      faultSegments: [],
      missingJoints,
      lowVisFrames: this.lowVisFrames,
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
