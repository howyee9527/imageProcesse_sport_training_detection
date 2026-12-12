"""全域參數集中設定檔（Configuration）。

集中管理影像來源、MediaPipe 模型、影像前處理（Gaussian Blur + LAB-CLAHE）、
EMA 座標平滑濾波、各健身動作狀態機角度閾值與 OpenCV HUD 視覺樣式參數。
"""

from pathlib import Path
from typing import Dict, Tuple

# =============================================================================
# 專案路徑與輸出目錄設定
# =============================================================================
PROJECT_ROOT: Path = Path(__file__).resolve().parent
ASSETS_DIR: Path = PROJECT_ROOT / "assets"
OUTPUTS_DIR: Path = PROJECT_ROOT / "outputs"
SNAPSHOTS_DIR: Path = OUTPUTS_DIR / "snapshots"
LOGS_DIR: Path = OUTPUTS_DIR / "logs"

# =============================================================================
# 1. 影像來源與視窗設定
# =============================================================================
DEFAULT_SOURCE: int | str = 0  # 預設攝影機裝置索引（可透過 CLI --source 覆寫）
FRAME_TARGET_WIDTH: int = 960  # 標準處理寬度（依原比例自動縮放高度，16:9 約為 960x540）
STREAM_BUFFER_SIZE: int = 1  # IP Webcam 串流緩衝區大小，降低即時延遲
WINDOW_NAME: str = "AI Fitness Coach - Image Processing Final Project"

# =============================================================================
# 2. MediaPipe Pose 姿態估測參數
# =============================================================================
MP_MODEL_COMPLEXITY: int = 1  # 0=極速, 1=均衡（建議筆電 CPU 使用）, 2=高精準
MP_MIN_DETECTION_CONF: float = 0.5  # 初始人體偵測信心閾值
MP_MIN_TRACKING_CONF: float = 0.5  # 連續幀骨架追蹤信心閾值
MP_TOTAL_LANDMARKS: int = 33  # MediaPipe Pose 總關節點數

# =============================================================================
# 3. 影像前處理演算法參數（先 Gaussian Blur 降噪，再 LAB L 通道 CLAHE 增強）
# =============================================================================
ENABLE_GAUSSIAN_DEFAULT: bool = True
ENABLE_CLAHE_DEFAULT: bool = True
GAUSSIAN_KSIZE: Tuple[int, int] = (5, 5)  # 須為正奇數，兼顧高頻雜訊抑制與肢體邊緣保留
GAUSSIAN_SIGMA_X: float = 0.0  # 0.0 代表由 OpenCV 依核心尺寸自動計算標準差
CLAHE_CLIP_LIMIT: float = 2.5  # 局部直方圖對比度放大上限，避免暗部雜訊過度放大
CLAHE_TILE_GRID_SIZE: Tuple[int, int] = (8, 8)  # 自適應直方圖等化網格切分尺寸

# =============================================================================
# 4. 幾何運算與 EMA 座標平滑濾波參數
# =============================================================================
EPSILON: float = 1e-8  # 防止零向量內積除以零之極小值
EMA_ALPHA: float = 0.35  # EMA 平滑係數 alpha (0~1)，兼顧低延遲與抖動抑制
MIN_LANDMARK_VISIBILITY: float = 0.5  # 單側必要關節點視為有效之最低可見度閾值（>= 0.5 即有效）
LOW_CONFIDENCE_THRESHOLD: float = 0.6  # 實驗指標統計「低信心幀比例」之核心可見度門檻
MAX_MISSING_FRAMES: int = 15  # 連續低可見度寬限緩衝幀數：超過此幀數才跳出鏡頭調整警告並重置狀態機

# 身體活動側自動選擇設定 ("auto" | "left" | "right")
ACTIVE_SIDE_DEFAULT: str = "auto"
SIDE_SWITCH_HYSTERESIS: float = 0.05  # 兩側皆達標時，另一側平均可見度高出此幅度才切換（單側遮擋時無遲滯立即切換）

# 必要關節點 ID 對應之英文簡稱（供 OpenCV 畫面 Debug 提示，避免原生 putText 中文亂碼）
LANDMARK_NAMES_EN: Dict[int, str] = {
    11: "Shoulder",
    12: "Shoulder",
    13: "Elbow",
    14: "Elbow",
    15: "Wrist",
    16: "Wrist",
    23: "Hip",
    24: "Hip",
    25: "Knee",
    26: "Knee",
    27: "Ankle",
    28: "Ankle",
}

# =============================================================================
# 5. 深蹲（Squat）幾何與狀態機閾值
# =============================================================================
SQUAT_LEFT_IDS: Tuple[int, int, int, int] = (11, 23, 25, 27)  # 左：肩、髖、膝、踝
SQUAT_RIGHT_IDS: Tuple[int, int, int, int] = (12, 24, 26, 28)  # 右：肩、髖、膝、踝

SQUAT_STAND_ANGLE: float = 160.0  # 完全站立之膝關節下限角（>= 160°）
SQUAT_DOWN_START_ANGLE: float = 145.0  # 離開站姿進入下蹲準備區之遲滯邊界
SQUAT_SHALLOW_MAX_ANGLE: float = 135.0  # 判定曾明顯下蹲但未達標（半程深蹲）之上限角
SQUAT_RETURN_STAND_ANGLE: float = 155.0  # 半程深蹲折返回升觸發警告之角度門檻
SQUAT_BOTTOM_ANGLE: float = 100.0  # 下蹲達標（底部）之膝關節上限角（<= 100°）
SQUAT_TORSO_MAX_ANGLE: float = 45.0  # 軀幹相對垂直軸過度前傾之警告閾值（> 45°）
SQUAT_MIN_HOLD_FRAMES: int = 3  # 狀態轉移與違規確認所需連續達標幀數

# =============================================================================
# 6. 二頭肌彎舉（Bicep Curl）幾何與狀態機閾值
# =============================================================================
CURL_LEFT_IDS: Tuple[int, int, int, int] = (11, 13, 15, 23)  # 左：肩、肘、腕、髖
CURL_RIGHT_IDS: Tuple[int, int, int, int] = (12, 14, 16, 24)  # 右：肩、肘、腕、髖

CURL_EXTEND_ANGLE: float = 155.0  # 手臂完全下放伸直之肘關節下限角（>= 155°）
CURL_FLEX_ANGLE: float = 45.0  # 彎舉至頂點收縮之肘關節上限角（<= 45°）
CURL_HALF_REP_ANGLE: float = 110.0  # 判斷半程彎舉（收縮高度不足）之中間門檻角
CURL_RETURN_EXTEND_ANGLE: float = 150.0  # 半程彎舉未達頂點即折返下放觸發警告之門檻角
CURL_UPPER_ARM_MAX_ANGLE: float = 30.0  # 大臂穩定度（髖-肩-肘夾角）上限（> 30° 視為甩臂借力）
CURL_MIN_HOLD_FRAMES: int = 3  # 狀態轉移與違規確認所需連續達標幀數
CURL_COUNT_ON_PEAK: bool = False  # False=完整控制下放回 DOWN 才計數；True=到達頂點 UP 即計數

# 瞬間折返類警告（如半程深蹲 / 半程彎舉）於畫面維持顯示秒數
TRANSIENT_WARNING_DURATION_SEC: float = 1.5

# =============================================================================
# 7. HUD 視覺化色彩編碼規範（OpenCV BGR 格式）與效能監控設定
# =============================================================================
COLOR_SKELETON_NORMAL: Tuple[int, int, int] = (80, 220, 100)  # 翠綠色：正常骨架與標準姿勢
COLOR_KEYPOINT_ACCENT: Tuple[int, int, int] = (255, 210, 60)  # 亮青色：核心關節點與進度條
COLOR_WARNING_AMBER: Tuple[int, int, int] = (0, 200, 255)  # 琥珀黃：IDLE 預備狀態與次要提示
COLOR_ALERT_RED: Tuple[int, int, int] = (60, 60, 255)  # 警示紅：錯誤姿勢警告與違規肢段
COLOR_HUD_BG: Tuple[int, int, int] = (25, 25, 25)  # 深灰黑：半透明 HUD 面板底色
COLOR_TEXT_WHITE: Tuple[int, int, int] = (245, 245, 245)  # 純淨白：主要文字顏色
COLOR_TEXT_MUTED: Tuple[int, int, int] = (180, 180, 180)  # 淺灰色：底部快捷鍵說明文字

HUD_BG_ALPHA: float = 0.65  # 半透明底框混合權重
FPS_WINDOW_SIZE: int = 30  # 即時 FPS 滑動平均視窗幀數

# Windows 系統預設繁體中文字型候選清單（供選配 Pillow 中文 HUD 模式使用）
CHINESE_FONT_CANDIDATES: Tuple[str, ...] = (
    r"C:\Windows\Fonts\msjhbd.ttc",  # 微軟正黑體粗體
    r"C:\Windows\Fonts\msjh.ttc",  # 微軟正黑體
    r"C:\Windows\Fonts\mingliu.ttc",  # 細明體
)
