"""健身動作分析器抽象基底類別（BaseExercise）。

提供跨動作共用的：
1. 單側自適應偵測（Left / Right Auto-Select）：分別計算左右必要關節平均與最低可見度，
   自動選取有效且分數較高的一側，解決側身拍攝時另一側被遮擋的問題。
2. 動作分流必要關節可見度檢查與缺失部位追蹤（供視覺 Debug 提示）。
3. 連續掉幀寬限緩衝機制（Grace Period）：連續低可見度超過 MAX_MISSING_FRAMES 幀才跳警告並重置。
4. 暫態警告計時管理功能。
"""

import time
from abc import ABC, abstractmethod
from typing import Callable, Dict, List, Optional, Sequence, Tuple

import config
from utils.types import ActiveSide, ExerciseFeedback, ExerciseStage, LandmarksMap, SideMode


class BaseExercise(ABC):
    """所有健身動作狀態機之抽象基底類別。"""

    name: str = "BaseExercise"

    def __init__(self, side_mode: SideMode = "auto") -> None:
        if side_mode not in ("auto", "left", "right"):
            raise ValueError(f"不支援的 side_mode：{side_mode!r}，須為 'auto'、'left' 或 'right'")
        self.side_mode: SideMode = side_mode
        self.rep_count: int = 0
        self.stage: ExerciseStage = "IDLE"

        self._active_side: ActiveSide = "left" if side_mode == "auto" else side_mode
        self._side_initialized: bool = side_mode != "auto"
        self._low_vis_frames: int = 0
        self._transient_warnings: Dict[str, float] = {}

        # 寬限緩衝期（1 ~ MAX_MISSING_FRAMES 幀）沿用之上一次有效偵測數據，避免單幀反光/模糊閃爍
        self._last_valid_primary_angle: Optional[float] = None
        self._last_valid_secondary_angle: Optional[float] = None
        self._last_valid_progress: float = 0.0
        self._last_valid_is_form_valid: bool = True
        self._last_valid_fault_segments: List[Tuple[int, int]] = []

    @abstractmethod
    def update(self, landmarks: Optional[LandmarksMap]) -> ExerciseFeedback:
        """接收平滑後關節點字典，更新動作狀態機並回傳當幀 ExerciseFeedback。"""

    def reset(self) -> None:
        """歸零動作計數、狀態回復 IDLE 並清除所有警告、快取與內部計數器。"""
        self.rep_count = 0
        self.stage = "IDLE"
        self._low_vis_frames = 0
        self._transient_warnings.clear()
        self._clear_last_valid_cache()
        if self.side_mode == "auto":
            self._side_initialized = False

    def _clear_last_valid_cache(self) -> None:
        """清除上一次有效偵測數據快取。"""
        self._last_valid_primary_angle = None
        self._last_valid_secondary_angle = None
        self._last_valid_progress = 0.0
        self._last_valid_is_form_valid = True
        self._last_valid_fault_segments = []

    def _select_active_side(
        self,
        landmarks: LandmarksMap,
        left_ids: Sequence[int],
        right_ids: Sequence[int],
        min_visibility: float = config.MIN_LANDMARK_VISIBILITY,
    ) -> Tuple[ActiveSide, Tuple[int, ...]]:
        """單側自適應選取當前採計之身體側與對應必要關節 ID。

        當 side_mode == 'auto' 時：
        1. 分別計算左側與右側必要關節的平均 Visibility 與最低 Visibility。
        2. 若僅有一側所有必要關節達標（最低 Visibility >= min_visibility），立即選取該側（無遲滯阻擋）。
        3. 若兩側皆未達標，選取平均 Visibility 較高之一側（便於 Debug 指出最接近達標側之缺失部位）。
        4. 若兩側皆達標，自動選取平均 Visibility 較高之一側（已初始化時輔以微小遲滯防微幅抖動）。
        """
        if self.side_mode == "left":
            self._active_side = "left"
            return "left", tuple(left_ids)
        if self.side_mode == "right":
            self._active_side = "right"
            return "right", tuple(right_ids)

        left_mean = self._mean_visibility(landmarks, left_ids)
        right_mean = self._mean_visibility(landmarks, right_ids)
        left_valid = self._min_visibility(landmarks, left_ids) >= min_visibility
        right_valid = self._min_visibility(landmarks, right_ids) >= min_visibility

        if left_valid and not right_valid:
            # 僅左側達標（右側可能被遮擋或出框），無條件立即切至左側
            self._active_side = "left"
            self._side_initialized = True
        elif right_valid and not left_valid:
            # 僅右側達標（左側可能被遮擋或出框），無條件立即切至右側
            self._active_side = "right"
            self._side_initialized = True
        elif not left_valid and not right_valid:
            # 兩側皆未達標時，取平均分數較高側供視覺 Debug 回報缺失關節
            self._active_side = "right" if right_mean > left_mean else "left"
            self._side_initialized = True
        elif not self._side_initialized:
            self._active_side = "right" if right_mean > left_mean else "left"
            self._side_initialized = True
        else:
            # 兩側皆達標：平均分數高出遲滯門檻即切換，避免正面兩側分數極接近時頻繁跳動
            if self._active_side == "left" and (right_mean - left_mean) > config.SIDE_SWITCH_HYSTERESIS:
                self._active_side = "right"
            elif self._active_side == "right" and (left_mean - right_mean) > config.SIDE_SWITCH_HYSTERESIS:
                self._active_side = "left"

        chosen_ids = tuple(left_ids) if self._active_side == "left" else tuple(right_ids)
        return self._active_side, chosen_ids

    @staticmethod
    def _mean_visibility(landmarks: LandmarksMap, ids: Sequence[int]) -> float:
        """計算指定關節點集合之平均可見度。"""
        if not ids:
            return 0.0
        total = 0.0
        for idx in ids:
            pt = landmarks.get(idx)
            if pt is not None:
                total += pt.visibility
        return total / float(len(ids))

    @staticmethod
    def _min_visibility(landmarks: Optional[LandmarksMap], ids: Sequence[int]) -> float:
        """計算指定關節點集合之最低可見度（若缺少任一關節點則視為 0.0）。"""
        if not landmarks or not ids:
            return 0.0
        min_vis = 1.0
        for idx in ids:
            pt = landmarks.get(idx)
            vis = pt.visibility if pt is not None else 0.0
            if vis < min_vis:
                min_vis = vis
        return min_vis

    @classmethod
    def _are_landmarks_visible(
        cls,
        landmarks: Optional[LandmarksMap],
        required_ids: Sequence[int],
        min_visibility: float = config.MIN_LANDMARK_VISIBILITY,
    ) -> bool:
        """檢查選定側之所有必要關節點最低可見度是否達標（>= min_visibility）。"""
        if not landmarks or not required_ids:
            return False
        return cls._min_visibility(landmarks, required_ids) >= min_visibility

    @staticmethod
    def _get_missing_joints(
        landmarks: Optional[LandmarksMap],
        required_ids: Sequence[int],
        min_visibility: float = config.MIN_LANDMARK_VISIBILITY,
    ) -> List[Tuple[str, float]]:
        """擷取目前缺失或可見度低於門檻之必要關節清單，依可見度由低至高排序。"""
        if not landmarks:
            return [("Pose", 0.0)]

        missing: List[Tuple[str, float]] = []
        for idx in required_ids:
            pt = landmarks.get(idx)
            vis = float(pt.visibility) if pt is not None else 0.0
            if pt is None or vis < min_visibility:
                joint_name = config.LANDMARK_NAMES_EN.get(idx, f"Joint{idx}")
                missing.append((joint_name, vis))

        missing.sort(key=lambda item: item[1])
        return missing

    def _record_valid_feedback(self, feedback: ExerciseFeedback) -> ExerciseFeedback:
        """記錄單幀有效偵測數據並重置連續掉幀計數。"""
        self._low_vis_frames = 0
        self._last_valid_primary_angle = feedback.primary_angle
        self._last_valid_secondary_angle = feedback.secondary_angle
        self._last_valid_progress = feedback.progress
        self._last_valid_is_form_valid = feedback.is_form_valid
        self._last_valid_fault_segments = list(feedback.fault_segments)
        return feedback

    def _handle_low_visibility_with_grace(
        self,
        landmarks: Optional[LandmarksMap],
        core_ids: Tuple[int, ...],
        low_vis_warning: str,
        reset_phase_cb: Callable[[], None],
    ) -> ExerciseFeedback:
        """具防抖動寬限機制的低可見度處理。

        - 寬限緩衝期（1 <= _low_vis_frames <= MAX_MISSING_FRAMES）：
          不中斷狀態機計數、不跳出「請調整鏡頭距離」警告，沿用上一幀有效角度與進度，
          但仍附帶 missing_joints 與 low_vis_frames 供畫面角落 Debug 區即時顯示。
        - 超過寬限門檻（_low_vis_frames > MAX_MISSING_FRAMES）：
          重置半程狀態回 IDLE（保留累計 rep_count），並正式跳出鏡頭調整警告與缺失關節資訊。
        """
        self._low_vis_frames += 1
        missing_joints = self._get_missing_joints(landmarks, core_ids)

        if self._low_vis_frames <= config.MAX_MISSING_FRAMES:
            transient_warnings = self._collect_transient_warnings()
            is_valid = self._last_valid_is_form_valid and not transient_warnings
            return ExerciseFeedback(
                exercise_name=self.name,
                rep_count=self.rep_count,
                stage=self.stage,
                primary_angle=self._last_valid_primary_angle,
                secondary_angle=self._last_valid_secondary_angle,
                progress=self._last_valid_progress,
                is_form_valid=is_valid,
                warnings=transient_warnings,
                active_side=self._active_side,
                core_landmark_ids=core_ids,
                fault_segments=list(self._last_valid_fault_segments),
                missing_joints=missing_joints,
                low_vis_frames=self._low_vis_frames,
            )

        # 連續掉幀超過寬限門檻：重置半程狀態（保留累計次數）並顯示調整鏡頭警告
        reset_phase_cb()
        self._clear_last_valid_cache()

        return ExerciseFeedback(
            exercise_name=self.name,
            rep_count=self.rep_count,
            stage=self.stage,
            primary_angle=None,
            secondary_angle=None,
            progress=0.0,
            is_form_valid=False,
            warnings=[low_vis_warning],
            active_side=self._active_side,
            core_landmark_ids=core_ids,
            fault_segments=[],
            missing_joints=missing_joints,
            low_vis_frames=self._low_vis_frames,
        )

    def _trigger_transient_warning(
        self,
        message: str,
        duration_sec: float = config.TRANSIENT_WARNING_DURATION_SEC,
    ) -> None:
        """登錄一則持續指定秒數的暫態錯誤提示（如半程動作未達標折返警告）。"""
        self._transient_warnings[message] = time.monotonic() + duration_sec

    def _clear_transient_warning(self, message: str) -> None:
        """主動移除特定暫態警告（例如使用者隨後立即做出達標動作時）。"""
        self._transient_warnings.pop(message, None)

    def _collect_transient_warnings(self) -> List[str]:
        """清理過期之暫態警告並回傳目前仍有效的警告清單。"""
        if not self._transient_warnings:
            return []
        now = time.monotonic()
        expired = [msg for msg, expire_ts in self._transient_warnings.items() if now >= expire_ts]
        for msg in expired:
            del self._transient_warnings[msg]
        return list(self._transient_warnings.keys())
