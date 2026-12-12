"""影像前處理演算法模組（Image Preprocessing）。

針對居家健身常見的低光源、室內逆光與高 ISO 感測器雜訊場景，提供：
1. 高斯濾波降噪（Gaussian Blur）：先行平滑高頻雜訊，防止後續對比度增強時將雜訊放大。
2. LAB 色彩空間 L 通道 CLAHE 對比度增強：提升暗部肢體輪廓對比，同時避免 BGR 直接等化造成色偏。
支援執行期即時開關（消融實驗）與左右分割對比視圖（Split-View）。
"""

import time
from typing import Optional, Tuple

import cv2
import numpy as np

import config
from utils.types import PreprocessConfig


def _normalize_odd_ksize(ksize: Tuple[int, int]) -> Tuple[int, int]:
    """驗證並確保高斯濾波核心尺寸為正奇數。"""
    kx, ky = int(ksize[0]), int(ksize[1])
    if kx <= 0 or ky <= 0:
        raise ValueError(f"高斯核心尺寸必須為正整數，收到：{ksize}")
    if kx % 2 == 0:
        kx += 1
    if ky % 2 == 0:
        ky += 1
    return (kx, ky)


def apply_gaussian_blur(
    frame: np.ndarray,
    ksize: Tuple[int, int] = config.GAUSSIAN_KSIZE,
    sigma_x: float = config.GAUSSIAN_SIGMA_X,
) -> np.ndarray:
    """套用高斯濾波以抑制高頻影像雜訊。"""
    valid_ksize = _normalize_odd_ksize(ksize)
    return cv2.GaussianBlur(frame, valid_ksize, sigmaX=sigma_x)


def apply_clahe(
    frame: np.ndarray,
    clip_limit: float = config.CLAHE_CLIP_LIMIT,
    tile_grid_size: Tuple[int, int] = config.CLAHE_TILE_GRID_SIZE,
    clahe_obj: Optional[cv2.CLAHE] = None,
) -> np.ndarray:
    """於 LAB 色彩空間之亮度通道（L）套用 CLAHE 自適應直方圖等化並轉回 BGR。"""
    lab = cv2.cvtColor(frame, cv2.COLOR_BGR2LAB)
    l_channel, a_channel, b_channel = cv2.split(lab)

    if clahe_obj is None:
        clahe_obj = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=tile_grid_size)

    l_enhanced = clahe_obj.apply(l_channel)
    merged_lab = cv2.merge((l_enhanced, a_channel, b_channel))
    return cv2.cvtColor(merged_lab, cv2.COLOR_LAB2BGR)


class ImagePreprocessor:
    """具即時狀態切換、耗時量測與對比視圖合成功能的影像前處理器。"""

    def __init__(self, pre_config: Optional[PreprocessConfig] = None) -> None:
        self.config = pre_config or PreprocessConfig(
            enable_gaussian=config.ENABLE_GAUSSIAN_DEFAULT,
            enable_clahe=config.ENABLE_CLAHE_DEFAULT,
            gaussian_ksize=config.GAUSSIAN_KSIZE,
            gaussian_sigma_x=config.GAUSSIAN_SIGMA_X,
            clahe_clip_limit=config.CLAHE_CLIP_LIMIT,
            clahe_tile_grid_size=config.CLAHE_TILE_GRID_SIZE,
            split_view=False,
        )
        self._cached_clahe: Optional[cv2.CLAHE] = None
        self._cached_clahe_params: Optional[Tuple[float, Tuple[int, int]]] = None

    def _get_clahe(self) -> cv2.CLAHE:
        """取得或更新快取之 OpenCV CLAHE 實例，減少逐幀重複建立物件的開銷。"""
        current_params = (self.config.clahe_clip_limit, self.config.clahe_tile_grid_size)
        if self._cached_clahe is None or self._cached_clahe_params != current_params:
            self._cached_clahe = cv2.createCLAHE(
                clipLimit=self.config.clahe_clip_limit,
                tileGridSize=self.config.clahe_tile_grid_size,
            )
            self._cached_clahe_params = current_params
        return self._cached_clahe

    def process(self, frame: np.ndarray) -> Tuple[np.ndarray, float]:
        """執行影像前處理管線，回傳 (處理後 BGR 影像, 前處理耗時 ms)。

        處理順序固定為：先高斯濾波降噪 -> 再 LAB L 通道 CLAHE 對比增強。
        若兩個開關皆為 False，則回傳原圖副本與 0.0 ms。
        """
        if not self.config.enable_gaussian and not self.config.enable_clahe:
            return frame.copy(), 0.0

        t_start = time.perf_counter()
        output = frame

        if self.config.enable_gaussian:
            output = apply_gaussian_blur(
                output,
                ksize=self.config.gaussian_ksize,
                sigma_x=self.config.gaussian_sigma_x,
            )

        if self.config.enable_clahe:
            output = apply_clahe(
                output,
                clip_limit=self.config.clahe_clip_limit,
                tile_grid_size=self.config.clahe_tile_grid_size,
                clahe_obj=self._get_clahe(),
            )

        elapsed_ms = (time.perf_counter() - t_start) * 1000.0
        return output, elapsed_ms

    def compose_split_view(self, raw_frame: np.ndarray, proc_frame: np.ndarray) -> np.ndarray:
        """合成左半原圖（RAW）、右半前處理（PREPROCESSED）之同框對比畫面。

        註：OpenCV 原生 putText 不支援中文字元，對比標籤採用英文以避免亂碼。
        """
        if raw_frame.shape != proc_frame.shape:
            proc_frame = cv2.resize(proc_frame, (raw_frame.shape[1], raw_frame.shape[0]))

        height, width = raw_frame.shape[:2]
        mid_x = width // 2

        composed = raw_frame.copy()
        composed[:, mid_x:] = proc_frame[:, mid_x:]

        # 繪製中央垂直分隔線
        cv2.line(composed, (mid_x, 0), (mid_x, height), config.COLOR_KEYPOINT_ACCENT, 2)

        # 繪製左右區塊頂部標籤底框（置於中央分隔線兩側，避免與左上/右上主 HUD 重疊）
        tag_y = 26
        left_label = "RAW"
        right_label = f"PREPROC ({self.describe_mode()})"

        self._draw_split_badge(composed, left_label, max(10, mid_x - 85), tag_y, config.COLOR_WARNING_AMBER)
        self._draw_split_badge(composed, right_label, min(width - 10, mid_x + 12), tag_y, config.COLOR_KEYPOINT_ACCENT)
        return composed

    @staticmethod
    def _draw_split_badge(
        canvas: np.ndarray,
        text: str,
        x: int,
        y: int,
        text_color: Tuple[int, int, int],
    ) -> None:
        """於分割對比視圖上繪製半透明文字標籤。"""
        font = cv2.FONT_HERSHEY_SIMPLEX
        scale = 0.52
        thickness = 1
        (tw, th), _ = cv2.getTextSize(text, font, scale, thickness)

        pad_x, pad_y = 7, 5
        x1 = max(0, x)
        y1 = max(0, y - th - pad_y)
        x2 = min(canvas.shape[1], x + tw + pad_x * 2)
        y2 = min(canvas.shape[0], y + pad_y)

        roi = canvas[y1:y2, x1:x2]
        if roi.size > 0:
            bg = np.full_like(roi, config.COLOR_HUD_BG)
            cv2.addWeighted(bg, 0.72, roi, 0.28, 0, dst=roi)

        cv2.putText(
            canvas,
            text,
            (x1 + pad_x, y),
            font,
            scale,
            text_color,
            thickness,
            cv2.LINE_AA,
        )

    def describe_mode(self) -> str:
        """回傳簡短前處理模式字串（供 HUD、截圖檔名與 CSV 實驗記錄使用）。"""
        g_on = self.config.enable_gaussian
        c_on = self.config.enable_clahe
        if g_on and c_on:
            return "G+C"
        if g_on:
            return "G"
        if c_on:
            return "C"
        return "OFF"

    def toggle_all(self) -> bool:
        """一鍵切換全部前處理：若任一功能開啟則全部關閉；若全關則同時開啟 Gaussian + CLAHE。"""
        any_enabled = self.config.enable_gaussian or self.config.enable_clahe
        new_state = not any_enabled
        self.config.enable_gaussian = new_state
        self.config.enable_clahe = new_state
        return new_state

    def toggle_gaussian(self) -> bool:
        """獨立切換高斯濾波降噪開關。"""
        self.config.enable_gaussian = not self.config.enable_gaussian
        return self.config.enable_gaussian

    def toggle_clahe(self) -> bool:
        """獨立切換 LAB-CLAHE 對比度增強開關。"""
        self.config.enable_clahe = not self.config.enable_clahe
        return self.config.enable_clahe

    def toggle_split_view(self) -> bool:
        """切換「左半原圖 / 右半前處理」分割對比顯示模式。"""
        self.config.split_view = not self.config.split_view
        return self.config.split_view
