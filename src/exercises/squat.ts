/**
 * 深蹲（Squat）幾何判定、狀態機與錯誤姿勢糾正模組。
 *
 * 1:1 移植原 Python 版本邏輯：
 * - 必要關節點（僅單側肩、髖、膝、踝，不檢查手腕或臉部）
 * - 主要角度：膝關節夾角（髖—膝—踝）
 * - 輔助角度：軀幹前傾角（髖指向肩向量與垂直向上軸之夾角）
 * - 狀態轉移：IDLE -> UP (>=160° 連續 3 幀) -> DOWN (<=100° 連續 3 幀) -> UP (>=160° 連續 3 幀，計數 +1)
 */

import {
  EPSILON,
  MIN_LANDMARK_VISIBILITY,
  SQUAT_BOTTOM_ANGLE,
  SQUAT_LEFT_IDS,
  SQUAT_MIN_HOLD_FRAMES,
  SQUAT_RETURN_STAND_ANGLE,
  SQUAT_RIGHT_IDS,
  SQUAT_SHALLOW_MAX_ANGLE,
  SQUAT_STAND_ANGLE,
  SQUAT_TORSO_MAX_ANGLE,
  WARNINGS,
} from '../config/constants';
import type {
  ExerciseFeedback,
  ExerciseKey,
  LandmarksMap,
  SideMode,
  WarningItem,
} from '../types/fitness';
import { calculateAngle, calculateVerticalAngle } from '../utils/geometry';
import { BaseExercise } from './baseExercise';

export class SquatAnalyzer extends BaseExercise {
  public readonly exerciseKey: ExerciseKey = 'squat';
  public readonly exerciseNameZh = '深蹲';

  private standHold = 0;
  private bottomHold = 0;
  private torsoLeanHold = 0;
  private minKneeInUp = 180.0;

  constructor(sideMode: SideMode = 'auto') {
    super(sideMode);
  }

  public override reset(): void {
    super.reset();
    this.resetPhaseCounters();
  }

  private resetPhaseCounters = (): void => {
    this.stage = 'IDLE';
    this.standHold = 0;
    this.bottomHold = 0;
    this.torsoLeanHold = 0;
    this.minKneeInUp = 180.0;
  };

  public update(landmarks: LandmarksMap | null): ExerciseFeedback {
    if (!landmarks) {
      const fallbackIds = this.activeSide === 'left' ? SQUAT_LEFT_IDS : SQUAT_RIGHT_IDS;
      return this.handleLowVisibilityWithGrace(
        null,
        fallbackIds,
        WARNINGS.LOW_VIS_SQUAT,
        this.resetPhaseCounters,
      );
    }

    const { side, coreIds } = this.selectActiveSide(
      landmarks,
      SQUAT_LEFT_IDS,
      SQUAT_RIGHT_IDS,
      MIN_LANDMARK_VISIBILITY,
    );

    if (!this.areLandmarksVisible(landmarks, coreIds, MIN_LANDMARK_VISIBILITY)) {
      return this.handleLowVisibilityWithGrace(
        landmarks,
        coreIds,
        WARNINGS.LOW_VIS_SQUAT,
        this.resetPhaseCounters,
      );
    }

    const [shoulderId, hipId, kneeId, ankleId] = coreIds;
    const shoulder = landmarks[shoulderId];
    const hip = landmarks[hipId];
    const knee = landmarks[kneeId];
    const ankle = landmarks[ankleId];

    // 1. 計算主要角（膝關節夾角）與輔助角（軀幹前傾角）
    const kneeAngle = calculateAngle(hip, knee, ankle);
    const torsoAngle = calculateVerticalAngle(hip, shoulder, true);

    // 2. 計算下蹲深度進度百分比：160° -> 0%, 100° -> 100%
    const angleSpan = Math.max(EPSILON, SQUAT_STAND_ANGLE - SQUAT_BOTTOM_ANGLE);
    const rawProgress = ((SQUAT_STAND_ANGLE - kneeAngle) / angleSpan) * 100.0;
    const progress = Math.max(0.0, Math.min(100.0, rawProgress));

    const warnings: WarningItem[] = [];
    const faultSegments: Array<[number, number]> = [];
    let isFormValid = true;

    // 3. 檢查軀幹過度前傾（> 45° 連續 3 幀）
    if (torsoAngle > SQUAT_TORSO_MAX_ANGLE) {
      this.torsoLeanHold += 1;
    } else {
      this.torsoLeanHold = 0;
    }

    if (this.torsoLeanHold >= SQUAT_MIN_HOLD_FRAMES) {
      warnings.push(WARNINGS.TORSO_LEAN);
      faultSegments.push([shoulderId, hipId]);
      isFormValid = false;
    }

    // 4. 驅動深蹲狀態機（IDLE -> UP -> DOWN -> UP）
    if (this.stage === 'IDLE') {
      if (kneeAngle >= SQUAT_STAND_ANGLE) {
        this.standHold += 1;
        if (this.standHold >= SQUAT_MIN_HOLD_FRAMES) {
          this.stage = 'UP';
          this.standHold = 0;
          this.bottomHold = 0;
          this.minKneeInUp = kneeAngle;
        }
      } else {
        this.standHold = 0;
      }
    } else if (this.stage === 'UP') {
      this.minKneeInUp = Math.min(this.minKneeInUp, kneeAngle);

      if (kneeAngle <= SQUAT_BOTTOM_ANGLE) {
        this.bottomHold += 1;
        if (this.bottomHold >= SQUAT_MIN_HOLD_FRAMES) {
          this.stage = 'DOWN';
          this.bottomHold = 0;
          this.standHold = 0;
          this.minKneeInUp = 180.0;
          this.clearTransientWarning(WARNINGS.SHALLOW_SQUAT.code);
        }
      } else {
        this.bottomHold = 0;
        // 半程深蹲偵測：曾蹲至 <= 135° 但未達標進入 DOWN，即折返回升至 >= 155°
        if (
          this.minKneeInUp <= SQUAT_SHALLOW_MAX_ANGLE &&
          kneeAngle >= SQUAT_RETURN_STAND_ANGLE
        ) {
          this.triggerTransientWarning(WARNINGS.SHALLOW_SQUAT);
          this.minKneeInUp = kneeAngle;
        }
      }
    } else if (this.stage === 'DOWN') {
      if (kneeAngle >= SQUAT_STAND_ANGLE) {
        this.standHold += 1;
        if (this.standHold >= SQUAT_MIN_HOLD_FRAMES) {
          this.repCount += 1;
          this.stage = 'UP';
          this.standHold = 0;
          this.bottomHold = 0;
          this.minKneeInUp = kneeAngle;
        }
      } else {
        this.standHold = 0;
      }
    }

    for (const tw of this.collectTransientWarnings()) {
      if (!warnings.some((w) => w.code === tw.code)) {
        warnings.push(tw);
      }
      isFormValid = false;
    }

    return this.recordValidFeedback({
      exerciseKey: this.exerciseKey,
      exerciseNameZh: this.exerciseNameZh,
      repCount: this.repCount,
      stage: this.stage,
      primaryAngle: kneeAngle,
      secondaryAngle: torsoAngle,
      progress,
      isFormValid,
      warnings,
      activeSide: side,
      coreLandmarkIds: coreIds,
      faultSegments,
      missingJoints: [],
      lowVisFrames: 0,
    });
  }
}
