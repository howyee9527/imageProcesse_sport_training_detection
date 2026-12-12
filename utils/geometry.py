"""幾何夾角計算與關節座標平滑濾波模組（Geometry & Smoothing）。

包含：
1. 2D 像素座標三點向量夾角計算（防止零向量除以零與 arccos 浮點越界）。
2. 肢段向量相對垂直軸（向上 / 向下）之傾角計算。
3. 指數移動平均（EMA）關節座標平滑濾波器，抑制骨架高頻微幅抖動並量化位移抖動度。
"""

import math
from typing import Dict, Optional, Tuple

import numpy as np

import config
from utils.types import LandmarkPoint, LandmarksMap


def calculate_angle(
    a: Tuple[float, float],
    b: Tuple[float, float],
    c: Tuple[float, float],
) -> float:
    """計算以 b 為頂點之三點向量夾角（回傳角度範圍 0.0 ~ 180.0 度）。

    注意：輸入座標應為影像像素座標 (x_px, y_px)，避免非正方形長寬比造成角度失真。
    """
    ux = float(a[0]) - float(b[0])
    uy = float(a[1]) - float(b[1])
    vx = float(c[0]) - float(b[0])
    vy = float(c[1]) - float(b[1])

    norm_u = math.hypot(ux, uy)
    norm_v = math.hypot(vx, vy)
    denom = max(norm_u * norm_v, config.EPSILON)

    cos_theta = float(np.clip((ux * vx + uy * vy) / denom, -1.0, 1.0))
    return float(math.degrees(math.acos(cos_theta)))


def calculate_vertical_angle(
    start: Tuple[float, float],
    end: Tuple[float, float],
    upward: bool = True,
) -> float:
    """計算向量 (end - start) 相對影像垂直軸之夾角（回傳範圍 0.0 ~ 180.0 度）。

    於 OpenCV 影像座標系中，X 軸向右、Y 軸向下：
    - upward=True：與垂直向上單位向量 (0, -1) 之夾角（如深蹲髖指向肩之軀幹傾角）。
    - upward=False：與垂直向下單位向量 (0, 1) 之夾角（如肩膀指向手肘之大臂下垂傾角）。
    """
    dx = float(end[0]) - float(start[0])
    dy = float(end[1]) - float(start[1])

    length = max(math.hypot(dx, dy), config.EPSILON)
    # 與 (0, -1) 內積為 -dy；與 (0, 1) 內積為 +dy
    vertical_dot = -dy if upward else dy

    cos_theta = float(np.clip(vertical_dot / length, -1.0, 1.0))
    return float(math.degrees(math.acos(cos_theta)))


class EMASmoother:
    """指數移動平均（Exponential Moving Average）關節點平滑濾波器。

    數學定義：
        p_hat[t] = p[t]                                  (首幀或重置後初始化)
        p_hat[t] = alpha * p[t] + (1 - alpha) * p_hat[t-1]  (t >= 1)

    具備低可見度保護與連續失聯自動重置機制，避免噪點污染軌跡或人物重入鏡時產生拖影。
    """

    def __init__(
        self,
        alpha: float = config.EMA_ALPHA,
        min_visibility: float = config.MIN_LANDMARK_VISIBILITY,
        max_missing_frames: int = config.MAX_MISSING_FRAMES,
    ) -> None:
        if not (0.0 < alpha <= 1.0):
            raise ValueError(f"EMA 平滑係數 alpha 必須介於 (0.0, 1.0]，收到：{alpha}")
        self.alpha = alpha
        self.min_visibility = min_visibility
        self.max_missing_frames = max_missing_frames

        self._prev_landmarks: Dict[int, LandmarkPoint] = {}
        self._missing_frames: int = 0

    def update(
        self,
        landmarks: Optional[LandmarksMap],
    ) -> Tuple[Optional[LandmarksMap], float]:
        """更新當幀原始關節點，回傳 (平滑後關節點字典, 平均像素位移抖動 jitter_px)。"""
        if not landmarks:
            self._missing_frames += 1
            if self._missing_frames >= self.max_missing_frames:
                self.reset()
            return None, 0.0

        self._missing_frames = 0
        smoothed: LandmarksMap = {}
        displacements = []

        alpha = self.alpha
        one_minus_alpha = 1.0 - alpha

        for idx, curr in landmarks.items():
            prev = self._prev_landmarks.get(idx)

            if prev is None:
                # 首幀或新出現關節點：直接以當前觀測值初始化
                new_pt = LandmarkPoint(
                    x=curr.x,
                    y=curr.y,
                    z=curr.z,
                    visibility=curr.visibility,
                )
            elif curr.visibility < self.min_visibility:
                # 低可見度保護：暫緩以低信心噪點覆蓋歷史座標，但保留當幀實際 visibility 供下游判斷
                new_pt = LandmarkPoint(
                    x=prev.x,
                    y=prev.y,
                    z=prev.z,
                    visibility=curr.visibility,
                )
            else:
                new_x = alpha * curr.x + one_minus_alpha * prev.x
                new_y = alpha * curr.y + one_minus_alpha * prev.y
                new_z = alpha * curr.z + one_minus_alpha * prev.z
                new_pt = LandmarkPoint(
                    x=new_x,
                    y=new_y,
                    z=new_z,
                    visibility=curr.visibility,
                )
                displacements.append(math.hypot(new_x - prev.x, new_y - prev.y))

            smoothed[idx] = new_pt
            self._prev_landmarks[idx] = new_pt

        jitter_px = float(np.mean(displacements)) if displacements else 0.0
        return smoothed, jitter_px

    def reset(self) -> None:
        """清空濾波器歷史狀態與失聯幀計數。"""
        self._prev_landmarks.clear()
        self._missing_frames = 0
