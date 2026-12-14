/**
 * 共用資料結構與型別合約（Type Contracts）。
 *
 * 對應 SDD.md 系統規格書之資料合約，確保影像前處理、EMA 座標平滑濾波、
 * 健身動作狀態機、每一下動作紀錄與改善建議、以及 RWD 視覺介面之間維持高內聚、低耦合。
 */

export type ExerciseKey = 'squat' | 'curl' | 'press';
export type ExerciseStage = 'IDLE' | 'DOWN' | 'UP';
export type ActiveSide = 'left' | 'right';
export type SideMode = 'auto' | 'left' | 'right';
export type FacingMode = 'user' | 'environment';
export type RepQuality = 'excellent' | 'warning' | 'incomplete';

export interface LandmarkPoint {
  /** 像素 X 座標 (0 ~ frameWidth) */
  x: number;
  /** 像素 Y 座標 (0 ~ frameHeight) */
  y: number;
  /** MediaPipe 相對深度（乘以寬度尺度） */
  z: number;
  /** 關節點信心度 / 可見度 (0.0 ~ 1.0) */
  visibility: number;
  /** MediaPipe 3D 世界座標 X（公尺，以臀部中心為原點，消除 2D 透視失真） */
  wx?: number;
  /** MediaPipe 3D 世界座標 Y（公尺，向下為正） */
  wy?: number;
  /** MediaPipe 3D 世界座標 Z（公尺，朝向鏡頭為負） */
  wz?: number;
}

/** 3 秒自然站立動態基準線校準結果（個人化體型比例與角度偏移補償） */
export interface CalibrationProfile {
  /** 校準時間標籤 */
  calibratedAt: string;
  /** 股骨 / 脛骨長度比（thighLen / shinLen），用於動態調整深蹲軀幹前傾安全上限 */
  femurTibiaRatio: number;
  /** 自然站立時之靜態膝關節基準角（度） */
  baselineKneeAngle: number;
  /** 自然垂放時之靜態肘關節基準角（度） */
  baselineElbowAngle: number;
  /** 自然站立時之軀幹基準傾角（補償鏡頭微幅俯仰角） */
  baselineTorsoAngle: number;
  /** 動態調整後之深蹲軀幹前傾安全上限（度） */
  adjustedSquatTorsoMax: number;
  /** 動態調整後之深蹲站立判定角（度） */
  adjustedSquatStandAngle: number;
  /** 動態調整後之彎舉伸直判定角（度） */
  adjustedCurlExtendAngle: number;
  /** 是否以 3D worldLandmarks 完成校準 */
  used3D: boolean;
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
  /** 針對此錯誤之具體姿勢改善建議 */
  adviceZh: string;
}

/** 單次動作（含完整計數或半程未達標嘗試）之紀錄與改善建議 */
export interface RepRecord {
  id: string;
  /** 第幾次有效動作（若為半程未達標嘗試則為 null） */
  repNumber: number | null;
  /** true=完成有效計數；false=半程未達標折返 */
  isCompleted: boolean;
  exerciseKey: ExerciseKey;
  exerciseNameZh: string;
  activeSide: ActiveSide;
  /** 系統時間標籤（HH:MM:SS） */
  timestamp: string;
  /** 本地影片模式下對應之影片秒數（即時鏡頭為 null） */
  videoTimeSec: number | null;
  /** 單次動作耗時（秒） */
  durationSec: number;
  /** 該次動作達到之極值主角度（深蹲最低膝角 / 彎舉最緊肘角） */
  peakPrimaryAngle: number;
  /** 該次動作期間之最大輔助偏離角（深蹲最大軀幹前傾 / 彎舉最大大臂擺角） */
  maxSecondaryAngle: number;
  /** 品質分級 */
  quality: RepQuality;
  /** 該次動作觸發之所有錯誤代碼清單 */
  issueCodes: string[];
  /** 針對本次動作生成之即時改善建議 */
  adviceZh: string;
}

/** 動作開始偵測前呈現之標準動作規格書 */
export interface ExerciseSpec {
  exerciseKey: ExerciseKey;
  nameZh: string;
  nameEn: string;
  summaryZh: string;
  cameraSetupZh: string;
  coreJointsZh: string[];
  angleSpecs: Array<{
    label: string;
    target: string;
    detail: string;
  }>;
  tempoSpecZh: string;
  commonFaults: Array<{
    title: string;
    trigger: string;
    fix: string;
  }>;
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
  /** 額外輔助角度（如彎舉大臂相對垂直軸夾角或軀幹傾角） */
  extraAngle?: number | null;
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
  /** 當幀若剛完成一次動作或半程折返，回傳對應動作紀錄與即時改善建議 */
  completedRep?: RepRecord | null;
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
  /** EMA 平滑前之原始關節平均像素位移抖動量（供驗證 EMA 抑抖效果） */
  rawJitterPx: number;
  /** EMA 平滑後之平均像素位移抖動量 */
  jitterPx: number;
  /** 累積低信心幀比例（coreVis < 0.6 之百分比 0~100） */
  lowConfRatioPct: number;
  /** 當前是否啟用 3D worldLandmarks 空間角度計算 */
  using3DWorld: boolean;
  /** 是否因低 FPS (< 18) 啟動自適應降頻保護 */
  adaptiveThrottleActive: boolean;
}

export interface VideoPlaybackState {
  currentTime: number;
  duration: number;
  playbackRate: number;
  fileName: string | null;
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
  rawJitterPx: number;
  jitterPx: number;
  lowConfRatioPct: number;
  primaryAngle: number | null;
  secondaryAngle: number | null;
  isFormValid: boolean;
  warnings: string;
  latestAdvice: string;
}

export interface AnglePoint {
  timeLabel: string;
  primary: number | null;
  secondary: number | null;
}

/** 原始畫面 vs 前處理後之亮度直方圖資料（64 bins，正規化 0~1） */
export interface LuminanceHistogramData {
  rawBins: number[];
  procBins: number[];
}
