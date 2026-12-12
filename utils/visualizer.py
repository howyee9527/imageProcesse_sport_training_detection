"""OpenCV HUD 畫面渲染與骨架視覺化模組（HUDVisualizer）。

畫面設計重點：
1. 半透明深色資訊面板（Alpha Blending），清楚呈現計數、狀態機與量化實驗指標且不遮擋動作。
2. 骨架色彩語意化：標準姿勢為翠綠色，核心關節為亮青色，違規肢段（如軀幹前傾、大臂晃動）即時標紅。
3. 文字編碼處理：由於 OpenCV 原生 cv2.putText 僅支援 ASCII（直接繪製中文會產生 '???' 亂碼並拖慢渲染），
   預設採用簡潔英文 HUD 標籤以確保最高即時 FPS；同時提供選配 Pillow 中文字型渲染模式（use_chinese=True）。
"""

from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

import cv2
import numpy as np

import config
from utils.types import ExerciseFeedback, LandmarksMap, PerformanceMetrics, PreprocessConfig

# MediaPipe Pose 主要軀幹與四肢骨架連線定義（獨立定義以避免測試環境耦合）
POSE_SKELETON_CONNECTIONS: Tuple[Tuple[int, int], ...] = (
    (11, 12),  # 雙肩連線
    (11, 23),  # 左軀幹
    (12, 24),  # 右軀幹
    (23, 24),  # 骨盆連線
    (11, 13),  # 左上臂
    (13, 15),  # 左前臂
    (12, 14),  # 右上臂
    (14, 16),  # 右前臂
    (23, 25),  # 左大腿
    (25, 27),  # 左小腿
    (27, 29),  # 左腳跟
    (27, 31),  # 左腳尖
    (24, 26),  # 右大腿
    (26, 28),  # 右小腿
    (28, 30),  # 右腳跟
    (28, 32),  # 右腳尖
)

# 英文警告代碼對應之繁體中文說明（供 --chinese-ui 選配模式與日誌對照）
WARNING_ZH_MAP: Dict[str, str] = {
    "Keep Chest Up!": "請抬頭挺胸，勿過度前傾！",
    "Squat Deeper!": "下蹲深度不足，請蹲低一點！",
    "Adjust Camera Distance": "請調整鏡頭距離（需拍到單側肩至腳踝）！",
    "Adjust Camera / Full Body": "請調整鏡頭距離以拍到全身！",
    "Keep Elbow Fixed!": "大臂過度晃動，請夾緊上臂勿借力！",
    "Curl Higher!": "彎舉高度不足，請完整收縮至頂點！",
    "Adjust Camera / Upper Body": "請調整鏡頭距離（需拍到單側上半身與手臂）！",
    "Show Full Arm": "請確保活動側手臂與肩膀完整入鏡！",
}

EXERCISE_ZH_MAP: Dict[str, str] = {
    "Squat": "深蹲",
    "Bicep Curl": "二頭肌彎舉",
}

SIDE_ZH_MAP: Dict[str, str] = {
    "left": "左側",
    "right": "右側",
}


class HUDVisualizer:
    """OpenCV 健身教練抬頭顯示器（HUD）渲染器。"""

    def __init__(self, use_chinese: bool = False) -> None:
        self.use_chinese = use_chinese
        self._pil_available = False
        self._pil_fonts: Dict[int, object] = {}
        self._font_path: Optional[str] = None

        if self.use_chinese:
            self._init_chinese_font()

    def _init_chinese_font(self) -> None:
        """嘗試載入 Pillow 與系統繁體中文字型；若環境未安裝則自動退回高效能英文模式。"""
        try:
            from PIL import ImageFont  # noqa: F401

            for candidate in config.CHINESE_FONT_CANDIDATES:
                if Path(candidate).is_file():
                    self._font_path = candidate
                    self._pil_available = True
                    return
        except ImportError:
            pass
        self.use_chinese = False

    def render(
        self,
        frame: np.ndarray,
        landmarks: Optional[LandmarksMap],
        feedback: ExerciseFeedback,
        metrics: PerformanceMetrics,
        pre_cfg: PreprocessConfig,
        is_paused: bool = False,
    ) -> np.ndarray:
        """將骨架連線、角度標註、左右雙資訊面板、進度條與警告訊息繪製於影像副本上。"""
        canvas = frame.copy()

        # 1. 繪製人體骨架、違規紅色肢段與關節夾角數值
        if landmarks:
            self._draw_skeleton(canvas, landmarks, feedback)

        # 2. 繪製左上「動作狀態主面板」與角落「側別 / 缺失關節 Debug 提示列」
        self._draw_exercise_panel(canvas, feedback)
        self._draw_visibility_debug_badge(canvas, feedback)

        # 3. 繪製右上「系統效能與實驗監控面板」
        self._draw_metrics_panel(canvas, metrics, pre_cfg, is_paused=is_paused)

        # 4. 繪製右側「垂直動作進度條」
        self._draw_progress_bar(canvas, feedback.progress)

        # 5. 若有姿勢違規或超時低可見度，於下方中央繪製警示橫幅（附缺失部位 Debug 資訊）
        if feedback.warnings:
            self._draw_warning_banner(canvas, feedback)

        # 6. 繪製最底部快捷鍵提示狀態列
        self._draw_bottom_shortcut_bar(canvas)

        return canvas

    def _draw_skeleton(
        self,
        canvas: np.ndarray,
        landmarks: LandmarksMap,
        feedback: ExerciseFeedback,
    ) -> None:
        """繪製人體骨架連線與核心關節點，並於主要運動關節旁標示即時夾角度數。"""
        fault_pairs: Set[Tuple[int, int]] = set()
        for u, v in feedback.fault_segments:
            fault_pairs.add((u, v))
            fault_pairs.add((v, u))

        core_set = set(feedback.core_landmark_ids)

        # 繪製肢段連線
        for idx_a, idx_b in POSE_SKELETON_CONNECTIONS:
            pt_a = landmarks.get(idx_a)
            pt_b = landmarks.get(idx_b)
            if pt_a is None or pt_b is None:
                continue
            if (
                pt_a.visibility < config.MIN_LANDMARK_VISIBILITY
                or pt_b.visibility < config.MIN_LANDMARK_VISIBILITY
            ):
                continue

            p1 = (int(round(pt_a.x)), int(round(pt_a.y)))
            p2 = (int(round(pt_b.x)), int(round(pt_b.y)))

            is_fault = (idx_a, idx_b) in fault_pairs
            is_core_edge = idx_a in core_set and idx_b in core_set

            if is_fault:
                color = config.COLOR_ALERT_RED
                thickness = 4
            elif is_core_edge:
                color = config.COLOR_SKELETON_NORMAL
                thickness = 3
            else:
                color = (90, 165, 95)
                thickness = 2

            cv2.line(canvas, p1, p2, color, thickness, cv2.LINE_AA)

        # 繪製關節圓點
        for idx, pt in landmarks.items():
            if idx < 11 or pt.visibility < config.MIN_LANDMARK_VISIBILITY:
                continue
            center = (int(round(pt.x)), int(round(pt.y)))
            if idx in core_set:
                cv2.circle(canvas, center, 7, config.COLOR_HUD_BG, -1, cv2.LINE_AA)
                cv2.circle(canvas, center, 5, config.COLOR_KEYPOINT_ACCENT, -1, cv2.LINE_AA)
            else:
                cv2.circle(canvas, center, 3, config.COLOR_SKELETON_NORMAL, -1, cv2.LINE_AA)

        # 於主要關節頂點旁標註即時角度（深蹲標於膝蓋 core_ids[2]，彎舉標於手肘 core_ids[1]）
        if feedback.primary_angle is not None and len(feedback.core_landmark_ids) >= 3:
            vertex_idx = (
                feedback.core_landmark_ids[2]
                if feedback.exercise_name == "Squat"
                else feedback.core_landmark_ids[1]
            )
            vertex_pt = landmarks.get(vertex_idx)
            if vertex_pt is not None and vertex_pt.visibility >= config.MIN_LANDMARK_VISIBILITY:
                vx = int(round(vertex_pt.x)) + 14
                vy = int(round(vertex_pt.y)) - 8
                angle_label = f"{feedback.primary_angle:.0f} deg"
                self._draw_outlined_ascii(
                    canvas,
                    angle_label,
                    (vx, vy),
                    scale=0.58,
                    color=config.COLOR_KEYPOINT_ACCENT,
                )

    @staticmethod
    def _format_side_tag(active_side: str) -> str:
        """將 active_side 轉為簡短側別標籤（Side: L 或 Side: R）。"""
        return "Side: L" if active_side == "left" else "Side: R"

    @staticmethod
    def _format_missing_joints(missing_joints: List[Tuple[str, float]], max_items: int = 2) -> str:
        """將缺失/低信心關節清單格式化為簡潔 Debug 字串（如 Missing: Ankle (0.32)）。"""
        if not missing_joints:
            return ""
        shown = [f"{name} ({vis:.2f})" for name, vis in missing_joints[:max_items]]
        extra = len(missing_joints) - len(shown)
        suffix = f" +{extra}" if extra > 0 else ""
        return "Missing: " + ", ".join(shown) + suffix

    def _draw_exercise_panel(self, canvas: np.ndarray, feedback: ExerciseFeedback) -> None:
        """繪製左上角動作主面板（模式、側別、次數、狀態、主/輔關節角度）。"""
        x1, y1, panel_w, panel_h = 16, 16, 290, 168
        self._draw_alpha_box(canvas, x1, y1, x1 + panel_w, y1 + panel_h)

        is_squat = feedback.exercise_name == "Squat"
        side_tag = self._format_side_tag(feedback.active_side)
        p_str = f"{feedback.primary_angle:5.1f} deg" if feedback.primary_angle is not None else "  --  deg"
        s_str = f"{feedback.secondary_angle:5.1f} deg" if feedback.secondary_angle is not None else "  --  deg"

        stage_color = (
            config.COLOR_WARNING_AMBER
            if feedback.stage == "IDLE"
            else (config.COLOR_SKELETON_NORMAL if feedback.is_form_valid else config.COLOR_ALERT_RED)
        )

        if self.use_chinese and self._pil_available:
            ex_zh = EXERCISE_ZH_MAP.get(feedback.exercise_name, feedback.exercise_name)
            p_name = "膝關節角" if is_squat else "肘關節角"
            s_name = "軀幹傾角" if is_squat else "大臂擺角"
            self._draw_pil_texts(
                canvas,
                [
                    (f"模式 : {ex_zh} ({side_tag})", (x1 + 14, y1 + 12), 18, config.COLOR_KEYPOINT_ACCENT),
                    (f"次數 : {feedback.rep_count}", (x1 + 14, y1 + 40), 26, config.COLOR_TEXT_WHITE),
                    (f"狀態 : {feedback.stage}", (x1 + 14, y1 + 78), 18, stage_color),
                    (f"{p_name} : {p_str}", (x1 + 14, y1 + 108), 16, config.COLOR_TEXT_WHITE),
                    (f"{s_name} : {s_str}", (x1 + 14, y1 + 134), 16, config.COLOR_TEXT_MUTED),
                ],
            )
            return

        # OpenCV 原生高效能英文渲染（避免原生 cv2.putText 繪製中文產生 ??? 亂碼）
        mode_str = f"MODE : {feedback.exercise_name.upper()} | {side_tag}"
        p_label = "KNEE " if is_squat else "ELBOW"
        s_label = "TORSO" if is_squat else "UPARM"

        cv2.putText(
            canvas, mode_str, (x1 + 14, y1 + 30),
            cv2.FONT_HERSHEY_SIMPLEX, 0.50, config.COLOR_KEYPOINT_ACCENT, 1, cv2.LINE_AA,
        )
        cv2.putText(
            canvas, f"REPS : {feedback.rep_count}", (x1 + 14, y1 + 68),
            cv2.FONT_HERSHEY_SIMPLEX, 0.90, config.COLOR_TEXT_WHITE, 2, cv2.LINE_AA,
        )
        cv2.putText(
            canvas, f"STAGE: {feedback.stage}", (x1 + 14, y1 + 100),
            cv2.FONT_HERSHEY_SIMPLEX, 0.58, stage_color, 2, cv2.LINE_AA,
        )
        cv2.putText(
            canvas, f"{p_label}: {p_str}", (x1 + 14, y1 + 128),
            cv2.FONT_HERSHEY_SIMPLEX, 0.52, config.COLOR_TEXT_WHITE, 1, cv2.LINE_AA,
        )
        cv2.putText(
            canvas, f"{s_label}: {s_str}", (x1 + 14, y1 + 152),
            cv2.FONT_HERSHEY_SIMPLEX, 0.52, config.COLOR_TEXT_MUTED, 1, cv2.LINE_AA,
        )

    def _draw_visibility_debug_badge(self, canvas: np.ndarray, feedback: ExerciseFeedback) -> None:
        """於左上主面板正下方繪製視覺 Debug 提示列（顯示 Side: L/R 與具體缺失關節名稱/信心度）。"""
        side_tag = self._format_side_tag(feedback.active_side)
        missing_text = self._format_missing_joints(feedback.missing_joints)

        if not missing_text:
            debug_text = f"{side_tag} | Joints: OK"
            text_color = config.COLOR_SKELETON_NORMAL
            border_color: Optional[Tuple[int, int, int]] = None
        elif feedback.low_vis_frames <= config.MAX_MISSING_FRAMES:
            debug_text = f"{side_tag} | {missing_text} [{feedback.low_vis_frames}/{config.MAX_MISSING_FRAMES}]"
            text_color = config.COLOR_WARNING_AMBER
            border_color = config.COLOR_WARNING_AMBER
        else:
            debug_text = f"{side_tag} | {missing_text}"
            text_color = config.COLOR_ALERT_RED
            border_color = config.COLOR_ALERT_RED

        font = cv2.FONT_HERSHEY_SIMPLEX
        scale = 0.46
        thickness = 1
        (tw, th), _ = cv2.getTextSize(debug_text, font, scale, thickness)

        x1, y1 = 16, 192
        pad_x, pad_y = 10, 7
        box_w = min(canvas.shape[1] - 32, max(290, tw + pad_x * 2))
        box_h = th + pad_y * 2
        x2, y2 = x1 + box_w, y1 + box_h

        self._draw_alpha_box(canvas, x1, y1, x2, y2, alpha=0.72)
        if border_color is not None:
            cv2.rectangle(canvas, (x1, y1), (x2, y2), border_color, 1)

        cv2.putText(
            canvas,
            debug_text,
            (x1 + pad_x, y1 + pad_y + th - 1),
            font,
            scale,
            text_color,
            thickness,
            cv2.LINE_AA,
        )

    def _draw_metrics_panel(
        self,
        canvas: np.ndarray,
        metrics: PerformanceMetrics,
        pre_cfg: PreprocessConfig,
        is_paused: bool = False,
    ) -> None:
        """繪製右上角系統效能與前處理實驗監控面板。"""
        height, width = canvas.shape[:2]
        panel_w, panel_h = 280, 140
        x1 = max(16, width - panel_w - 16)
        y1 = 16
        self._draw_alpha_box(canvas, x1, y1, x1 + panel_w, y1 + panel_h)

        if pre_cfg.enable_gaussian and pre_cfg.enable_clahe:
            pre_status = f"ON (G+C) {metrics.preprocess_ms:.1f}ms"
            pre_color = config.COLOR_SKELETON_NORMAL
        elif pre_cfg.enable_gaussian:
            pre_status = f"ON (G) {metrics.preprocess_ms:.1f}ms"
            pre_color = config.COLOR_KEYPOINT_ACCENT
        elif pre_cfg.enable_clahe:
            pre_status = f"ON (C) {metrics.preprocess_ms:.1f}ms"
            pre_color = config.COLOR_KEYPOINT_ACCENT
        else:
            pre_status = "OFF (RAW) 0.0ms"
            pre_color = config.COLOR_WARNING_AMBER

        vis_color = (
            config.COLOR_SKELETON_NORMAL
            if metrics.core_visibility >= config.LOW_CONFIDENCE_THRESHOLD
            else config.COLOR_ALERT_RED
        )

        fps_text = f"FPS      : {metrics.fps:4.1f}" + (" [PAUSED]" if is_paused else "")
        rec_text = "REC      : LOGGING (CSV)" if metrics.is_logging else "REC      : STANDBY [L]"
        rec_color = config.COLOR_ALERT_RED if metrics.is_logging else config.COLOR_TEXT_MUTED

        cv2.putText(
            canvas, fps_text, (x1 + 14, y1 + 30),
            cv2.FONT_HERSHEY_SIMPLEX, 0.52, config.COLOR_TEXT_WHITE, 1, cv2.LINE_AA,
        )
        cv2.putText(
            canvas, f"PREPROC  : {pre_status}", (x1 + 14, y1 + 58),
            cv2.FONT_HERSHEY_SIMPLEX, 0.50, pre_color, 1, cv2.LINE_AA,
        )
        cv2.putText(
            canvas, f"VIS(CORE): {metrics.core_visibility:.2f} (ALL {metrics.all_visibility:.2f})",
            (x1 + 14, y1 + 86),
            cv2.FONT_HERSHEY_SIMPLEX, 0.48, vis_color, 1, cv2.LINE_AA,
        )
        cv2.putText(
            canvas, rec_text, (x1 + 14, y1 + 116),
            cv2.FONT_HERSHEY_SIMPLEX, 0.50, rec_color, 1 if not metrics.is_logging else 2, cv2.LINE_AA,
        )
        if metrics.is_logging:
            cv2.circle(canvas, (x1 + panel_w - 20, y1 + 111), 6, config.COLOR_ALERT_RED, -1, cv2.LINE_AA)

    def _draw_progress_bar(self, canvas: np.ndarray, progress: float) -> None:
        """於畫面右緣繪製垂直動作完成度進度條（0% ~ 100%）。"""
        height, width = canvas.shape[:2]
        bar_w = 22
        bar_top = 185
        bar_bottom = max(bar_top + 80, height - 85)
        bar_x1 = width - bar_w - 22
        bar_x2 = bar_x1 + bar_w

        if bar_bottom <= bar_top or bar_x1 < 0:
            return

        self._draw_alpha_box(canvas, bar_x1 - 4, bar_top - 28, bar_x2 + 4, bar_bottom + 6)
        cv2.rectangle(canvas, (bar_x1, bar_top), (bar_x2, bar_bottom), config.COLOR_TEXT_MUTED, 1)

        clamped = float(np.clip(progress, 0.0, 100.0))
        fill_h = int(round((bar_bottom - bar_top - 2) * (clamped / 100.0)))
        if fill_h > 0:
            fill_top = bar_bottom - 1 - fill_h
            fill_color = (
                config.COLOR_SKELETON_NORMAL if clamped >= 95.0 else config.COLOR_KEYPOINT_ACCENT
            )
            cv2.rectangle(canvas, (bar_x1 + 2, fill_top), (bar_x2 - 2, bar_bottom - 1), fill_color, -1)

        pct_str = f"{int(round(clamped)):3d}%"
        cv2.putText(
            canvas, pct_str, (bar_x1 - 8, bar_top - 8),
            cv2.FONT_HERSHEY_SIMPLEX, 0.45, config.COLOR_TEXT_WHITE, 1, cv2.LINE_AA,
        )

    def _draw_warning_banner(self, canvas: np.ndarray, feedback: ExerciseFeedback) -> None:
        """於畫面中下方繪製醒目的錯誤姿勢糾正警告框，並於旁附上側別與具體缺失關節資訊。"""
        height, width = canvas.shape[:2]
        banner_h = 44
        y2 = height - 44
        y1 = y2 - banner_h

        warnings = feedback.warnings
        side_tag = self._format_side_tag(feedback.active_side)
        missing_text = self._format_missing_joints(feedback.missing_joints)
        debug_suffix = f" | {side_tag} | {missing_text}" if missing_text else ""

        if self.use_chinese and self._pil_available:
            zh_msgs = [WARNING_ZH_MAP.get(w, w) for w in warnings]
            full_text = "警告：" + " / ".join(zh_msgs)
            if missing_text:
                full_text += f" [{side_tag} | {missing_text}]"
            banner_w = min(width - 40, max(360, len(full_text) * 18 + 36))
            x1 = (width - banner_w) // 2
            x2 = x1 + banner_w
            self._draw_alpha_box(canvas, x1, y1, x2, y2, bg_color=(20, 20, 95), alpha=0.80)
            cv2.rectangle(canvas, (x1, y1), (x2, y2), config.COLOR_ALERT_RED, 2)
            self._draw_pil_texts(canvas, [(full_text, (x1 + 18, y1 + 10), 18, config.COLOR_TEXT_WHITE)])
            return

        full_text = "WARNING: " + " | ".join(warnings) + debug_suffix
        font = cv2.FONT_HERSHEY_SIMPLEX
        scale = 0.58
        thickness = 2
        (tw, th), _ = cv2.getTextSize(full_text, font, scale, thickness)

        # 若含缺失關節名稱較長，自動微調字體大小避免超出視窗寬度被截斷
        max_text_w = max(120, width - 64)
        if tw > max_text_w:
            scale = max(0.42, scale * (max_text_w / float(tw)))
            thickness = 1
            (tw, th), _ = cv2.getTextSize(full_text, font, scale, thickness)

        banner_w = min(width - 32, tw + 36)
        x1 = max(16, (width - banner_w) // 2)
        x2 = x1 + banner_w

        self._draw_alpha_box(canvas, x1, y1, x2, y2, bg_color=(20, 20, 95), alpha=0.80)
        cv2.rectangle(canvas, (x1, y1), (x2, y2), config.COLOR_ALERT_RED, 2)
        text_x = max(x1 + 12, x1 + (banner_w - tw) // 2)
        text_y = y1 + (banner_h + th) // 2 - 2
        cv2.putText(
            canvas, full_text, (text_x, text_y),
            font, scale, config.COLOR_TEXT_WHITE, thickness, cv2.LINE_AA,
        )

    def _draw_bottom_shortcut_bar(self, canvas: np.ndarray) -> None:
        """於視窗最底部繪製快捷鍵操作提示列。"""
        height, width = canvas.shape[:2]
        bar_h = 30
        self._draw_alpha_box(canvas, 0, height - bar_h, width, height, alpha=0.78)

        shortcut_text = (
            "[1]Squat  [2]Curl  [P]Preproc  [C]CLAHE  [G]Blur  "
            "[V]Split  [S]Snap  [L]Log  [Space]Pause  [R]Reset  [Q]Quit"
        )
        cv2.putText(
            canvas,
            shortcut_text,
            (14, height - 10),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.42,
            config.COLOR_TEXT_MUTED,
            1,
            cv2.LINE_AA,
        )

    @staticmethod
    def _draw_alpha_box(
        canvas: np.ndarray,
        x1: int,
        y1: int,
        x2: int,
        y2: int,
        bg_color: Tuple[int, int, int] = config.COLOR_HUD_BG,
        alpha: float = config.HUD_BG_ALPHA,
    ) -> None:
        """於影像指定矩形區域執行 Alpha Blending 半透明底框合成。"""
        h, w = canvas.shape[:2]
        cx1, cy1 = max(0, x1), max(0, y1)
        cx2, cy2 = min(w, x2), min(h, y2)
        if cx2 <= cx1 or cy2 <= cy1:
            return

        roi = canvas[cy1:cy2, cx1:cx2]
        overlay = np.full_like(roi, bg_color)
        cv2.addWeighted(overlay, alpha, roi, 1.0 - alpha, 0, dst=roi)

    @staticmethod
    def _draw_outlined_ascii(
        canvas: np.ndarray,
        text: str,
        pos: Tuple[int, int],
        scale: float = 0.55,
        color: Tuple[int, int, int] = config.COLOR_TEXT_WHITE,
    ) -> None:
        """繪製具深色描邊之高對比 ASCII 文字，確保於明亮背景上依然清晰可讀。"""
        cv2.putText(
            canvas, text, pos, cv2.FONT_HERSHEY_SIMPLEX, scale, (10, 10, 10), 3, cv2.LINE_AA
        )
        cv2.putText(
            canvas, text, pos, cv2.FONT_HERSHEY_SIMPLEX, scale, color, 1, cv2.LINE_AA
        )

    def _draw_pil_texts(
        self,
        canvas: np.ndarray,
        items: List[Tuple[str, Tuple[int, int], int, Tuple[int, int, int]]],
    ) -> None:
        """透過 Pillow 批次繪製繁體中文文字（選配模式，減少多次 BGR/RGB 轉換開銷）。"""
        if not self._pil_available or self._font_path is None:
            return
        from PIL import Image, ImageDraw, ImageFont

        rgb_img = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB)
        pil_img = Image.fromarray(rgb_img)
        draw = ImageDraw.Draw(pil_img)

        for text, (x, y), size, bgr_color in items:
            font = self._pil_fonts.get(size)
            if font is None:
                font = ImageFont.truetype(self._font_path, size)
                self._pil_fonts[size] = font
            rgb_color = (bgr_color[2], bgr_color[1], bgr_color[0])
            draw.text((x, y), text, font=font, fill=rgb_color)

        canvas[:] = cv2.cvtColor(np.asarray(pil_img), cv2.COLOR_RGB2BGR)
