/**
 * 深蹲（Squat）幾何判定、狀態機、生物力學姿勢糾正與動作紀錄模組。
 *
 * - 必要關節點（單側自適應，不檢查手腕或臉部）：肩、髖、膝、踝
 * - 深度計數狀態機：IDLE -> UP (>=160° 連續 3 幀) -> DOWN (<=100° 連續 3 幀) -> UP (>=160° 連續 3 幀，計數 +1)
 * - 即時生物力學檢測（依優先級排序）：
 *   1. 膝蓋內扣（Knee Valgus）：雙側膝/踝可見度 > 0.5 時自動啟用，下蹲時雙膝寬 < 雙踝寬 * 0.85
 *   2. 軀幹過度前傾（Torso Lean）：下蹲時肩—髖連線與垂直線夾角 > 45°
 *   3. 重心前移 / 屁股後坐（Hip-Knee Alignment）：側面視角膝蓋相對腳踝水平前推 > 0.4 * 小腿長且髖部下沉不足
 *   4. 半程深蹲（Shallow Squat）：曾下蹲 <= 135° 但未達 100° 即折返回升 >= 155°
 *   5. 動作節奏過快（Fast Tempo）：完整深蹲耗時低於 1.2 秒
 * - 每一下動作完成或半程折返時自動產生 RepRecord（含最低膝角、最大軀幹前傾角、耗時與具體改善建議）。
 */

import {
  EPSILON,
  MIN_LANDMARK_VISIBILITY,
  SQUAT_BOTTOM_ANGLE,
  SQUAT_HIP_INSUFFICIENT_DROP_RATIO,
  SQUAT_KNEE_FORWARD_RATIO,
  SQUAT_LEFT_IDS,
  SQUAT_MIN_HOLD_FRAMES,
  SQUAT_MIN_REP_DURATION_SEC,
  SQUAT_RETURN_STAND_ANGLE,
  SQUAT_RIGHT_IDS,
  SQUAT_SHALLOW_MAX_ANGLE,
  SQUAT_SQUATTING_ANGLE,
  SQUAT_STAND_ANGLE,
  SQUAT_STAND_HYSTERESIS,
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
  RepRecord,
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

  // 單次深蹲遙測追蹤（供完成動作或半程折返時產生紀錄與改善建議）
  private repStartTimeMs: number | null = null;
  private repStartVideoSec: number | null = null;
  private repMinKnee = 180.0;
  private repMaxTorso = 0.0;
  private repIssues = new Set<string>();

  constructor(sideMode: SideMode = 'auto') {
    super(sideMode);
  }

  public override reset(): void {
    super.reset();
    this.resetPhaseCounters();
  }

  private resetRepTelemetry(): void {
    this.repStartTimeMs = null;
    this.repStartVideoSec = null;
    this.repMinKnee = 180.0;
    this.repMaxTorso = 0.0;
    this.repIssues.clear();
  }

  private resetPhaseCounters = (): void => {
    this.stage = 'IDLE';
    this.standHold = 0;
    this.bottomHold = 0;
    this.torsoLeanHold = 0;
    this.kneeValgusHold = 0;
    this.weightForwardHold = 0;
    this.minKneeInUp = 180.0;
    this.resetRepTelemetry();
  };

  private computeRepDurationSec(videoTimeSec: number | null): number {
    if (
      videoTimeSec !== null &&
      this.repStartVideoSec !== null &&
      videoTimeSec >= this.repStartVideoSec
    ) {
      return Math.max(0.1, videoTimeSec - this.repStartVideoSec);
    }
    if (this.repStartTimeMs !== null) {
      return Math.max(0.1, (performance.now() - this.repStartTimeMs) / 1000);
    }
    return 1.5;
  }

  private buildSquatAdvice(
    isCompleted: boolean,
    minKnee: number,
    maxTorso: number,
    durationSec: number,
    issueCodes: string[],
  ): string {
    if (!isCompleted) {
      return `此次僅下蹲至 ${minKnee.toFixed(0)}°（未達 ${SQUAT_BOTTOM_ANGLE}° 標準），建議放慢下蹲並將臀部再往後下方沉至大腿平行地面。`;
    }
    if (issueCodes.length === 0) {
      return `深度達標（最低膝角 ${minKnee.toFixed(0)}°）、軀幹穩定（最大前傾 ${maxTorso.toFixed(0)}°）、節奏 ${durationSec.toFixed(1)} 秒，動作非常標準！`;
    }

    const sorted = [...issueCodes].sort(
      (a, b) => (SQUAT_WARNING_PRIORITY[a] ?? 99) - (SQUAT_WARNING_PRIORITY[b] ?? 99),
    );
    const primaryCode = sorted[0];
    if (primaryCode === WARNINGS.TORSO_LEAN.code) {
      return `最大軀幹前傾達 ${maxTorso.toFixed(0)}°（建議 ≤ ${SQUAT_TORSO_MAX_ANGLE}°）。${WARNINGS.TORSO_LEAN.adviceZh}`;
    }
    if (primaryCode === WARNINGS.FAST_TEMPO_SQUAT.code) {
      return `單次耗時僅 ${durationSec.toFixed(1)} 秒偏快。${WARNINGS.FAST_TEMPO_SQUAT.adviceZh}`;
    }
    return BaseExercise.getPrimaryAdviceForIssue(primaryCode);
  }

  public update(
    landmarks: LandmarksMap | null,
    videoTimeSec: number | null = null,
  ): ExerciseFeedback {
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

    // 1. 計算主要角（膝關節夾角）與輔助角（軀幹前傾角），並套用個人化校準閾值
    const kneeAngle = calculateAngle(hip, knee, ankle);
    const torsoAngle = calculateVerticalAngle(hip, shoulder, true);
    const effectiveStandAngle = this.calibration?.adjustedSquatStandAngle ?? SQUAT_STAND_ANGLE;
    const effectiveReturnStandAngle = effectiveStandAngle - SQUAT_STAND_HYSTERESIS;
    const effectiveTorsoMax = this.calibration?.adjustedSquatTorsoMax ?? SQUAT_TORSO_MAX_ANGLE;

    // 2. 計算下蹲深度進度百分比：站立基準角 -> 0%, 100° -> 100%
    const angleSpan = Math.max(EPSILON, effectiveStandAngle - SQUAT_BOTTOM_ANGLE);
    const rawProgress = ((effectiveStandAngle - kneeAngle) / angleSpan) * 100.0;
    const progress = Math.max(0.0, Math.min(100.0, rawProgress));

    // 3. 記錄單次深蹲啟動時機與極值
    const isActivelyMoving =
      this.stage === 'DOWN' || (this.stage === 'UP' && kneeAngle < SQUAT_SQUATTING_ANGLE);
    if (isActivelyMoving) {
      if (this.repStartTimeMs === null) {
        this.repStartTimeMs = performance.now();
        this.repStartVideoSec = videoTimeSec;
      }
      this.repMinKnee = Math.min(this.repMinKnee, kneeAngle);
      this.repMaxTorso = Math.max(this.repMaxTorso, torsoAngle);
    }

    // 4. 下蹲階段即時生物力學姿勢檢測（進入下蹲階段 kneeAngle < 145° 或處於 DOWN 底部）
    const candidateWarnings: WarningItem[] = [];
    const segmentsByCode: Record<string, Array<[number, number]>> = {};

    // (A) 膝蓋內扣檢測（Knee Valgus）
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

    if (isActivelyMoving && bothLegsVisible) {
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
      this.repIssues.add(WARNINGS.KNEE_VALGUS.code);
      segmentsByCode[WARNINGS.KNEE_VALGUS.code] = [
        [23, 25],
        [25, 27],
        [24, 26],
        [26, 28],
      ];
    }

    // (B) 軀幹過度前傾檢測（動態個人化上限，預設 45°）
    if (isActivelyMoving && torsoAngle > effectiveTorsoMax) {
      this.torsoLeanHold += 1;
    } else {
      this.torsoLeanHold = 0;
    }

    if (this.torsoLeanHold >= SQUAT_MIN_HOLD_FRAMES) {
      candidateWarnings.push(WARNINGS.TORSO_LEAN);
      this.repIssues.add(WARNINGS.TORSO_LEAN.code);
      segmentsByCode[WARNINGS.TORSO_LEAN.code] = [[shoulderId, hipId]];
    }

    // (C) 重心前移 / 屁股後坐引導（Hip-Knee Alignment）
    if (isActivelyMoving) {
      const shinLength = Math.hypot(knee.x - ankle.x, knee.y - ankle.y);
      const kneeForwardDist = Math.abs(knee.x - ankle.x);
      const isSideForwardPush = (knee.x - hip.x) * (knee.x - ankle.x) > 0;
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
      this.repIssues.add(WARNINGS.WEIGHT_FORWARD.code);
      segmentsByCode[WARNINGS.WEIGHT_FORWARD.code] = [
        [hipId, kneeId],
        [kneeId, ankleId],
      ];
    }

    // 5. 驅動深蹲深度計數狀態機（IDLE -> UP -> DOWN -> UP）並產生動作紀錄
    let completedRep: RepRecord | null = null;

    if (this.stage === 'IDLE') {
      if (kneeAngle >= effectiveReturnStandAngle) {
        this.standHold += 1;
        if (this.standHold >= SQUAT_MIN_HOLD_FRAMES) {
          this.stage = 'UP';
          this.standHold = 0;
          this.bottomHold = 0;
          this.minKneeInUp = kneeAngle;
          this.resetRepTelemetry();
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
          const durationSec = this.computeRepDurationSec(videoTimeSec);
          const issues = [WARNINGS.SHALLOW_SQUAT.code, ...Array.from(this.repIssues)];
          completedRep = this.createRepRecord({
            repNumber: null,
            isCompleted: false,
            activeSide: side,
            videoTimeSec,
            durationSec,
            peakPrimaryAngle: this.minKneeInUp,
            maxSecondaryAngle: Math.max(this.repMaxTorso, torsoAngle),
            quality: 'incomplete',
            issueCodes: Array.from(new Set(issues)),
            adviceZh: this.buildSquatAdvice(
              false,
              this.minKneeInUp,
              Math.max(this.repMaxTorso, torsoAngle),
              durationSec,
              issues,
            ),
          });
          this.minKneeInUp = kneeAngle;
          this.resetRepTelemetry();
        }
      }
    } else if (this.stage === 'DOWN') {
      if (kneeAngle >= effectiveReturnStandAngle) {
        this.standHold += 1;
        if (this.standHold >= SQUAT_MIN_HOLD_FRAMES) {
          this.repCount += 1;
          const durationSec = this.computeRepDurationSec(videoTimeSec);
          if (durationSec < SQUAT_MIN_REP_DURATION_SEC) {
            this.repIssues.add(WARNINGS.FAST_TEMPO_SQUAT.code);
            this.triggerTransientWarning(WARNINGS.FAST_TEMPO_SQUAT);
          }

          const issueCodes = Array.from(this.repIssues);
          const peakKnee = Math.min(this.repMinKnee, kneeAngle);
          const maxTorso = Math.max(this.repMaxTorso, torsoAngle);

          completedRep = this.createRepRecord({
            repNumber: this.repCount,
            isCompleted: true,
            activeSide: side,
            videoTimeSec,
            durationSec,
            peakPrimaryAngle: peakKnee,
            maxSecondaryAngle: maxTorso,
            quality: issueCodes.length === 0 ? 'excellent' : 'warning',
            issueCodes,
            adviceZh: this.buildSquatAdvice(true, peakKnee, maxTorso, durationSec, issueCodes),
          });

          this.stage = 'UP';
          this.standHold = 0;
          this.bottomHold = 0;
          this.minKneeInUp = kneeAngle;
          this.resetRepTelemetry();
        }
      } else {
        this.standHold = 0;
      }
    }

    // (D) 合併仍在顯示時效內之暫態錯誤（如半程深蹲、節奏過快）
    for (const tw of this.collectTransientWarnings()) {
      if (!candidateWarnings.some((w) => w.code === tw.code)) {
        candidateWarnings.push(tw);
      }
    }

    // 6. 依優先級排序，顯示最關鍵的一條提示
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
      extraAngle: null,
      progress,
      isFormValid,
      warnings,
      activeSide: side,
      coreLandmarkIds: coreIds,
      faultSegments,
      missingJoints: [],
      lowVisFrames: 0,
      completedRep,
    });
  }
}
