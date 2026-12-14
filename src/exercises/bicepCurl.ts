/**
 * 二頭肌彎舉（Bicep Curl）幾何判定、狀態機、進階姿勢糾正與動作紀錄模組。
 *
 * 完整涵蓋 SDD.md 第 5.1.2 節與第 5.5 節規格：
 * - 必要關節點（僅單側上半身：肩、肘、腕、髖，絕對不檢查膝蓋與腳踝，適合坐姿或半身鏡頭測試）
 * - 主要角度：肘關節夾角（肩—肘—腕）
 * - 輔助角度（雙重檢核）：
 *   1. 大臂穩定度夾角（髖—肩—肘 > 30°）
 *   2. SDD 5.1.2 大臂相對垂直向下軸夾角（肩指向肘與 (0, 1) 夾角 > 32°）
 *   3. 軀幹後仰借力偵測（髖指向肩與垂直向上軸夾角 > 20°）
 * - 支援 SDD 5.5 `countOnPeak` 計數時機切換（預設 false：完整控制離心下放回伸直才計數）。
 * - 動作節奏偵測（< 1.1 秒提示放慢離心控制）與每一下 RepRecord 即時改善建議。
 */

import {
  CURL_ARM_VERTICAL_MAX_ANGLE,
  CURL_COUNT_ON_PEAK_DEFAULT,
  CURL_EXTEND_ANGLE,
  CURL_FAULT_HOLD_FRAMES,
  CURL_FLEX_ANGLE,
  CURL_HALF_REP_ANGLE,
  CURL_LEFT_IDS,
  CURL_MIN_HOLD_FRAMES,
  CURL_MIN_REP_DURATION_SEC,
  CURL_RETURN_EXTEND_ANGLE,
  CURL_RIGHT_IDS,
  CURL_TORSO_SWING_MAX_ANGLE,
  CURL_UPPER_ARM_MAX_ANGLE,
  CURL_WARNING_PRIORITY,
  EPSILON,
  MIN_LANDMARK_VISIBILITY,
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

export class BicepCurlAnalyzer extends BaseExercise {
  public readonly exerciseKey: ExerciseKey = 'curl';
  public readonly exerciseNameZh = '二頭肌彎舉';

  public countOnPeak: boolean;

  private extendHold = 0;
  private flexHold = 0;
  private elbowSwingHold = 0;
  private torsoSwingHold = 0;
  private minElbowInDown = 180.0;

  // 自然垂放預備姿態之自動靜態基準（補償 3D 自然外展與鏡頭微傾，免手動校準也能防誤報）
  private autoBaselineArmAngle = 0.0;
  private autoBaselineTorsoAngle = 0.0;

  // 單次彎舉遙測追蹤
  private repStartTimeMs: number | null = null;
  private repStartVideoSec: number | null = null;
  private repMinElbow = 180.0;
  private repMaxUpperArm = 0.0;
  private repMaxTorsoSwing = 0.0;
  private repIssues = new Set<string>();

  constructor(sideMode: SideMode = 'auto', countOnPeak = CURL_COUNT_ON_PEAK_DEFAULT) {
    super(sideMode);
    this.countOnPeak = countOnPeak;
  }

  public setCountOnPeak(enabled: boolean): void {
    this.countOnPeak = enabled;
  }

  public override reset(): void {
    super.reset();
    this.resetPhaseCounters();
  }

  private resetRepTelemetry(): void {
    this.repStartTimeMs = null;
    this.repStartVideoSec = null;
    this.repMinElbow = 180.0;
    this.repMaxUpperArm = 0.0;
    this.repMaxTorsoSwing = 0.0;
    this.repIssues.clear();
  }

  private resetPhaseCounters = (): void => {
    this.stage = 'IDLE';
    this.extendHold = 0;
    this.flexHold = 0;
    this.elbowSwingHold = 0;
    this.torsoSwingHold = 0;
    this.minElbowInDown = 180.0;
    this.autoBaselineArmAngle = 0.0;
    this.autoBaselineTorsoAngle = 0.0;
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

  private buildCurlAdvice(
    isCompleted: boolean,
    minElbow: number,
    maxUpperArm: number,
    maxTorsoSwing: number,
    durationSec: number,
    issueCodes: string[],
  ): string {
    if (!isCompleted) {
      return `此次肘關節僅彎曲至 ${minElbow.toFixed(0)}°（未達 ${CURL_FLEX_ANGLE}° 頂點收縮標準），建議完整收縮至二頭肌頂峰後再下放。`;
    }
    if (issueCodes.length === 0) {
      return `頂峰收縮完整（最緊肘角 ${minElbow.toFixed(0)}°）、上臂穩定（擺角 ${maxUpperArm.toFixed(0)}°）、節奏 ${durationSec.toFixed(1)} 秒，動作非常標準！`;
    }

    const sorted = [...issueCodes].sort(
      (a, b) => (CURL_WARNING_PRIORITY[a] ?? 99) - (CURL_WARNING_PRIORITY[b] ?? 99),
    );
    const primaryCode = sorted[0];
    if (primaryCode === WARNINGS.ELBOW_SWING.code) {
      return `大臂最大擺動達 ${maxUpperArm.toFixed(0)}°（建議 ≤ ${CURL_UPPER_ARM_MAX_ANGLE}°）。${WARNINGS.ELBOW_SWING.adviceZh}`;
    }
    if (primaryCode === WARNINGS.CURL_TORSO_SWING.code) {
      return `彎舉過程軀幹傾角達 ${maxTorsoSwing.toFixed(0)}°（建議 ≤ ${CURL_TORSO_SWING_MAX_ANGLE}°）。${WARNINGS.CURL_TORSO_SWING.adviceZh}`;
    }
    if (primaryCode === WARNINGS.FAST_TEMPO_CURL.code) {
      return `單次耗時僅 ${durationSec.toFixed(1)} 秒偏快。${WARNINGS.FAST_TEMPO_CURL.adviceZh}`;
    }
    return BaseExercise.getPrimaryAdviceForIssue(primaryCode);
  }

  public update(
    landmarks: LandmarksMap | null,
    videoTimeSec: number | null = null,
  ): ExerciseFeedback {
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

    const [shoulderId, elbowId, wristId] = coreIds;
    const hipId = side === 'left' ? 23 : 24;
    const shoulder = landmarks[shoulderId];
    const elbow = landmarks[elbowId];
    const wrist = landmarks[wristId];
    const hip = landmarks[hipId];
    const isHipVisible = Boolean(hip && hip.visibility > MIN_LANDMARK_VISIBILITY);

    // 1. 計算主要角（肘關節夾角）與輔助角（髖部可見度 > 0.5 時才計算軀幹傾角與髖-肩-肘夾角）
    // 1. 計算主要角（肘關節夾角）與輔助角，並套用個人化／自然垂放基準補償
    const elbowAngle = calculateAngle(shoulder, elbow, wrist);
    const armVerticalAngle = calculateVerticalAngle(shoulder, elbow, false);
    // 髖部可見時以相對軀幹之「髖-肩-肘」為主；僅在髖部未入鏡時才退回垂直軸夾角，避免雙重 OR 疊加過敏
    const rawUpperArmAngle = isHipVisible
      ? calculateAngle(hip, shoulder, elbow)
      : armVerticalAngle;
    const armBaselineComp = Math.min(14, this.autoBaselineArmAngle);
    const effectiveArmAngle = Math.max(0, rawUpperArmAngle - armBaselineComp);

    const rawTorsoSwing = isHipVisible ? calculateVerticalAngle(hip, shoulder, true) : null;
    const torsoBaselineComp = Math.min(
      10,
      this.calibration?.baselineTorsoAngle ?? this.autoBaselineTorsoAngle,
    );
    const torsoSwingAngle =
      rawTorsoSwing !== null ? Math.max(0, rawTorsoSwing - torsoBaselineComp) : null;
    const effectiveExtendAngle = this.calibration?.adjustedCurlExtendAngle ?? CURL_EXTEND_ANGLE;

    // 2. 計算彎舉收縮進度百分比：伸直基準角 -> 0%, 65° -> 100%
    const angleSpan = Math.max(EPSILON, effectiveExtendAngle - CURL_FLEX_ANGLE);
    const rawProgress = ((effectiveExtendAngle - elbowAngle) / angleSpan) * 100.0;
    const progress = Math.max(0.0, Math.min(100.0, rawProgress));

    // 手臂處於自然下放伸直區時，平滑學習靜態基準角（消除 3D 手臂自然外展與微斜鏡頭造成之偏移）
    if (elbowAngle >= effectiveExtendAngle) {
      this.autoBaselineArmAngle =
        this.autoBaselineArmAngle === 0
          ? rawUpperArmAngle
          : this.autoBaselineArmAngle * 0.85 + rawUpperArmAngle * 0.15;
      if (rawTorsoSwing !== null) {
        this.autoBaselineTorsoAngle =
          this.autoBaselineTorsoAngle === 0
            ? rawTorsoSwing
            : this.autoBaselineTorsoAngle * 0.85 + rawTorsoSwing * 0.15;
      }
    }

    // 3. 追蹤彎舉動作期間極值
    const isActivelyCurling =
      this.stage === 'UP' || (this.stage === 'DOWN' && elbowAngle < effectiveExtendAngle - 12);
    if (isActivelyCurling) {
      if (this.repStartTimeMs === null) {
        this.repStartTimeMs = performance.now();
        this.repStartVideoSec = videoTimeSec;
      }
      this.repMinElbow = Math.min(this.repMinElbow, elbowAngle);
      this.repMaxUpperArm = Math.max(this.repMaxUpperArm, effectiveArmAngle);
      if (torsoSwingAngle !== null) {
        this.repMaxTorsoSwing = Math.max(this.repMaxTorsoSwing, torsoSwingAngle);
      }
    }

    const candidateWarnings: WarningItem[] = [];
    const segmentsByCode: Record<string, Array<[number, number]>> = {};

    // 4. 檢查大臂過度晃動借力（扣除自然外展基準後仍持續超標 8 幀才警示，避免頂點微動誤報）
    const armLimit = isHipVisible ? CURL_UPPER_ARM_MAX_ANGLE : CURL_ARM_VERTICAL_MAX_ANGLE;
    const isArmSwinging = effectiveArmAngle > armLimit;
    if (isActivelyCurling && isArmSwinging) {
      this.elbowSwingHold += 1;
    } else {
      this.elbowSwingHold = Math.max(0, this.elbowSwingHold - 1);
    }

    if (this.elbowSwingHold >= CURL_FAULT_HOLD_FRAMES) {
      candidateWarnings.push(WARNINGS.ELBOW_SWING);
      this.repIssues.add(WARNINGS.ELBOW_SWING.code);
      segmentsByCode[WARNINGS.ELBOW_SWING.code] = [[shoulderId, elbowId]];
    }

    // 5. 檢查軀幹後仰/晃動借力（連續 8 幀超過 28° 才觸發，避免單手負重微傾誤判）
    if (
      torsoSwingAngle !== null &&
      isActivelyCurling &&
      torsoSwingAngle > CURL_TORSO_SWING_MAX_ANGLE
    ) {
      this.torsoSwingHold += 1;
    } else {
      this.torsoSwingHold = Math.max(0, this.torsoSwingHold - 1);
    }

    if (this.torsoSwingHold >= CURL_FAULT_HOLD_FRAMES) {
      candidateWarnings.push(WARNINGS.CURL_TORSO_SWING);
      this.repIssues.add(WARNINGS.CURL_TORSO_SWING.code);
      segmentsByCode[WARNINGS.CURL_TORSO_SWING.code] = [[shoulderId, hipId]];
    }

    // 6. 驅動彎舉狀態機（IDLE -> DOWN -> UP -> DOWN）並產生動作紀錄
    let completedRep: RepRecord | null = null;

    const finalizeCompletedCurl = (): void => {
      this.repCount += 1;
      const durationSec = this.computeRepDurationSec(videoTimeSec);
      if (durationSec < CURL_MIN_REP_DURATION_SEC) {
        this.repIssues.add(WARNINGS.FAST_TEMPO_CURL.code);
        this.triggerTransientWarning(WARNINGS.FAST_TEMPO_CURL);
      }

      const issueCodes = Array.from(this.repIssues);
      const peakElbow = Math.min(this.repMinElbow, elbowAngle);
      const maxUpperArm = Math.max(this.repMaxUpperArm, effectiveArmAngle);
      const maxTorso =
        torsoSwingAngle !== null
          ? Math.max(this.repMaxTorsoSwing, torsoSwingAngle)
          : this.repMaxTorsoSwing;

      completedRep = this.createRepRecord({
        repNumber: this.repCount,
        isCompleted: true,
        activeSide: side,
        videoTimeSec,
        durationSec,
        peakPrimaryAngle: peakElbow,
        maxSecondaryAngle: maxUpperArm,
        quality: issueCodes.length === 0 ? 'excellent' : 'warning',
        issueCodes,
        adviceZh: this.buildCurlAdvice(
          true,
          peakElbow,
          maxUpperArm,
          maxTorso,
          durationSec,
          issueCodes,
        ),
      });
      this.resetRepTelemetry();
    };

    if (this.stage === 'IDLE') {
      if (elbowAngle >= effectiveExtendAngle) {
        this.extendHold += 1;
        if (this.extendHold >= CURL_MIN_HOLD_FRAMES) {
          this.stage = 'DOWN';
          this.extendHold = 0;
          this.flexHold = 0;
          this.minElbowInDown = elbowAngle;
          this.resetRepTelemetry();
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
          if (this.countOnPeak) {
            finalizeCompletedCurl();
          }
        }
      } else {
        this.flexHold = 0;
        // 半程彎舉偵測：曾彎至 <= 110° 但未達頂點 UP，即折返下放回 >= 150°
        if (
          this.minElbowInDown <= CURL_HALF_REP_ANGLE &&
          elbowAngle >= CURL_RETURN_EXTEND_ANGLE
        ) {
          this.triggerTransientWarning(WARNINGS.INCOMPLETE_CURL);
          const durationSec = this.computeRepDurationSec(videoTimeSec);
          const issues = [WARNINGS.INCOMPLETE_CURL.code, ...Array.from(this.repIssues)];
          completedRep = this.createRepRecord({
            repNumber: null,
            isCompleted: false,
            activeSide: side,
            videoTimeSec,
            durationSec,
            peakPrimaryAngle: this.minElbowInDown,
            maxSecondaryAngle: Math.max(this.repMaxUpperArm, effectiveArmAngle),
            quality: 'incomplete',
            issueCodes: Array.from(new Set(issues)),
            adviceZh: this.buildCurlAdvice(
              false,
              this.minElbowInDown,
              Math.max(this.repMaxUpperArm, effectiveArmAngle),
              torsoSwingAngle !== null
                ? Math.max(this.repMaxTorsoSwing, torsoSwingAngle)
                : this.repMaxTorsoSwing,
              durationSec,
              issues,
            ),
          });
          this.minElbowInDown = elbowAngle;
          this.resetRepTelemetry();
        }
      }
    } else if (this.stage === 'UP') {
      if (elbowAngle >= effectiveExtendAngle) {
        this.extendHold += 1;
        if (this.extendHold >= CURL_MIN_HOLD_FRAMES) {
          if (!this.countOnPeak) {
            finalizeCompletedCurl();
          }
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
      if (!candidateWarnings.some((w) => w.code === tw.code)) {
        candidateWarnings.push(tw);
      }
    }

    // 7. 依優先級排序，顯示最關鍵的一條提示
    candidateWarnings.sort(
      (a, b) => (CURL_WARNING_PRIORITY[a.code] ?? 99) - (CURL_WARNING_PRIORITY[b.code] ?? 99),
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
      secondaryAngle: effectiveArmAngle,
      extraAngle: torsoSwingAngle,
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
