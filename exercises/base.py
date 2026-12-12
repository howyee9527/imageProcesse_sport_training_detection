"""健身動作分析器抽象基底類別（BaseExercise）。

提供跨動作共用的身體活動側自動選擇（含遲滯防抖動機制）、
核心關節可見度檢查與暫態警告計時管理功能。
"""

import time
from abc import ABC, abstractmethod
from typing import Dict, List, Optional, Sequence, Tuple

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

    @abstractmethod
    def update(self, landmarks: Optional[LandmarksMap]) -> ExerciseFeedback:
        """接收平滑後關節點字典，更新動作狀態機並回傳當幀 ExerciseFeedback。"""

    def reset(self) -> None:
        """歸零動作計數、狀態回復 IDLE 並清除所有警告與內部計數器。"""
        self.rep_count = 0
        self.stage = "IDLE"
        self._low_vis_frames = 0
        self._transient_warnings.clear()
        if self.side_mode == "auto":
            self._side_initialized = False

    def _select_active_side(
        self,
        landmarks: LandmarksMap,
        left_ids: Sequence[int],
        right_ids: Sequence[int],
    ) -> Tuple[ActiveSide, Tuple[int, ...]]:
        """選擇當前採計之身體側與對應核心關節 ID。

        若 side_mode == 'auto'，比較左右兩側核心關節點的平均 visibility；
        為避免正面或斜側面可見度接近時左右頻繁跳動，僅當另一側高出當前側
        SIDE_SWITCH_HYSTERESIS (預設 0.10) 以上時才進行切換。
        """
        if self.side_mode == "left":
            self._active_side = "left"
            return "left", tuple(left_ids)
        if self.side_mode == "right":
            self._active_side = "right"
            return "right", tuple(right_ids)

        left_vis = self._mean_visibility(landmarks, left_ids)
        right_vis = self._mean_visibility(landmarks, right_ids)

        if not self._side_initialized:
            self._active_side = "right" if right_vis > left_vis else "left"
            self._side_initialized = True
        else:
            if self._active_side == "left" and (right_vis - left_vis) > config.SIDE_SWITCH_HYSTERESIS:
                self._active_side = "right"
            elif self._active_side == "right" and (left_vis - right_vis) > config.SIDE_SWITCH_HYSTERESIS:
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
    def _are_landmarks_visible(
        landmarks: Optional[LandmarksMap],
        required_ids: Sequence[int],
        min_visibility: float = config.MIN_LANDMARK_VISIBILITY,
    ) -> bool:
        """檢查所有核心關節點是否皆存在且達到最低可見度門檻。"""
        if not landmarks:
            return False
        for idx in required_ids:
            pt = landmarks.get(idx)
            if pt is None or pt.visibility < min_visibility:
                return False
        return True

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
