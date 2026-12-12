"""共用資料結構與型別合約（Type Contracts）。

集中定義各模組間傳遞的資料結構，確保影像前處理、幾何濾波、
動作狀態機與視覺化模組之間維持高內聚、低耦合的介面合約。
"""

from dataclasses import dataclass, field
from typing import Dict, List, Literal, Optional, Tuple

ExerciseStage = Literal["IDLE", "DOWN", "UP"]
ActiveSide = Literal["left", "right"]
SideMode = Literal["auto", "left", "right"]


@dataclass
class LandmarkPoint:
    """單一關節點座標（像素座標與正規化可見度）。"""

    x: float  # 像素 X 座標 (0 ~ frame_width)
    y: float  # 像素 Y 座標 (0 ~ frame_height)
    z: float  # MediaPipe 相對深度
    visibility: float  # 信心度 / 可見度 (0.0 ~ 1.0)


# 以 MediaPipe Pose Landmark ID (0~32) 為鍵之關節點字典
LandmarksMap = Dict[int, LandmarkPoint]


@dataclass
class PreprocessConfig:
    """影像前處理即時設定。"""

    enable_gaussian: bool = True
    enable_clahe: bool = True
    gaussian_ksize: Tuple[int, int] = (5, 5)
    gaussian_sigma_x: float = 0.0
    clahe_clip_limit: float = 2.5
    clahe_tile_grid_size: Tuple[int, int] = (8, 8)
    split_view: bool = False  # True 時畫面顯示左半 Raw / 右半 Preprocessed 對比


@dataclass
class ExerciseFeedback:
    """動作分析器單幀回傳合約。"""

    exercise_name: str  # 動作名稱，如 "Squat" 或 "Bicep Curl"
    rep_count: int  # 累計有效動作次數
    stage: ExerciseStage  # 當前狀態機狀態 ("IDLE", "DOWN", "UP")
    primary_angle: Optional[float]  # 主要關節夾角（深蹲膝角 / 彎舉肘角）
    secondary_angle: Optional[float]  # 輔助關節夾角（軀幹傾角 / 大臂穩定角）
    progress: float  # 動作進度百分比 (0.0 ~ 100.0)
    is_form_valid: bool  # 當幀姿勢是否符合標準規範
    warnings: List[str] = field(default_factory=list)  # 錯誤姿勢提示清單
    active_side: ActiveSide = "left"  # 當前採計之身體側
    core_landmark_ids: Tuple[int, ...] = ()  # 該動作核心關節 ID 清單
    fault_segments: List[Tuple[int, int]] = field(default_factory=list)  # 違規需標紅之肢段連線
    missing_joints: List[Tuple[str, float]] = field(default_factory=list)  # 信心度不足之缺失關節 (部位名稱, 可見度)
    low_vis_frames: int = 0  # 目前連續低可見度掉幀計數（<= MAX_MISSING_FRAMES 時為寬限緩衝期）


@dataclass
class PerformanceMetrics:
    """系統效能與期末報告實驗對比指標。"""

    fps: float = 0.0
    preprocess_ms: float = 0.0
    inference_ms: float = 0.0
    total_ms: float = 0.0
    core_visibility: float = 0.0
    all_visibility: float = 0.0
    jitter_px: float = 0.0
    is_logging: bool = False
