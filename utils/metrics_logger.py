"""實驗指標計算、CSV 匯出與對比截圖模組（MetricsLogger）。

負責：
1. 維護滑動視窗計算即時移動平均 FPS。
2. 計算核心關節與全身 33 關節點之平均 Visibility Score。
3. 匯出逐幀實驗數據至 CSV（outputs/logs/），並於結束時輸出定量彙總統計（供期末報告製表）。
4. 成組儲存「Raw 原圖 / Preprocessed 結果圖 / HUD 疊加圖」至 outputs/snapshots/。
"""

import csv
from collections import deque
from datetime import datetime
from pathlib import Path
from typing import Deque, Dict, Optional, Sequence, TextIO, Tuple

import cv2
import numpy as np

import config
from utils.types import ExerciseFeedback, LandmarksMap, PerformanceMetrics, PreprocessConfig


class MetricsLogger:
    """系統效能監控與期末報告實驗數據記錄器。"""

    CSV_HEADERS = [
        "frame_idx",
        "timestamp",
        "exercise",
        "active_side",
        "stage",
        "rep_count",
        "preprocess_mode",
        "fps",
        "preprocess_ms",
        "inference_ms",
        "total_ms",
        "core_visibility",
        "all_visibility",
        "jitter_px",
        "primary_angle",
        "secondary_angle",
        "is_form_valid",
        "warnings",
    ]

    def __init__(
        self,
        logs_dir: Path = config.LOGS_DIR,
        snapshots_dir: Path = config.SNAPSHOTS_DIR,
        fps_window_size: int = config.FPS_WINDOW_SIZE,
    ) -> None:
        self.logs_dir = Path(logs_dir)
        self.snapshots_dir = Path(snapshots_dir)
        self._frame_dts: Deque[float] = deque(maxlen=max(1, fps_window_size))

        self._csv_file: Optional[TextIO] = None
        self._csv_writer: Optional[csv.writer] = None
        self._current_log_path: Optional[Path] = None

        # 單次記錄區間累加統計
        self._logged_frames: int = 0
        self._sum_fps: float = 0.0
        self._sum_pre_ms: float = 0.0
        self._sum_inf_ms: float = 0.0
        self._sum_tot_ms: float = 0.0
        self._sum_core_vis: float = 0.0
        self._sum_all_vis: float = 0.0
        self._sum_jitter: float = 0.0
        self._low_conf_frames: int = 0

    @property
    def is_logging(self) -> bool:
        """回傳目前是否處於 CSV 實驗數據記錄狀態。"""
        return self._csv_file is not None

    def update_fps(self, frame_dt_sec: float) -> float:
        """輸入單幀耗時（秒），回傳滑動視窗移動平均 FPS。"""
        if frame_dt_sec > 0.0:
            self._frame_dts.append(frame_dt_sec)
        if not self._frame_dts:
            return 0.0
        avg_dt = sum(self._frame_dts) / len(self._frame_dts)
        return (1.0 / avg_dt) if avg_dt > config.EPSILON else 0.0

    @staticmethod
    def compute_visibility_stats(
        landmarks: Optional[LandmarksMap],
        core_ids: Sequence[int],
    ) -> Tuple[float, float]:
        """計算 (核心關節平均可見度, 全身 33 點平均可見度)。"""
        if not landmarks:
            return 0.0, 0.0

        all_vals = [pt.visibility for pt in landmarks.values()]
        all_vis = float(np.mean(all_vals)) if all_vals else 0.0

        if core_ids:
            core_vals = [landmarks[idx].visibility for idx in core_ids if idx in landmarks]
            core_vis = float(np.mean(core_vals)) if len(core_vals) == len(core_ids) else 0.0
        else:
            core_vis = all_vis

        return core_vis, all_vis

    @staticmethod
    def _format_preproc_tag(pre_cfg: PreprocessConfig) -> str:
        if pre_cfg.enable_gaussian and pre_cfg.enable_clahe:
            return "G+C"
        if pre_cfg.enable_gaussian:
            return "G_only"
        if pre_cfg.enable_clahe:
            return "C_only"
        return "RAW"

    def start_session(self, exercise_name: str, pre_cfg: PreprocessConfig) -> str:
        """開啟新的 CSV 實驗記錄檔並初始化統計累加器，回傳檔案路徑。"""
        if self.is_logging:
            self.stop_session()

        self.logs_dir.mkdir(parents=True, exist_ok=True)
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        safe_ex = exercise_name.lower().replace(" ", "_")
        mode_tag = self._format_preproc_tag(pre_cfg)

        filename = f"metrics_{safe_ex}_{mode_tag}_{ts}.csv"
        file_path = self.logs_dir / filename

        self._csv_file = open(file_path, mode="w", newline="", encoding="utf-8-sig")
        self._csv_writer = csv.writer(self._csv_file)
        self._csv_writer.writerow(self.CSV_HEADERS)
        self._current_log_path = file_path

        self._logged_frames = 0
        self._sum_fps = 0.0
        self._sum_pre_ms = 0.0
        self._sum_inf_ms = 0.0
        self._sum_tot_ms = 0.0
        self._sum_core_vis = 0.0
        self._sum_all_vis = 0.0
        self._sum_jitter = 0.0
        self._low_conf_frames = 0

        return str(file_path)

    def log_frame(
        self,
        frame_idx: int,
        feedback: ExerciseFeedback,
        metrics: PerformanceMetrics,
        pre_cfg: PreprocessConfig,
    ) -> None:
        """將單幀量化指標寫入 CSV 並累加區間統計數據。"""
        if not self.is_logging or self._csv_writer is None:
            return

        now_iso = datetime.now().isoformat(timespec="milliseconds")
        mode_tag = self._format_preproc_tag(pre_cfg)
        p_angle = f"{feedback.primary_angle:.2f}" if feedback.primary_angle is not None else ""
        s_angle = f"{feedback.secondary_angle:.2f}" if feedback.secondary_angle is not None else ""

        self._csv_writer.writerow(
            [
                frame_idx,
                now_iso,
                feedback.exercise_name,
                feedback.active_side,
                feedback.stage,
                feedback.rep_count,
                mode_tag,
                f"{metrics.fps:.2f}",
                f"{metrics.preprocess_ms:.3f}",
                f"{metrics.inference_ms:.3f}",
                f"{metrics.total_ms:.3f}",
                f"{metrics.core_visibility:.4f}",
                f"{metrics.all_visibility:.4f}",
                f"{metrics.jitter_px:.3f}",
                p_angle,
                s_angle,
                int(feedback.is_form_valid),
                " | ".join(feedback.warnings),
            ]
        )

        self._logged_frames += 1
        self._sum_fps += metrics.fps
        self._sum_pre_ms += metrics.preprocess_ms
        self._sum_inf_ms += metrics.inference_ms
        self._sum_tot_ms += metrics.total_ms
        self._sum_core_vis += metrics.core_visibility
        self._sum_all_vis += metrics.all_visibility
        self._sum_jitter += metrics.jitter_px
        if metrics.core_visibility < config.LOW_CONFIDENCE_THRESHOLD:
            self._low_conf_frames += 1

    def stop_session(self) -> Dict[str, float]:
        """結束 CSV 記錄並回傳該實驗區間之平均指標彙總字典。"""
        if self._csv_file is not None:
            self._csv_file.flush()
            self._csv_file.close()
            self._csv_file = None
            self._csv_writer = None

        n = self._logged_frames
        if n <= 0:
            return {
                "total_frames": 0.0,
                "avg_fps": 0.0,
                "avg_preprocess_ms": 0.0,
                "avg_inference_ms": 0.0,
                "avg_total_ms": 0.0,
                "avg_core_visibility": 0.0,
                "avg_all_visibility": 0.0,
                "low_conf_ratio_pct": 0.0,
                "avg_jitter_px": 0.0,
            }

        return {
            "total_frames": float(n),
            "avg_fps": self._sum_fps / n,
            "avg_preprocess_ms": self._sum_pre_ms / n,
            "avg_inference_ms": self._sum_inf_ms / n,
            "avg_total_ms": self._sum_tot_ms / n,
            "avg_core_visibility": self._sum_core_vis / n,
            "avg_all_visibility": self._sum_all_vis / n,
            "low_conf_ratio_pct": (self._low_conf_frames / n) * 100.0,
            "avg_jitter_px": self._sum_jitter / n,
        }

    def save_snapshot(
        self,
        raw_frame: np.ndarray,
        proc_frame: np.ndarray,
        hud_frame: np.ndarray,
        tag: str = "exp",
    ) -> str:
        """將當前幀之 Raw 原圖、Preprocessed 前處理圖與 HUD 完整畫面成組存檔。"""
        self.snapshots_dir.mkdir(parents=True, exist_ok=True)
        ts = datetime.now().strftime("%Y%m%d_%H%M%S_%f")[:-3]
        safe_tag = "".join(ch if (ch.isalnum() or ch in ("_", "-", "+")) else "_" for ch in tag)
        prefix = self.snapshots_dir / f"snap_{safe_tag}_{ts}"

        cv2.imwrite(f"{prefix}_1_raw.png", raw_frame)
        cv2.imwrite(f"{prefix}_2_preprocessed.png", proc_frame)
        cv2.imwrite(f"{prefix}_3_hud.png", hud_frame)
        return str(prefix)
