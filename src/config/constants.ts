/**
 * 全域參數集中管理設定檔（Configuration Constants）。
 *
 * 1:1 保留原 Python 版本之所有關鍵演算法閾值：
 * - 影像前處理（5x5 高斯濾波 + 8x8 YUV-Y 通道 CLAHE, ClipLimit = 2.5）
 * - EMA 指數移動平均平滑係數（alpha = 0.35）
 * - 單側必要關節最低可見度門檻（0.5）與防抖寬限緩衝幀數（15 幀）
 * - 深蹲與二頭肌彎舉之狀態機與姿勢糾正角度閾值
 */

import type { WarningItem } from '../types/fitness';

// =============================================================================
// 1. 影像處理緩衝解析度與前處理預設參數
// =============================================================================
/** 標準前處理與推論寬度（640x360 兼顧瀏覽器 CPU 即時 CLAHE 高幀率與骨架精準度） */
export const PROCESS_TARGET_WIDTH = 640;

export const DEFAULT_ENABLE_GAUSSIAN = true;
export const DEFAULT_ENABLE_CLAHE = true;
export const CLAHE_CLIP_LIMIT_DEFAULT = 2.5;
export const CLAHE_TILE_GRID_SIZE = 8; // 8x8 局部自適應網格

// =============================================================================
// 2. 幾何運算、EMA 座標平滑濾波與可見度防呆參數
// =============================================================================
export const EPSILON = 1e-8;
/** EMA 平滑係數 alpha (0~1)，兼顧低延遲與高頻抖動抑制 */
export const EMA_ALPHA = 0.35;
/** 單側必要關節點視為有效之最低可見度門檻（>= 0.5 即視為有效） */
export const MIN_LANDMARK_VISIBILITY = 0.5;
/** 實驗指標統計「低信心」之參考門檻 */
export const LOW_CONFIDENCE_THRESHOLD = 0.6;
/** 連續掉幀寬限緩衝幀數：連續超過 15 幀低於門檻才跳出鏡頭調整警告並重置半程狀態 */
export const MAX_MISSING_FRAMES = 15;
/** 兩側皆達標時，另一側平均可見度高出此幅度才切換（單側遮擋時零遲滯立即切換） */
export const SIDE_SWITCH_HYSTERESIS = 0.05;
/** 瞬間折返類警告（如半程深蹲 / 半程彎舉）維持顯示毫秒數 */
export const TRANSIENT_WARNING_DURATION_MS = 1600;

// =============================================================================
// 3. 深蹲（Squat）必要關節與狀態機角度閾值（不檢查手腕或臉部）
// =============================================================================
export const SQUAT_LEFT_IDS = [11, 23, 25, 27] as const; // 左：肩、髖、膝、踝
export const SQUAT_RIGHT_IDS = [12, 24, 26, 28] as const; // 右：肩、髖、膝、踝

export const SQUAT_STAND_ANGLE = 160.0; // 完全站立之膝關節下限角（>= 160°）
export const SQUAT_SQUATTING_ANGLE = 145.0; // 進入下蹲階段之膝關節門檻角（< 145° 啟用生物力學姿勢檢測）
export const SQUAT_SHALLOW_MAX_ANGLE = 135.0; // 曾明顯下蹲但未達標之半程深蹲上限角
export const SQUAT_RETURN_STAND_ANGLE = 155.0; // 半程深蹲折返回升觸發警告門檻
export const SQUAT_BOTTOM_ANGLE = 100.0; // 下蹲達標（底部）之膝關節上限角（<= 100°）
export const SQUAT_TORSO_MAX_ANGLE = 45.0; // 軀幹相對垂直軸過度前傾警告閾值（> 45°）
export const SQUAT_VALGUS_RATIO = 0.85; // 膝蓋內扣判定：雙膝水平寬度 < 雙踝水平寬度 * 0.85
export const SQUAT_VALGUS_MIN_ANKLE_WIDTH_PX = 16.0; // 雙踝最小水平距離（像素），避免正側面雙腳重疊誤判內扣
export const SQUAT_KNEE_FORWARD_RATIO = 0.4; // 重心前移判定：膝蓋相對腳踝水平前推 > 0.4 * 小腿長度
export const SQUAT_HIP_INSUFFICIENT_DROP_RATIO = 0.25; // 髖部下沉不足門檻：髖部高於膝蓋超過 0.25 * 小腿長度
export const SQUAT_MIN_HOLD_FRAMES = 3; // 狀態轉移與違規確認所需連續達標幀數

/** 深蹲姿勢錯誤優先級（數值越小優先順序越高）：膝蓋內扣 > 背部前傾 > 重心前移 > 蹲得不夠深 */
export const SQUAT_WARNING_PRIORITY: Record<string, number> = {
  KNEE_VALGUS: 1,
  TORSO_LEAN: 2,
  WEIGHT_FORWARD: 3,
  SHALLOW_SQUAT: 4,
};

// =============================================================================
// 4. 二頭肌彎舉（Bicep Curl）必要關節與狀態機角度閾值（僅上半身，絕不檢查膝蓋與腳踝）
// =============================================================================
export const CURL_LEFT_IDS = [11, 13, 15, 23] as const; // 左：肩、肘、腕、髖
export const CURL_RIGHT_IDS = [12, 14, 16, 24] as const; // 右：肩、肘、腕、髖

export const CURL_EXTEND_ANGLE = 155.0; // 手臂完全下放伸直之肘關節下限角（>= 155°）
export const CURL_FLEX_ANGLE = 45.0; // 彎舉至頂點收縮之肘關節上限角（<= 45°）
export const CURL_HALF_REP_ANGLE = 110.0; // 半程彎舉（收縮高度不足）中間門檻角
export const CURL_RETURN_EXTEND_ANGLE = 150.0; // 半程彎舉未達頂點即折返下放觸發警告門檻
export const CURL_UPPER_ARM_MAX_ANGLE = 30.0; // 大臂穩定度（髖-肩-肘夾角）上限（> 30° 視為甩臂借力）
export const CURL_MIN_HOLD_FRAMES = 3; // 狀態轉移與違規確認所需連續達標幀數

// =============================================================================
// 5. 關節點中英文對照與繁體中文警告字典
// =============================================================================
export const LANDMARK_NAMES: Record<number, { zh: string; en: string }> = {
  11: { zh: '左肩', en: 'Shoulder' },
  12: { zh: '右肩', en: 'Shoulder' },
  13: { zh: '左肘', en: 'Elbow' },
  14: { zh: '右肘', en: 'Elbow' },
  15: { zh: '左腕', en: 'Wrist' },
  16: { zh: '右腕', en: 'Wrist' },
  23: { zh: '左髖', en: 'Hip' },
  24: { zh: '右髖', en: 'Hip' },
  25: { zh: '左膝', en: 'Knee' },
  26: { zh: '右膝', en: 'Knee' },
  27: { zh: '左踝', en: 'Ankle' },
  28: { zh: '右踝', en: 'Ankle' },
};

export const WARNINGS: Record<string, WarningItem> = {
  KNEE_VALGUS: {
    code: 'KNEE_VALGUS',
    messageZh: '膝蓋請向外推，避免內扣',
    speechZh: '膝蓋不要內扣',
  },
  TORSO_LEAN: {
    code: 'TORSO_LEAN',
    messageZh: '挺胸打直，背部過度前傾',
    speechZh: '背部過度前傾',
  },
  WEIGHT_FORWARD: {
    code: 'WEIGHT_FORWARD',
    messageZh: '屁股往後坐，重心放腳跟',
    speechZh: '屁股往後坐，重心放腳跟',
  },
  SHALLOW_SQUAT: {
    code: 'SHALLOW_SQUAT',
    messageZh: '下蹲深度不足，請再蹲低一點！',
    speechZh: '請再蹲低一點',
  },
  LOW_VIS_SQUAT: {
    code: 'LOW_VIS_SQUAT',
    messageZh: '請調整鏡頭距離（需拍到單側肩至腳踝）',
    speechZh: '請調整鏡頭距離',
  },
  ELBOW_SWING: {
    code: 'ELBOW_SWING',
    messageZh: '大臂過度晃動，請夾緊上臂勿借力！',
    speechZh: '請夾緊上臂',
  },
  INCOMPLETE_CURL: {
    code: 'INCOMPLETE_CURL',
    messageZh: '彎舉高度不足，請完整收縮至頂點！',
    speechZh: '請彎舉到頂點',
  },
  LOW_VIS_CURL: {
    code: 'LOW_VIS_CURL',
    messageZh: '請調整鏡頭距離（需拍到單側上半身與手臂）',
    speechZh: '請讓上半身與手臂入鏡',
  },
};

/** 骨架主要軀幹與四肢連線定義 */
export const POSE_SKELETON_CONNECTIONS: ReadonlyArray<[number, number]> = [
  [11, 12],
  [11, 23],
  [12, 24],
  [23, 24],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [23, 25],
  [25, 27],
  [27, 29],
  [27, 31],
  [24, 26],
  [26, 28],
  [28, 30],
  [28, 32],
];
