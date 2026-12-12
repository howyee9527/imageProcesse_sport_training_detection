/**
 * 共用資料結構與型別合約（Type Contracts）。
 *
 * 1:1 對應原 Python 版本之資料合約，確保影像前處理、EMA 座標平滑濾波、
 * 健身動作狀態機與 RWD 視覺介面之間維持高內聚、低耦合。
 */

export type ExerciseKey = 'squat' | 'curl';
export type ExerciseStage = 'IDLE' | 'DOWN' | 'UP';
export type ActiveSide = 'left' | 'right';
export type SideMode = 'auto' | 'left' | 'right';
export type FacingMode = 'user' | 'environment';

export interface LandmarkPoint {
  /** 像素 X 座標 (0 ~ frameWidth) */
  x: number;
  /** 像素 Y 座標 (0 ~ frameHeight) */
  y: number;
  /** MediaPipe 相對深度（乘以寬度尺度） */
  z: number;
  /** 關節點信心度 / 可見度 (0.0 ~ 1.0) */
  visibility: number;
}

/** 以 MediaPipe Pose Landmark ID (0~32) 為鍵之關節點表 */
export type LandmarksMap = Record<number, LandmarkPoint>;

export interface PreprocessConfig {
  /** 是否啟用 5x5 分離式高斯濾波降噪 */
  enableGaussian: boolean;
  /** 是否啟用 YUV-Y 亮度通道 8x8 CLAHE 對比度增強 */
  enableClahe: boolean;
  /** CLAHE 局部直方圖對比度放大上限 */
  claheClipLimit: number;
  /** CLAHE 網格切分數量（預設 8 代表 8x8） */
  claheGridSize: number;
  /** 是否開啟 Before / After 左右滑動分割對比視圖 */
  splitView: boolean;
  /** Before / After 分割線位置比例 (0.05 ~ 0.95，預設 0.50) */
  splitRatio: number;
}

export interface MissingJointInfo {
  id: number;
  nameZh: string;
  nameEn: string;
  visibility: number;
}

export interface WarningItem {
  code: string;
  messageZh: string;
  speechZh: string;
}

export interface ExerciseFeedback {
  /** 動作識別鍵 */
  exerciseKey: ExerciseKey;
  /** 動作繁體中文名稱 */
  exerciseNameZh: string;
  /** 累計有效動作次數 */
  repCount: number;
  /** 當前狀態機階段 ('IDLE' | 'DOWN' | 'UP') */
  stage: ExerciseStage;
  /** 主要關節夾角（深蹲膝角 / 彎舉肘角），低可見度超時為 null */
  primaryAngle: number | null;
  /** 輔助關節夾角（深蹲軀幹傾角 / 彎舉大臂穩定角），低可見度超時為 null */
  secondaryAngle: number | null;
  /** 動作完成進度百分比 (0 ~ 100) */
  progress: number;
  /** 當幀姿勢是否符合標準規範 */
  isFormValid: boolean;
  /** 當前觸發之繁體中文警告清單 */
  warnings: WarningItem[];
  /** 當前採計之身體側 ('left' | 'right') */
  activeSide: ActiveSide;
  /** 該動作當前側之核心必要關節 ID 清單 */
  coreLandmarkIds: readonly number[];
  /** 違規需標紅之肢段連線對 */
  faultSegments: Array<[number, number]>;
  /** 目前低於可見度門檻之具體缺失關節清單 */
  missingJoints: MissingJointInfo[];
  /** 連續低可見度掉幀計數（1 ~ 15 為防抖寬限緩衝期） */
  lowVisFrames: number;
}

export interface FrameMetrics {
  fps: number;
  preprocessMs: number;
  inferenceMs: number;
  /** 前處理後畫面之核心關節平均可見度 */
  preprocCoreVis: number;
  /** 原始未處理畫面之核心關節平均可見度（同幀/定期雙推論對照） */
  rawCoreVis: number;
  /** 全身 33 關節點平均可見度 */
  allVis: number;
  /** EMA 平滑後之平均像素位移抖動量 */
  jitterPx: number;
}

export interface CsvLogRecord {
  frameIdx: number;
  timestamp: string;
  exercise: string;
  activeSide: ActiveSide;
  stage: ExerciseStage;
  repCount: number;
  preprocessMode: string;
  fps: number;
  preprocessMs: number;
  inferenceMs: number;
  rawCoreVisibility: number;
  preprocCoreVisibility: number;
  allVisibility: number;
  jitterPx: number;
  primaryAngle: number | null;
  secondaryAngle: number | null;
  isFormValid: boolean;
  warnings: string;
}

export interface AnglePoint {
  timeLabel: string;
  primary: number | null;
  secondary: number | null;
}
