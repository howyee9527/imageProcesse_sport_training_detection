"""深蹲（Squat）幾何判定、狀態機與錯誤姿勢糾正模組。

主要特徵：
- 主要角度：膝關節夾角（髖—膝—踝）
- 輔助角度：軀幹前傾角（髖指向肩向量與垂直向上軸之夾角）
- 狀態轉移：IDLE -> UP (站立就位) -> DOWN (下蹲達標) -> UP (起身完成，計數 +1)
- 錯誤偵測：
  1. Keep Chest Up!：軀幹過度前傾 (> 45° 連續 3 幀)
  2. Squat Deeper!：半程深蹲未達標即折返回升
  3. Adjust Camera / Full Body：活動側核心關節可見度不足 (< 0.5)
"""

from typing import List, Optional, Tuple

import numpy as np

import config
from exercises.base import BaseExercise
from utils.geometry import calculate_angle, calculate_vertical_angle
from utils.types import ExerciseFeedback, LandmarksMap, SideMode

WARN_TORSO_LEAN = "Keep Chest Up!"
WARN_SHALLOW_SQUAT = "Squat Deeper!"
WARN_LOW_VIS_SQUAT = "Adjust Camera / Full Body"


class SquatAnalyzer(BaseExercise):
    """深蹲動作狀態機與姿勢糾正分析器。"""

    name: str = "Squat"

    def __init__(self, side_mode: SideMode = "auto") -> None:
        super().__init__(side_mode=side_mode)
        self._stand_hold: int = 0
        self._bottom_hold: int = 0
        self._torso_lean_hold: int = 0
        self._min_knee_in_up: float = 180.0

    def reset(self) -> None:
        """重置深蹲計數器與所有內部遲滯狀態。"""
        super().reset()
        self._stand_hold = 0
        self._bottom_hold = 0
        self._torso_lean_hold = 0
        self._min_knee_in_up = 180.0

    def _reset_phase_counters(self) -> None:
        """連續低可見度超時回到 IDLE 時，清理半程狀態計數（保留累計 rep_count）。"""
        self.stage = "IDLE"
        self._stand_hold = 0
        self._bottom_hold = 0
        self._torso_lean_hold = 0
        self._min_knee_in_up = 180.0

    def update(self, landmarks: Optional[LandmarksMap]) -> ExerciseFeedback:
        """依據當幀平滑後關節點更新深蹲狀態機並回傳分析結果。"""
        if not landmarks:
            return self._handle_low_visibility(
                core_ids=config.SQUAT_LEFT_IDS if self._active_side == "left" else config.SQUAT_RIGHT_IDS
            )

        active_side, core_ids = self._select_active_side(
            landmarks,
            config.SQUAT_LEFT_IDS,
            config.SQUAT_RIGHT_IDS,
        )

        if not self._are_landmarks_visible(landmarks, core_ids):
            return self._handle_low_visibility(core_ids=core_ids)

        self._low_vis_frames = 0
        shoulder_id, hip_id, knee_id, ankle_id = core_ids

        shoulder = landmarks[shoulder_id]
        hip = landmarks[hip_id]
        knee = landmarks[knee_id]
        ankle = landmarks[ankle_id]

        # 1. 計算主要角（膝關節夾角）與輔助角（軀幹前傾角）
        knee_angle = calculate_angle((hip.x, hip.y), (knee.x, knee.y), (ankle.x, ankle.y))
        torso_angle = calculate_vertical_angle((hip.x, hip.y), (shoulder.x, shoulder.y), upward=True)

        # 2. 計算深蹲深度進度百分比：160° -> 0%, 100° -> 100%
        angle_span = max(config.EPSILON, config.SQUAT_STAND_ANGLE - config.SQUAT_BOTTOM_ANGLE)
        raw_progress = (config.SQUAT_STAND_ANGLE - knee_angle) / angle_span * 100.0
        progress = float(np.clip(raw_progress, 0.0, 100.0))

        warnings: List[str] = []
        fault_segments: List[Tuple[int, int]] = []
        is_form_valid = True

        # 3. 檢查軀幹過度前傾（TORSO_LEAN）
        if torso_angle > config.SQUAT_TORSO_MAX_ANGLE:
            self._torso_lean_hold += 1
        else:
            self._torso_lean_hold = 0

        if self._torso_lean_hold >= config.SQUAT_MIN_HOLD_FRAMES:
            warnings.append(WARN_TORSO_LEAN)
            fault_segments.append((shoulder_id, hip_id))
            is_form_valid = False

        # 4. 驅動深蹲狀態機（IDLE -> UP -> DOWN -> UP）
        if self.stage == "IDLE":
            if knee_angle >= config.SQUAT_STAND_ANGLE:
                self._stand_hold += 1
                if self._stand_hold >= config.SQUAT_MIN_HOLD_FRAMES:
                    self.stage = "UP"
                    self._stand_hold = 0
                    self._bottom_hold = 0
                    self._min_knee_in_up = knee_angle
            else:
                self._stand_hold = 0

        elif self.stage == "UP":
            self._min_knee_in_up = min(self._min_knee_in_up, knee_angle)

            if knee_angle <= config.SQUAT_BOTTOM_ANGLE:
                self._bottom_hold += 1
                if self._bottom_hold >= config.SQUAT_MIN_HOLD_FRAMES:
                    self.stage = "DOWN"
                    self._bottom_hold = 0
                    self._stand_hold = 0
                    self._min_knee_in_up = 180.0
                    self._clear_transient_warning(WARN_SHALLOW_SQUAT)
            else:
                self._bottom_hold = 0
                # 半程深蹲偵測：曾蹲至 <= 135° 但未達標進入 DOWN，即折返回升至 >= 155°
                if (
                    self._min_knee_in_up <= config.SQUAT_SHALLOW_MAX_ANGLE
                    and knee_angle >= config.SQUAT_RETURN_STAND_ANGLE
                ):
                    self._trigger_transient_warning(WARN_SHALLOW_SQUAT)
                    self._min_knee_in_up = knee_angle

        elif self.stage == "DOWN":
            if knee_angle >= config.SQUAT_STAND_ANGLE:
                self._stand_hold += 1
                if self._stand_hold >= config.SQUAT_MIN_HOLD_FRAMES:
                    self.rep_count += 1
                    self.stage = "UP"
                    self._stand_hold = 0
                    self._bottom_hold = 0
                    self._min_knee_in_up = knee_angle
            else:
                self._stand_hold = 0

        # 合併仍在顯示時效內的暫態警告（如 Squat Deeper!）
        for transient_msg in self._collect_transient_warnings():
            if transient_msg not in warnings:
                warnings.append(transient_msg)
            is_form_valid = False

        return ExerciseFeedback(
            exercise_name=self.name,
            rep_count=self.rep_count,
            stage=self.stage,
            primary_angle=knee_angle,
            secondary_angle=torso_angle,
            progress=progress,
            is_form_valid=is_form_valid,
            warnings=warnings,
            active_side=active_side,
            core_landmark_ids=core_ids,
            fault_segments=fault_segments,
        )

    def _handle_low_visibility(self, core_ids: Tuple[int, ...]) -> ExerciseFeedback:
        """處理核心關節缺失或可見度不足之保護邏輯。"""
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
            warnings=[WARN_LOW_VIS_SQUAT],
            active_side=self._active_side,
            core_landmark_ids=core_ids,
            fault_segments=[],
        )
