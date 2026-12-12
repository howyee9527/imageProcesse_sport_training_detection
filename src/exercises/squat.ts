/**
 * 深蹲（Squat）幾何判定、狀態機與生物力學姿勢糾正模組。
 *
 * - 必要關節點（單側自適應，不檢查手腕或臉部）：肩、髖、膝、踝
 * - 深度計數狀態機：IDLE -> UP (>=160° 連續 3 幀) -> DOWN (<=100° 連續 3 幀) -> UP (>=160° 連續 3 幀，計數 +1)
 * - 即時生物力學檢測（依優先級排序顯示最關鍵一條提示）：
 *   1. 膝蓋內扣（Knee Valgus）：雙側膝/踝可見度 > 0.5 時自動啟用，下蹲時雙膝寬 < 雙踝寬 * 0.85
 *   2. 軀幹過度前傾（Torso Lean）：下蹲時肩—髖連線與垂直線夾角 > 45°
 *   3. 重心前移 / 屁股後坐（Hip-Knee Alignment）：側面視角膝蓋相對腳踝水平前推 > 0.4 * 小腿長且髖部下沉不足
 *   4. 半程深蹲（Shallow Squat）：曾下蹲 <= 135° 但未達 100° 即折返回升 >= 155°
 */

import {
  EPSILON,
  MIN_LANDMARK_VISIBILITY,
  SQUAT_BOTTOM_ANGLE,
  SQUAT_HIP_INSUFFICIENT_DROP_RATIO,
  SQUAT_KNEE_FORWARD_RATIO,
  SQUAT_LEFT_IDS,
  SQUAT_MIN_HOLD_FRAMES,
  SQUAT_RETURN_STAND_ANGLE,
  SQUAT_RIGHT_IDS,
  SQUAT_SHALLOW_MAX_ANGLE,
  SQUAT_SQUATTING_ANGLE,
  SQUAT_STAND_ANGLE,
  SQUAT_TORSO_MAX_ANGLE,
  SQUAT_VALGUS_MIN_ANKLE_WIDTH_PX,
  SQUAT_VALGUS_RATIO,
  SQUAT_WARNING_PRIORITY,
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
  private kneeValgusHold = 0;
  private weightForwardHold = 0;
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
    this.kneeValgusHold = 0;
    this.weightForwardHold = 0;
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

    // 3. 驅動深蹲深度計數狀態機（IDLE -> UP -> DOWN -> UP）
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

    // 4. 下蹲階段即時生物力學姿勢檢測（進入下蹲階段 kneeAngle < 145° 或處於 DOWN 底部）
    const isSquatting =
      this.stage === 'DOWN' || (this.stage === 'UP' && kneeAngle < SQUAT_SQUATTING_ANGLE);

    const candidateWarnings: WarningItem[] = [];
    const segmentsByCode: Record<string, Array<[number, number]>> = {};

    // (A) 膝蓋內扣檢測（Knee Valgus：左右雙側膝蓋與腳踝可見度皆 > 0.5 時自動啟用）
    const leftKnee = landmarks[25];
    const rightKnee = landmarks[26];
    const leftAnkle = landmarks[27];
    const rightAnkle = landmarks[28];
    const bothLegsVisible = Boolean(
      leftKnee &&
        rightKnee &&
        leftAnkle &&
        rightAnkle &&
        leftKnee.visibility > MIN_LANDMARK_VISIBILITY &&
        rightKnee.visibility > MIN_LANDMARK_VISIBILITY &&
        leftAnkle.visibility > MIN_LANDMARK_VISIBILITY &&
        rightAnkle.visibility > MIN_LANDMARK_VISIBILITY,
    );

    if (isSquatting && bothLegsVisible) {
      const ankleWidth = Math.abs(leftAnkle.x - rightAnkle.x);
      const kneeWidth = Math.abs(leftKnee.x - rightKnee.x);
      if (
        ankleWidth >= SQUAT_VALGUS_MIN_ANKLE_WIDTH_PX &&
        kneeWidth < ankleWidth * SQUAT_VALGUS_RATIO
      ) {
        this.kneeValgusHold += 1;
      } else {
        this.kneeValgusHold = 0;
      }
    } else {
      this.kneeValgusHold = 0;
    }

    if (this.kneeValgusHold >= SQUAT_MIN_HOLD_FRAMES) {
      candidateWarnings.push(WARNINGS.KNEE_VALGUS);
      segmentsByCode[WARNINGS.KNEE_VALGUS.code] = [
        [23, 25],
        [25, 27],
        [24, 26],
        [26, 28],
      ];
    }

    // (B) 軀幹過度前傾檢測（Torso Lean Angle：下蹲時肩—髖連線與垂直線夾角 > 45°）
    if (isSquatting && torsoAngle > SQUAT_TORSO_MAX_ANGLE) {
      this.torsoLeanHold += 1;
    } else {
      this.torsoLeanHold = 0;
    }

    if (this.torsoLeanHold >= SQUAT_MIN_HOLD_FRAMES) {
      candidateWarnings.push(WARNINGS.TORSO_LEAN);
      segmentsByCode[WARNINGS.TORSO_LEAN.code] = [[shoulderId, hipId]];
    }

    // (C) 重心前移 / 屁股後坐引導（Hip-Knee Alignment：側面視角膝蓋前推 > 0.4 * 小腿長且髖部下沉不足）
    if (isSquatting) {
      const shinLength = Math.hypot(knee.x - ankle.x, knee.y - ankle.y);
      const kneeForwardDist = Math.abs(knee.x - ankle.x);
      // 側面深蹲幾何特徵：膝蓋相對於髖部與腳踝朝同一側前凸
      const isSideForwardPush = (knee.x - hip.x) * (knee.x - ankle.x) > 0;
      // Canvas Y 軸向下：knee.y - hip.y 愈大代表髖部停在較高位置（尚未充分後坐下沉）
      const isHipDropInsufficient =
        kneeAngle > SQUAT_BOTTOM_ANGLE &&
        knee.y - hip.y > shinLength * SQUAT_HIP_INSUFFICIENT_DROP_RATIO;

      if (
        shinLength > EPSILON &&
        isSideForwardPush &&
        kneeForwardDist > shinLength * SQUAT_KNEE_FORWARD_RATIO &&
        isHipDropInsufficient
      ) {
        this.weightForwardHold += 1;
      } else {
        this.weightForwardHold = 0;
      }
    } else {
      this.weightForwardHold = 0;
    }

    if (this.weightForwardHold >= SQUAT_MIN_HOLD_FRAMES) {
      candidateWarnings.push(WARNINGS.WEIGHT_FORWARD);
      segmentsByCode[WARNINGS.WEIGHT_FORWARD.code] = [
        [hipId, kneeId],
        [kneeId, ankleId],
      ];
    }

    // (D) 合併仍在顯示時效內之暫態錯誤（如半程深蹲）
    for (const tw of this.collectTransientWarnings()) {
      if (!candidateWarnings.some((w) => w.code === tw.code)) {
        candidateWarnings.push(tw);
      }
    }

    // 5. 依優先級排序（膝蓋內扣 > 背部前傾 > 重心前移 > 蹲得不夠深），僅顯示最關鍵的一條提示
    candidateWarnings.sort(
      (a, b) =>
        (SQUAT_WARNING_PRIORITY[a.code] ?? 99) - (SQUAT_WARNING_PRIORITY[b.code] ?? 99),
    );

    const topWarning = candidateWarnings[0] ?? null;
    const warnings: WarningItem[] = topWarning ? [topWarning] : [];
    const faultSegments: Array<[number, number]> = topWarning
      ? (segmentsByCode[topWarning.code] ?? [])
      : [];
    const isFormValid = warnings.length === 0;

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
