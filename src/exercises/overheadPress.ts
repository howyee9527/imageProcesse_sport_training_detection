/**
 * 過頭肩推（Overhead Press）幾何判定、狀態機、姿勢糾正與動作紀錄模組。
 *
 * - 必要關節點（僅單側上半身：肩、肘、腕、髖，絕對不檢查下半身，支援坐姿與半身測試）
 * - 主要角度：肘關節夾角（肩—肘—腕）
 * - 輔助角度：軀幹直立傾角（髖指向肩向量與垂直向上軸之夾角）
 * - 狀態轉移：
 *   IDLE -> DOWN (手腕約在肩膀高度且肘角 < 100° 連續 3 幀)
 *        -> UP   (肘角 > 160° 且手腕高於肩膀 > 0.8 * 上臂長 連續 3 幀)
 *        -> DOWN (控制下放回起始點，計數 +1 並產生 RepRecord)
 */

import {
  EPSILON,
  MIN_LANDMARK_VISIBILITY,
  PRESS_HALF_REP_ELBOW_ANGLE,
  PRESS_LEFT_IDS,
  PRESS_MIN_HOLD_FRAMES,
  PRESS_MIN_REP_DURATION_SEC,
  PRESS_READY_ELBOW_ANGLE,
  PRESS_READY_UPPER_ARM_MAX_ANGLE,
  PRESS_READY_WRIST_Y_RATIO,
  PRESS_RETURN_HYSTERESIS,
  PRESS_RIGHT_IDS,
  PRESS_TOP_ELBOW_ANGLE,
  PRESS_TOP_UPPER_ARM_MIN_ANGLE,
  PRESS_TOP_WRIST_HEIGHT_RATIO,
  PRESS_TORSO_MAX_ANGLE,
  PRESS_VERTICAL_SLOPE_MAX_RATIO,
  PRESS_WARNING_PRIORITY,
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

export class OverheadPressAnalyzer extends BaseExercise {
  public readonly exerciseKey: ExerciseKey = 'press';
  public readonly exerciseNameZh = '過頭肩推';

  private readyHold = 0;
  private topHold = 0;
  private torsoLeanHold = 0;
  private alignmentHold = 0;
  private maxElbowInDown = 0.0;

  // 單次肩推遙測追蹤
  private repStartTimeMs: number | null = null;
  private repStartVideoSec: number | null = null;
  private repMaxElbow = 0.0;
  private repMaxTorsoLean = 0.0;
  private repMaxAlignmentRatio = 0.0;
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
    this.repMaxElbow = 0.0;
    this.repMaxTorsoLean = 0.0;
    this.repMaxAlignmentRatio = 0.0;
    this.repIssues.clear();
  }

  private resetPhaseCounters = (): void => {
    this.stage = 'IDLE';
    this.readyHold = 0;
    this.topHold = 0;
    this.torsoLeanHold = 0;
    this.alignmentHold = 0;
    this.maxElbowInDown = 0.0;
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
    return 1.6;
  }

  private buildPressAdvice(
    isCompleted: boolean,
    maxElbow: number,
    maxTorsoLean: number,
    maxAlignmentRatio: number,
    durationSec: number,
    issueCodes: string[],
  ): string {
    if (!isCompleted) {
      return `此次頂點肘關節僅推至 ${maxElbow.toFixed(0)}°（未達 > ${PRESS_TOP_ELBOW_ANGLE}° 完全推直標準），請將手臂完全推直過頭。`;
    }
    if (issueCodes.length === 0) {
      return `頂點推直完整（最大肘角 ${maxElbow.toFixed(0)}°）、核心直立穩定（軀幹傾角 ${maxTorsoLean.toFixed(0)}°）、節奏 ${durationSec.toFixed(1)} 秒，動作非常標準！`;
    }

    const sorted = [...issueCodes].sort(
      (a, b) => (PRESS_WARNING_PRIORITY[a] ?? 99) - (PRESS_WARNING_PRIORITY[b] ?? 99),
    );
    const primaryCode = sorted[0];
    if (primaryCode === WARNINGS.PRESS_TORSO_LEAN.code) {
      return `推舉過程軀幹傾角達 ${maxTorsoLean.toFixed(0)}°（建議 ≤ ${PRESS_TORSO_MAX_ANGLE}°）。${WARNINGS.PRESS_TORSO_LEAN.adviceZh}`;
    }
    if (primaryCode === WARNINGS.PRESS_ALIGNMENT.code) {
      return `推舉頂點垂直度偏移過大（水平/垂直比 ${maxAlignmentRatio.toFixed(2)}，建議 < ${PRESS_VERTICAL_SLOPE_MAX_RATIO}）。${WARNINGS.PRESS_ALIGNMENT.adviceZh}`;
    }
    if (primaryCode === WARNINGS.FAST_TEMPO_PRESS.code) {
      return `單次耗時僅 ${durationSec.toFixed(1)} 秒偏快。${WARNINGS.FAST_TEMPO_PRESS.adviceZh}`;
    }
    return BaseExercise.getPrimaryAdviceForIssue(primaryCode);
  }

  public update(
    landmarks: LandmarksMap | null,
    videoTimeSec: number | null = null,
  ): ExerciseFeedback {
    if (!landmarks) {
      const fallbackIds = this.activeSide === 'left' ? PRESS_LEFT_IDS : PRESS_RIGHT_IDS;
      return this.handleLowVisibilityWithGrace(
        null,
        fallbackIds,
        WARNINGS.LOW_VIS_PRESS,
        this.resetPhaseCounters,
      );
    }

    const { side, coreIds } = this.selectActiveSide(
      landmarks,
      PRESS_LEFT_IDS,
      PRESS_RIGHT_IDS,
      MIN_LANDMARK_VISIBILITY,
    );

    if (!this.areLandmarksVisible(landmarks, coreIds, MIN_LANDMARK_VISIBILITY)) {
      return this.handleLowVisibilityWithGrace(
        landmarks,
        coreIds,
        WARNINGS.LOW_VIS_PRESS,
        this.resetPhaseCounters,
      );
    }

    const [shoulderId, elbowId, wristId] = coreIds;
    const hipId = side === 'left' ? 23 : 24;
    const shoulder = landmarks[shoulderId];
    const elbow = landmarks[elbowId];
    const wrist = landmarks[wristId];
    const hip = landmarks[hipId];
    const isHipVisible = Boolean(hip && hip.visibility > MIN_LANDMARK_VISIBILITY);

    // 1. 計算主要角（肘關節夾角）、大臂抬舉角（肩—肘向量與向下垂直線夾角）、可選軀幹傾角與上臂幾何尺度
    const elbowAngle = calculateAngle(shoulder, elbow, wrist);
    const upperArmElevationAngle = calculateVerticalAngle(shoulder, elbow, false);
    const rawTorsoAngle = isHipVisible ? calculateVerticalAngle(hip, shoulder, true) : null;
    const torsoBaselineComp = Math.min(8, this.calibration?.baselineTorsoAngle ?? 0);
    const torsoAngle =
      rawTorsoAngle !== null ? Math.max(0, rawTorsoAngle - torsoBaselineComp) : null;
    const upperArmLen = Math.max(EPSILON, Math.hypot(elbow.x - shoulder.x, elbow.y - shoulder.y));

    // Canvas Y 軸向下：手腕高於肩膀時 (shoulder.y - wrist.y) 為正值
    const wristAboveShoulderPx = shoulder.y - wrist.y;
    const wristShoulderYDist = Math.abs(wrist.y - shoulder.y);
    const wristShoulderXDiff = Math.abs(wrist.x - shoulder.x);
    const isVerticalAligned =
      wristAboveShoulderPx > EPSILON &&
      wristShoulderXDiff < PRESS_VERTICAL_SLOPE_MAX_RATIO * wristAboveShoulderPx;
    const verticalSlopeRatio =
      wristAboveShoulderPx > EPSILON ? wristShoulderXDiff / wristAboveShoulderPx : 0;

    // 起始/下放重置條件：肩—肘—腕 < 95° 且大臂抬舉角 < 60° 且手腕降回肩高附近
    const isReadyPose =
      elbowAngle < PRESS_READY_ELBOW_ANGLE &&
      upperArmElevationAngle < PRESS_READY_UPPER_ARM_MAX_ANGLE &&
      wristShoulderYDist <= upperArmLen * PRESS_READY_WRIST_Y_RATIO;

    // 回正計數緩衝容差（+4°），避免影片壓縮造成最後 2° 誤差漏計
    const isReturnReadyPose =
      elbowAngle < PRESS_READY_ELBOW_ANGLE + PRESS_RETURN_HYSTERESIS &&
      upperArmElevationAngle < PRESS_READY_UPPER_ARM_MAX_ANGLE + PRESS_RETURN_HYSTERESIS &&
      wristShoulderYDist <= upperArmLen * (PRESS_READY_WRIST_Y_RATIO + 0.08);

    // 頂點達標條件：肩—肘—腕 > 160°、大臂抬舉角 > 150°、手腕高於肩膀 > 0.8 上臂長，且符合垂直度（嚴防斜舉卡視角）
    const isTopPose =
      elbowAngle > PRESS_TOP_ELBOW_ANGLE &&
      upperArmElevationAngle > PRESS_TOP_UPPER_ARM_MIN_ANGLE &&
      wristAboveShoulderPx > upperArmLen * PRESS_TOP_WRIST_HEIGHT_RATIO &&
      isVerticalAligned;

    // 2. 計算推舉完成進度百分比（以肘角 95°~160° 與大臂抬舉角 60°~150° 取較保守者，確保雙重同步）
    const elbowSpan = Math.max(EPSILON, PRESS_TOP_ELBOW_ANGLE - PRESS_READY_ELBOW_ANGLE);
    const elbowProgress = ((elbowAngle - PRESS_READY_ELBOW_ANGLE) / elbowSpan) * 100.0;
    const armSpan = Math.max(EPSILON, PRESS_TOP_UPPER_ARM_MIN_ANGLE - PRESS_READY_UPPER_ARM_MAX_ANGLE);
    const armProgress = ((upperArmElevationAngle - PRESS_READY_UPPER_ARM_MAX_ANGLE) / armSpan) * 100.0;
    const progress = Math.max(0.0, Math.min(100.0, Math.min(elbowProgress, armProgress)));

    // 3. 追蹤動作期間極值
    const isActivelyPressing =
      this.stage === 'UP' ||
      (this.stage === 'DOWN' &&
        (elbowAngle > PRESS_READY_ELBOW_ANGLE + 8 || wristAboveShoulderPx > upperArmLen * 0.25));

    if (isActivelyPressing) {
      if (this.repStartTimeMs === null) {
        this.repStartTimeMs = performance.now();
        this.repStartVideoSec = videoTimeSec;
      }
      this.repMaxElbow = Math.max(this.repMaxElbow, elbowAngle);
      if (torsoAngle !== null) {
        this.repMaxTorsoLean = Math.max(this.repMaxTorsoLean, torsoAngle);
      }
    }

    const candidateWarnings: WarningItem[] = [];
    const segmentsByCode: Record<string, Array<[number, number]>> = {};

    // 4. 軀幹過度後仰代償檢測（僅當髖部可見度 > 0.5 時啟用，未入鏡不觸發警告）
    if (torsoAngle !== null && isActivelyPressing && torsoAngle > PRESS_TORSO_MAX_ANGLE) {
      this.torsoLeanHold += 1;
    } else {
      this.torsoLeanHold = 0;
    }

    if (this.torsoLeanHold >= PRESS_MIN_HOLD_FRAMES) {
      candidateWarnings.push(WARNINGS.PRESS_TORSO_LEAN);
      this.repIssues.add(WARNINGS.PRESS_TORSO_LEAN.code);
      segmentsByCode[WARNINGS.PRESS_TORSO_LEAN.code] = [[shoulderId, hipId]];
    }

    // 5. 防斜舉/卡視角垂直度檢查：手肘已伸直但水平偏移過大 (|ΔX| >= 0.45 * ΔY) 時禁止達標並標紅警示
    const isExtendedAboveShoulder =
      elbowAngle > PRESS_TOP_ELBOW_ANGLE && wristAboveShoulderPx > upperArmLen * 0.35;

    if (isExtendedAboveShoulder) {
      this.repMaxAlignmentRatio = Math.max(this.repMaxAlignmentRatio, verticalSlopeRatio);
    }

    if (isExtendedAboveShoulder && !isVerticalAligned) {
      this.alignmentHold += 1;
    } else {
      this.alignmentHold = 0;
    }

    if (this.alignmentHold >= PRESS_MIN_HOLD_FRAMES) {
      candidateWarnings.push(WARNINGS.PRESS_ALIGNMENT);
      this.repIssues.add(WARNINGS.PRESS_ALIGNMENT.code);
      segmentsByCode[WARNINGS.PRESS_ALIGNMENT.code] = [
        [shoulderId, elbowId],
        [elbowId, wristId],
      ];
    }

    // 6. 驅動肩推狀態機（IDLE -> DOWN -> UP -> DOWN）並產生動作紀錄
    let completedRep: RepRecord | null = null;

    if (this.stage === 'IDLE') {
      if (isReadyPose) {
        this.readyHold += 1;
        if (this.readyHold >= PRESS_MIN_HOLD_FRAMES) {
          this.stage = 'DOWN';
          this.readyHold = 0;
          this.topHold = 0;
          this.maxElbowInDown = elbowAngle;
          this.resetRepTelemetry();
        }
      } else {
        this.readyHold = 0;
      }
    } else if (this.stage === 'DOWN') {
      this.maxElbowInDown = Math.max(this.maxElbowInDown, elbowAngle);

      if (isTopPose) {
        this.topHold += 1;
        if (this.topHold >= PRESS_MIN_HOLD_FRAMES) {
          this.stage = 'UP';
          this.topHold = 0;
          this.readyHold = 0;
          this.maxElbowInDown = elbowAngle;
          this.clearTransientWarning(WARNINGS.PRESS_INCOMPLETE.code);
        }
      } else {
        this.topHold = 0;
        // 頂點未推直偵測：曾向上推至 >= 125° 但未達 160°+0.8倍上臂長即折返回起始高度
        if (
          this.maxElbowInDown >= PRESS_HALF_REP_ELBOW_ANGLE &&
          isReadyPose
        ) {
          this.triggerTransientWarning(WARNINGS.PRESS_INCOMPLETE);
          const durationSec = this.computeRepDurationSec(videoTimeSec);
          const issues = [WARNINGS.PRESS_INCOMPLETE.code, ...Array.from(this.repIssues)];
          const maxTorso =
            torsoAngle !== null
              ? Math.max(this.repMaxTorsoLean, torsoAngle)
              : this.repMaxTorsoLean;

          completedRep = this.createRepRecord({
            repNumber: null,
            isCompleted: false,
            activeSide: side,
            videoTimeSec,
            durationSec,
            peakPrimaryAngle: this.maxElbowInDown,
            maxSecondaryAngle: maxTorso,
            quality: 'incomplete',
            issueCodes: Array.from(new Set(issues)),
            adviceZh: this.buildPressAdvice(
              false,
              this.maxElbowInDown,
              maxTorso,
              this.repMaxAlignmentRatio,
              durationSec,
              issues,
            ),
          });
          this.maxElbowInDown = elbowAngle;
          this.resetRepTelemetry();
        }
      }
    } else if (this.stage === 'UP') {
      if (isReturnReadyPose) {
        this.readyHold += 1;
        if (this.readyHold >= PRESS_MIN_HOLD_FRAMES) {
          this.repCount += 1;
          const durationSec = this.computeRepDurationSec(videoTimeSec);
          if (durationSec < PRESS_MIN_REP_DURATION_SEC) {
            this.repIssues.add(WARNINGS.FAST_TEMPO_PRESS.code);
            this.triggerTransientWarning(WARNINGS.FAST_TEMPO_PRESS);
          }

          const issueCodes = Array.from(this.repIssues);
          const maxElbow = Math.max(this.repMaxElbow, elbowAngle);
          const maxTorso =
            torsoAngle !== null
              ? Math.max(this.repMaxTorsoLean, torsoAngle)
              : this.repMaxTorsoLean;

          completedRep = this.createRepRecord({
            repNumber: this.repCount,
            isCompleted: true,
            activeSide: side,
            videoTimeSec,
            durationSec,
            peakPrimaryAngle: maxElbow,
            maxSecondaryAngle: maxTorso,
            quality: issueCodes.length === 0 ? 'excellent' : 'warning',
            issueCodes,
            adviceZh: this.buildPressAdvice(
              true,
              maxElbow,
              maxTorso,
              this.repMaxAlignmentRatio,
              durationSec,
              issueCodes,
            ),
          });

          this.stage = 'DOWN';
          this.readyHold = 0;
          this.topHold = 0;
          this.maxElbowInDown = elbowAngle;
          this.resetRepTelemetry();
        }
      } else {
        this.readyHold = 0;
      }
    }

    for (const tw of this.collectTransientWarnings()) {
      if (!candidateWarnings.some((w) => w.code === tw.code)) {
        candidateWarnings.push(tw);
      }
    }

    // 7. 依優先級排序，顯示最關鍵的一條提示
    candidateWarnings.sort(
      (a, b) => (PRESS_WARNING_PRIORITY[a.code] ?? 99) - (PRESS_WARNING_PRIORITY[b.code] ?? 99),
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
      primaryAngle: elbowAngle,
      secondaryAngle: torsoAngle ?? upperArmElevationAngle,
      extraAngle: Number((verticalSlopeRatio * 100).toFixed(0)),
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
