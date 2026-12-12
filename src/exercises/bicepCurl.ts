/**
 * 二頭肌彎舉（Bicep Curl）幾何判定、狀態機與錯誤姿勢糾正模組。
 *
 * 1:1 移植原 Python 版本邏輯：
 * - 必要關節點（僅單側上半身：肩、肘、腕、髖，絕對不檢查膝蓋與腳踝，適合坐姿或半身鏡頭測試）
 * - 主要角度：肘關節夾角（肩—肘—腕）
 * - 輔助角度：大臂穩定度夾角（髖—肩—肘），衡量上臂相對軀幹前後晃動幅度
 * - 狀態轉移：IDLE -> DOWN (>=155° 連續 3 幀) -> UP (<=45° 連續 3 幀) -> DOWN (>=155° 連續 3 幀，計數 +1)
 */

import {
  CURL_EXTEND_ANGLE,
  CURL_FLEX_ANGLE,
  CURL_HALF_REP_ANGLE,
  CURL_LEFT_IDS,
  CURL_MIN_HOLD_FRAMES,
  CURL_RETURN_EXTEND_ANGLE,
  CURL_RIGHT_IDS,
  CURL_UPPER_ARM_MAX_ANGLE,
  EPSILON,
  MIN_LANDMARK_VISIBILITY,
  WARNINGS,
} from '../config/constants';
import type {
  ExerciseFeedback,
  ExerciseKey,
  LandmarksMap,
  SideMode,
  WarningItem,
} from '../types/fitness';
import { calculateAngle } from '../utils/geometry';
import { BaseExercise } from './baseExercise';

export class BicepCurlAnalyzer extends BaseExercise {
  public readonly exerciseKey: ExerciseKey = 'curl';
  public readonly exerciseNameZh = '二頭肌彎舉';

  private extendHold = 0;
  private flexHold = 0;
  private elbowSwingHold = 0;
  private minElbowInDown = 180.0;

  constructor(sideMode: SideMode = 'auto') {
    super(sideMode);
  }

  public override reset(): void {
    super.reset();
    this.resetPhaseCounters();
  }

  private resetPhaseCounters = (): void => {
    this.stage = 'IDLE';
    this.extendHold = 0;
    this.flexHold = 0;
    this.elbowSwingHold = 0;
    this.minElbowInDown = 180.0;
  };

  public update(landmarks: LandmarksMap | null): ExerciseFeedback {
    if (!landmarks) {
      const fallbackIds = this.activeSide === 'left' ? CURL_LEFT_IDS : CURL_RIGHT_IDS;
      return this.handleLowVisibilityWithGrace(
        null,
        fallbackIds,
        WARNINGS.LOW_VIS_CURL,
        this.resetPhaseCounters,
      );
    }

    const { side, coreIds } = this.selectActiveSide(
      landmarks,
      CURL_LEFT_IDS,
      CURL_RIGHT_IDS,
      MIN_LANDMARK_VISIBILITY,
    );

    if (!this.areLandmarksVisible(landmarks, coreIds, MIN_LANDMARK_VISIBILITY)) {
      return this.handleLowVisibilityWithGrace(
        landmarks,
        coreIds,
        WARNINGS.LOW_VIS_CURL,
        this.resetPhaseCounters,
      );
    }

    const [shoulderId, elbowId, wristId, hipId] = coreIds;
    const shoulder = landmarks[shoulderId];
    const elbow = landmarks[elbowId];
    const wrist = landmarks[wristId];
    const hip = landmarks[hipId];

    // 1. 計算主要角（肘關節夾角）與輔助角（髖-肩-肘大臂穩定角）
    const elbowAngle = calculateAngle(shoulder, elbow, wrist);
    const upperArmAngle = calculateAngle(hip, shoulder, elbow);

    // 2. 計算彎舉收縮進度百分比：155° -> 0%, 45° -> 100%
    const angleSpan = Math.max(EPSILON, CURL_EXTEND_ANGLE - CURL_FLEX_ANGLE);
    const rawProgress = ((CURL_EXTEND_ANGLE - elbowAngle) / angleSpan) * 100.0;
    const progress = Math.max(0.0, Math.min(100.0, rawProgress));

    const warnings: WarningItem[] = [];
    const faultSegments: Array<[number, number]> = [];
    let isFormValid = true;

    // 3. 檢查大臂過度晃動借力（> 30° 連續 3 幀）
    if (upperArmAngle > CURL_UPPER_ARM_MAX_ANGLE) {
      this.elbowSwingHold += 1;
    } else {
      this.elbowSwingHold = 0;
    }

    if (this.elbowSwingHold >= CURL_MIN_HOLD_FRAMES) {
      warnings.push(WARNINGS.ELBOW_SWING);
      faultSegments.push([shoulderId, elbowId]);
      isFormValid = false;
    }

    // 4. 驅動彎舉狀態機（IDLE -> DOWN -> UP -> DOWN）
    if (this.stage === 'IDLE') {
      if (elbowAngle >= CURL_EXTEND_ANGLE) {
        this.extendHold += 1;
        if (this.extendHold >= CURL_MIN_HOLD_FRAMES) {
          this.stage = 'DOWN';
          this.extendHold = 0;
          this.flexHold = 0;
          this.minElbowInDown = elbowAngle;
        }
      } else {
        this.extendHold = 0;
      }
    } else if (this.stage === 'DOWN') {
      this.minElbowInDown = Math.min(this.minElbowInDown, elbowAngle);

      if (elbowAngle <= CURL_FLEX_ANGLE) {
        this.flexHold += 1;
        if (this.flexHold >= CURL_MIN_HOLD_FRAMES) {
          this.stage = 'UP';
          this.flexHold = 0;
          this.extendHold = 0;
          this.minElbowInDown = 180.0;
          this.clearTransientWarning(WARNINGS.INCOMPLETE_CURL.code);
        }
      } else {
        this.flexHold = 0;
        // 半程彎舉偵測：曾彎至 <= 110° 但未達頂點 UP，即折返下放回 >= 150°
        if (
          this.minElbowInDown <= CURL_HALF_REP_ANGLE &&
          elbowAngle >= CURL_RETURN_EXTEND_ANGLE
        ) {
          this.triggerTransientWarning(WARNINGS.INCOMPLETE_CURL);
          this.minElbowInDown = elbowAngle;
        }
      }
    } else if (this.stage === 'UP') {
      if (elbowAngle >= CURL_EXTEND_ANGLE) {
        this.extendHold += 1;
        if (this.extendHold >= CURL_MIN_HOLD_FRAMES) {
          this.repCount += 1;
          this.stage = 'DOWN';
          this.extendHold = 0;
          this.flexHold = 0;
          this.minElbowInDown = elbowAngle;
        }
      } else {
        this.extendHold = 0;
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
      primaryAngle: elbowAngle,
      secondaryAngle: upperArmAngle,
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
