"""二頭肌彎舉（Bicep Curl）幾何判定、狀態機與錯誤姿勢糾正模組。

主要特徵：
- 主要角度：肘關節夾角（肩—肘—腕）
- 輔助角度：大臂穩定度夾角（髖—肩—肘），衡量上臂相對軀幹的前後擺動幅度
- 狀態轉移：IDLE -> DOWN (手臂伸直預備) -> UP (彎舉頂點收縮) -> DOWN (控制下放完成，計數 +1)
- 錯誤偵測：
  1. Keep Elbow Fixed!：大臂過度晃動借力 (> 30° 連續 3 幀)
  2. Curl Higher!：彎舉收縮高度不足即折返下放
  3. Show Full Arm：活動側核心關節可見度不足 (< 0.5)
"""

from typing import List, Optional, Tuple

import numpy as np

import config
from exercises.base import BaseExercise
from utils.geometry import calculate_angle
from utils.types import ExerciseFeedback, LandmarksMap, SideMode

WARN_ELBOW_SWING = "Keep Elbow Fixed!"
WARN_INCOMPLETE_CURL = "Curl Higher!"
WARN_LOW_VIS_CURL = "Show Full Arm"


class BicepCurlAnalyzer(BaseExercise):
    """二頭肌彎舉動作狀態機與姿勢糾正分析器。"""

    name: str = "Bicep Curl"

    def __init__(
        self,
        side_mode: SideMode = "auto",
        count_on_peak: bool = config.CURL_COUNT_ON_PEAK,
    ) -> None:
        super().__init__(side_mode=side_mode)
        self.count_on_peak: bool = count_on_peak
        self._extend_hold: int = 0
        self._flex_hold: int = 0
        self._elbow_swing_hold: int = 0
        self._min_elbow_in_down: float = 180.0

    def reset(self) -> None:
        """重置彎舉計數器與所有內部遲滯狀態。"""
        super().reset()
        self._extend_hold = 0
        self._flex_hold = 0
        self._elbow_swing_hold = 0
        self._min_elbow_in_down = 180.0

    def _reset_phase_counters(self) -> None:
        """連續低可見度超時回到 IDLE 時，清理半程狀態計數（保留累計 rep_count）。"""
        self.stage = "IDLE"
        self._extend_hold = 0
        self._flex_hold = 0
        self._elbow_swing_hold = 0
        self._min_elbow_in_down = 180.0

    def update(self, landmarks: Optional[LandmarksMap]) -> ExerciseFeedback:
        """依據當幀平滑後關節點更新二頭肌彎舉狀態機並回傳分析結果。"""
        if not landmarks:
            return self._handle_low_visibility(
                core_ids=config.CURL_LEFT_IDS if self._active_side == "left" else config.CURL_RIGHT_IDS
            )

        active_side, core_ids = self._select_active_side(
            landmarks,
            config.CURL_LEFT_IDS,
            config.CURL_RIGHT_IDS,
        )

        if not self._are_landmarks_visible(landmarks, core_ids):
            return self._handle_low_visibility(core_ids=core_ids)

        self._low_vis_frames = 0
        shoulder_id, elbow_id, wrist_id, hip_id = core_ids

        shoulder = landmarks[shoulder_id]
        elbow = landmarks[elbow_id]
        wrist = landmarks[wrist_id]
        hip = landmarks[hip_id]

        # 1. 計算主要角（肘關節夾角）與輔助角（髖-肩-肘大臂穩定度角）
        elbow_angle = calculate_angle((shoulder.x, shoulder.y), (elbow.x, elbow.y), (wrist.x, wrist.y))
        upper_arm_angle = calculate_angle((hip.x, hip.y), (shoulder.x, shoulder.y), (elbow.x, elbow.y))

        # 2. 計算彎舉收縮進度百分比：155° -> 0%, 45° -> 100%
        angle_span = max(config.EPSILON, config.CURL_EXTEND_ANGLE - config.CURL_FLEX_ANGLE)
        raw_progress = (config.CURL_EXTEND_ANGLE - elbow_angle) / angle_span * 100.0
        progress = float(np.clip(raw_progress, 0.0, 100.0))

        warnings: List[str] = []
        fault_segments: List[Tuple[int, int]] = []
        is_form_valid = True

        # 3. 檢查大臂過度晃動（ELBOW_SWING）
        if upper_arm_angle > config.CURL_UPPER_ARM_MAX_ANGLE:
            self._elbow_swing_hold += 1
        else:
            self._elbow_swing_hold = 0

        if self._elbow_swing_hold >= config.CURL_MIN_HOLD_FRAMES:
            warnings.append(WARN_ELBOW_SWING)
            fault_segments.append((shoulder_id, elbow_id))
            is_form_valid = False

        # 4. 驅動彎舉狀態機（IDLE -> DOWN -> UP -> DOWN）
        if self.stage == "IDLE":
            if elbow_angle >= config.CURL_EXTEND_ANGLE:
                self._extend_hold += 1
                if self._extend_hold >= config.CURL_MIN_HOLD_FRAMES:
                    self.stage = "DOWN"
                    self._extend_hold = 0
                    self._flex_hold = 0
                    self._min_elbow_in_down = elbow_angle
            else:
                self._extend_hold = 0

        elif self.stage == "DOWN":
            self._min_elbow_in_down = min(self._min_elbow_in_down, elbow_angle)

            if elbow_angle <= config.CURL_FLEX_ANGLE:
                self._flex_hold += 1
                if self._flex_hold >= config.CURL_MIN_HOLD_FRAMES:
                    self.stage = "UP"
                    if self.count_on_peak:
                        self.rep_count += 1
                    self._flex_hold = 0
                    self._extend_hold = 0
                    self._min_elbow_in_down = 180.0
                    self._clear_transient_warning(WARN_INCOMPLETE_CURL)
            else:
                self._flex_hold = 0
                # 半程彎舉偵測：曾向上彎舉至 <= 110° 但未達頂點 UP，即折返下放回 >= 150°
                if (
                    self._min_elbow_in_down <= config.CURL_HALF_REP_ANGLE
                    and elbow_angle >= config.CURL_RETURN_EXTEND_ANGLE
                ):
                    self._trigger_transient_warning(WARN_INCOMPLETE_CURL)
                    self._min_elbow_in_down = elbow_angle

        elif self.stage == "UP":
            if elbow_angle >= config.CURL_EXTEND_ANGLE:
                self._extend_hold += 1
                if self._extend_hold >= config.CURL_MIN_HOLD_FRAMES:
                    if not self.count_on_peak:
                        self.rep_count += 1
                    self.stage = "DOWN"
                    self._extend_hold = 0
                    self._flex_hold = 0
                    self._min_elbow_in_down = elbow_angle
            else:
                self._extend_hold = 0

        # 合併仍在顯示時效內的暫態警告（如 Curl Higher!）
        for transient_msg in self._collect_transient_warnings():
            if transient_msg not in warnings:
                warnings.append(transient_msg)
            is_form_valid = False

        return ExerciseFeedback(
            exercise_name=self.name,
            rep_count=self.rep_count,
            stage=self.stage,
            primary_angle=elbow_angle,
            secondary_angle=upper_arm_angle,
            progress=progress,
            is_form_valid=is_form_valid,
            warnings=warnings,
            active_side=active_side,
            core_landmark_ids=core_ids,
            fault_segments=fault_segments,
        )

    def _handle_low_visibility(self, core_ids: Tuple[int, ...]) -> ExerciseFeedback:
        """處理手臂核心關節缺失或可見度不足之保護邏輯。"""
        self._low_vis_frames += 1
        if self._low_vis_frames > config.MAX_MISSING_FRAMES:
            self._reset_phase_counters()

        return ExerciseFeedback(
            exercise_name=self.name,
            rep_count=self.rep_count,
            stage=self.stage,
            primary_angle=None,
            secondary_angle=None,
            progress=0.0,
            is_form_valid=False,
            warnings=[WARN_LOW_VIS_CURL],
            active_side=self._active_side,
            core_landmark_ids=core_ids,
            fault_segments=[],
        )
