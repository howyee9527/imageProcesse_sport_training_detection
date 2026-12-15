/**
 * 全域參數集中管理設定檔（Configuration Constants）。
 *
 * 依據 SDD.md 系統規格書集中管理所有演算法與動作檢測閾值：
 * - 影像前處理（5x5 高斯濾波 + 8x8 YUV-Y 通道 CLAHE, ClipLimit = 2.5）
 * - EMA 指數移動平均平滑係數（alpha = 0.35）
 * - 單側必要關節最低可見度門檻（0.5）與防抖寬限緩衝幀數（15 幀）
 * - 深蹲與二頭肌彎舉之狀態機、生物力學姿勢糾正、節奏控制閾值與標準動作規格書
 */

import type { ExerciseKey, ExerciseSpec, WarningItem } from '../types/fitness';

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
/** 實驗指標統計「低信心幀比例」之核心可見度門檻（SDD 4.4 定義 < 0.6） */
export const LOW_CONFIDENCE_THRESHOLD = 0.6;
/** 連續掉幀寬限緩衝幀數：連續超過 15 幀低於門檻才跳出鏡頭調整警告並重置半程狀態 */
export const MAX_MISSING_FRAMES = 15;
/** 兩側皆達標時，另一側平均可見度高出此幅度才切換（單側遮擋時零遲滯立即切換） */
export const SIDE_SWITCH_HYSTERESIS = 0.05;
/** 瞬間折返類警告（如半程深蹲 / 半程彎舉）維持顯示毫秒數 */
export const TRANSIENT_WARNING_DURATION_MS = 1800;

// =============================================================================
// 3. 深蹲（Squat）必要關節與狀態機角度閾值（不檢查手腕或臉部）
// =============================================================================
export const SQUAT_LEFT_IDS = [11, 23, 25, 27] as const; // 左：肩、髖、膝、踝
export const SQUAT_RIGHT_IDS = [12, 24, 26, 28] as const; // 右：肩、髖、膝、踝

export const SQUAT_STAND_ANGLE = 160.0; // 完全站立之膝關節下限角（>= 160°）
export const SQUAT_STAND_HYSTERESIS = 4.0; // 起身回正緩衝容差（156° 即視為完成回正，補償影片壓縮誤差）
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
export const SQUAT_MIN_REP_DURATION_SEC = 1.2; // 單次深蹲建議最短耗時（低於此值視為節奏過快）

/** 深蹲姿勢錯誤優先級（數值越小優先順序越高）：膝蓋內扣 > 背部前傾 > 重心前移 > 蹲得不夠深 > 節奏過快 */
export const SQUAT_WARNING_PRIORITY: Record<string, number> = {
  KNEE_VALGUS: 1,
  TORSO_LEAN: 2,
  WEIGHT_FORWARD: 3,
  SHALLOW_SQUAT: 4,
  FAST_TEMPO_SQUAT: 5,
};

// =============================================================================
// 4. 二頭肌彎舉（Bicep Curl）必要關節與狀態機角度閾值（僅需肩、肘、腕，髖部為可選計算）
// =============================================================================
export const CURL_LEFT_IDS = [11, 13, 15] as const; // 左：肩、肘、腕（髖 23 為可選）
export const CURL_RIGHT_IDS = [12, 14, 16] as const; // 右：肩、肘、腕（髖 24 為可選）

export const CURL_EXTEND_ANGLE = 150.0; // 手臂下放伸直之肘關節下限角（>= 150°，避免負重時鎖死關節）
export const CURL_FLEX_ANGLE = 65.0; // 負重彎舉至頂點收縮之肘關節上限角（<= 65°，貼合實際啞鈴/槓鈴夾角）
export const CURL_HALF_REP_ANGLE = 115.0; // 半程彎舉（收縮高度不足）中間門檻角
export const CURL_RETURN_EXTEND_ANGLE = 145.0; // 半程彎舉未達頂點即折返下放觸發警告門檻
export const CURL_UPPER_ARM_MAX_ANGLE = 42.0; // 3D 大臂穩定度（髖-肩-肘夾角）上限（考量自然外展與負重頂點微前移）
export const CURL_ARM_VERTICAL_MAX_ANGLE = 45.0; // 髖部未入鏡時：大臂相對垂直向下軸 3D 夾角上限
export const CURL_TORSO_SWING_MAX_ANGLE = 28.0; // 彎舉時軀幹後仰/側傾借力上限（容許單手負重自然平衡微傾）
export const CURL_MIN_HOLD_FRAMES = 3; // 動作狀態轉移確認所需連續達標幀數
export const CURL_FAULT_HOLD_FRAMES = 8; // 姿勢違規（大臂晃動 / 軀幹借力）連續確認幀數，防止瞬間微動誤報
export const CURL_MIN_REP_DURATION_SEC = 1.1; // 單次彎舉建議最短耗時（確保離心控制而非甩臂）
export const CURL_COUNT_ON_PEAK_DEFAULT = false; // SDD 5.5：預設完整控制下放回伸直才計數

/** 二頭肌彎舉姿勢錯誤優先級（數值越小優先順序越高）：大臂晃動 > 軀幹借力 > 彎舉高度不足 > 節奏過快 */
export const CURL_WARNING_PRIORITY: Record<string, number> = {
  ELBOW_SWING: 1,
  CURL_TORSO_SWING: 2,
  INCOMPLETE_CURL: 3,
  FAST_TEMPO_CURL: 4,
};

// =============================================================================
// 4-2. 過頭肩推（Overhead Press）必要關節與狀態機閾值（僅需肩、肘、腕，髖部為可選計算）
// =============================================================================
export const PRESS_LEFT_IDS = [11, 13, 15] as const; // 左：肩、肘、腕（髖 23 為可選）
export const PRESS_RIGHT_IDS = [12, 14, 16] as const; // 右：肩、肘、腕（髖 24 為可選）

export const PRESS_READY_ELBOW_ANGLE = 95.0; // 起始/下放重置：肩—肘—腕夾角 < 95°
export const PRESS_READY_UPPER_ARM_MAX_ANGLE = 60.0; // 起始/下放重置：大臂抬舉角（相對垂直向下）< 60°
export const PRESS_RETURN_HYSTERESIS = 4.0; // 下放回正緩衝容差（補償影片壓縮角度誤差）
export const PRESS_READY_WRIST_Y_RATIO = 0.75; // 預備姿態手腕與肩膀垂直距離上限（<= 0.75 * 上臂長）
export const PRESS_TOP_ELBOW_ANGLE = 160.0; // 推舉達標：肩—肘—腕夾角 > 160°
export const PRESS_TOP_UPPER_ARM_MIN_ANGLE = 150.0; // 推舉達標：大臂抬舉角（相對垂直向下）> 150°
export const PRESS_TOP_WRIST_HEIGHT_RATIO = 0.8; // 推舉達標：手腕高於肩膀之垂直距離 > 0.8 * 上臂長
export const PRESS_VERTICAL_SLOPE_MAX_RATIO = 0.45; // 防斜舉垂直度：|wrist.x - shoulder.x| < 0.45 * (shoulder.y - wrist.y)
export const PRESS_HALF_REP_ELBOW_ANGLE = 125.0; // 判斷曾向上推舉但未達 160° 即下放之半程門檻角
export const PRESS_TORSO_MAX_ANGLE = 20.0; // 軀幹過度後仰代償上限（肩—髖與垂直線夾角 > 20°）
export const PRESS_MIN_HOLD_FRAMES = 3; // 狀態轉移與違規確認所需連續達標幀數
export const PRESS_MIN_REP_DURATION_SEC = 1.1; // 單次肩推建議最短耗時

/** 過頭肩推姿勢錯誤優先級：軀幹後仰代償 > 軌跡偏離 > 頂點未推直 > 節奏過快 */
export const PRESS_WARNING_PRIORITY: Record<string, number> = {
  PRESS_TORSO_LEAN: 1,
  PRESS_ALIGNMENT: 2,
  PRESS_INCOMPLETE: 3,
  FAST_TEMPO_PRESS: 4,
};

// =============================================================================
// 5. 關節點中英文對照與繁體中文警告／改善建議字典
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
    adviceZh: '下蹲與起身時請主動將膝蓋朝腳尖方向外推，並啟動臀中肌穩定骨盆。',
  },
  TORSO_LEAN: {
    code: 'TORSO_LEAN',
    messageZh: '挺胸打直，背部過度前傾',
    speechZh: '注意！胸口挺起來，背打直！',
    adviceZh: '請收緊核心、視線微向前上方，保持胸口抬高（軀幹前傾控制在 45° 以內）。',
  },
  WEIGHT_FORWARD: {
    code: 'WEIGHT_FORWARD',
    messageZh: '屁股往後坐，重心放腳跟',
    speechZh: '屁股往後坐，重心放腳跟',
    adviceZh: '下蹲時先啟動髖關節向後坐，避免膝蓋過度前推導致重心壓在腳尖。',
  },
  SHALLOW_SQUAT: {
    code: 'SHALLOW_SQUAT',
    messageZh: '下蹲深度不足，請再蹲低一點！',
    speechZh: '再蹲低一點！屁股往後坐！',
    adviceZh: '下蹲需使膝關節彎曲至 100° 以內（大腿接近平行地面），再發力站起。',
  },
  FAST_TEMPO_SQUAT: {
    code: 'FAST_TEMPO_SQUAT',
    messageZh: '動作節奏偏快，請放慢下蹲控制',
    speechZh: '動作太快，請放慢節奏',
    adviceZh: '建議每次深蹲維持 1.5～3.5 秒，放慢離心下蹲能減少關節衝擊並提升訓練效果。',
  },
  LOW_VIS_SQUAT: {
    code: 'LOW_VIS_SQUAT',
    messageZh: '請調整鏡頭距離（需拍到單側肩至腳踝）',
    speechZh: '往後退一步，讓我看到你的全身！',
    adviceZh: '請退後至單側肩、髖、膝、踝皆完整入鏡，並保持環境光線充足。',
  },
  ELBOW_SWING: {
    code: 'ELBOW_SWING',
    messageZh: '大臂過度晃動，請夾緊上臂勿借力！',
    speechZh: '手肘夾緊！不要甩動借力！',
    adviceZh: '請將手肘固定貼近身體兩側（大臂擺角 ≤ 42°），僅由前臂帶動啞鈴向上彎舉。',
  },
  CURL_TORSO_SWING: {
    code: 'CURL_TORSO_SWING',
    messageZh: '上半身晃動借力，請收緊核心保持直立',
    speechZh: '身體不要後仰借力',
    adviceZh: '彎舉過程請避免身體明顯後仰甩動（軀幹傾角 ≤ 28°），若過重建議調降重量。',
  },
  INCOMPLETE_CURL: {
    code: 'INCOMPLETE_CURL',
    messageZh: '彎舉高度不足，請完整收縮至頂點！',
    speechZh: '再舉高一點，二頭肌收緊！',
    adviceZh: '向上彎舉需使肘關節收縮至 65° 以內，在頂點短暫停頓後再慢速控制下放。',
  },
  FAST_TEMPO_CURL: {
    code: 'FAST_TEMPO_CURL',
    messageZh: '下放控制過快，請放慢離心節奏',
    speechZh: '請放慢下放速度',
    adviceZh: '請避免慣性甩臂或自由落體下放，單次彎舉建議維持 1.5～3.5 秒完整張力。',
  },
  LOW_VIS_CURL: {
    code: 'LOW_VIS_CURL',
    messageZh: '請調整鏡頭距離（需拍到單側肩、肘、腕）',
    speechZh: '往後退一步，讓我看到你的手臂！',
    adviceZh: '請確保單側肩、肘、腕三個關節完整出現在畫面內（近距離坐姿即可）。',
  },
  PRESS_TORSO_LEAN: {
    code: 'PRESS_TORSO_LEAN',
    messageZh: '收緊核心，避免腰部後仰代償',
    speechZh: '避免腰部後仰',
    adviceZh: '推舉時請夾緊臀部與核心，保持肋骨下壓、軀幹垂直（傾角 ≤ 20°），勿挺腰代償。',
  },
  PRESS_ALIGNMENT: {
    code: 'PRESS_ALIGNMENT',
    messageZh: '手臂請垂直向上推舉，勿往前斜舉',
    speechZh: '請垂直上推，勿往前斜舉',
    adviceZh: '推至頂點時請將手臂垂直向上推過頭頂（|水平偏移| < 0.45 倍垂直高度差），勿往前斜舉或外飄。',
  },
  PRESS_INCOMPLETE: {
    code: 'PRESS_INCOMPLETE',
    messageZh: '手臂請完全推直過頭',
    speechZh: '手臂請推直過頭',
    adviceZh: '向上推舉需使肘關節伸展超過 160° 且手腕明顯高於肩膀，再控制下放回肩部高度。',
  },
  FAST_TEMPO_PRESS: {
    code: 'FAST_TEMPO_PRESS',
    messageZh: '下放控制過快，請放慢離心節奏',
    speechZh: '請放慢下放速度',
    adviceZh: '請穩定控制重量下放回肩膀高度，單次肩推建議維持 1.5～3.5 秒完整張力。',
  },
  LOW_VIS_PRESS: {
    code: 'LOW_VIS_PRESS',
    messageZh: '請調整鏡頭距離（需拍到單側肩、肘、腕舉手高度）',
    speechZh: '往後退一步，讓我看到你的手臂！',
    adviceZh: '請確保單側肩、肘、腕在舉手過頭時仍完整位於畫面內（近距離坐姿即可）。',
  },
};

// =============================================================================
// 6. 動作開始偵測前之標準動作規格書（對應 SDD.md 第 5 節）
// =============================================================================
export const EXERCISE_SPECS: Record<ExerciseKey, ExerciseSpec> = {
  squat: {
    exerciseKey: 'squat',
    nameZh: '深蹲（Squat）',
    nameEn: 'Standard Bodyweight Squat',
    summaryZh: '訓練下肢股四頭肌、臀大肌與核心穩定度；完整經歷「站立就位 → 下蹲達標 → 起身站直」即計為 1 次有效動作。',
    cameraSetupZh: '建議將鏡頭架設於側面或斜側面 45°～90°，確保單側「肩、髖、膝、踝」完整入鏡（系統會自動選取較清晰的一側）。',
    coreJointsZh: ['肩關節 (11/12)', '髖關節 (23/24)', '膝關節 (25/26)', '踝關節 (27/28)'],
    angleSpecs: [
      { label: '起始 / 結束站立角', target: '膝角 ≥ 160°', detail: '連續維持 3 幀確認進入 UP 預備或完成計數' },
      { label: '有效下蹲底部角', target: '膝角 ≤ 100°', detail: '大腿接近平行地面，連續 3 幀確認進入 DOWN' },
      { label: '軀幹前傾安全上限', target: '軀幹角 ≤ 45°', detail: '肩—髖連線相對垂直向上軸之夾角' },
      { label: '膝蓋軌跡與重心', target: '無內扣 / 重心落腳跟', detail: '雙膝寬 ≥ 雙踝寬 85%，下蹲臀部主動後坐' },
    ],
    tempoSpecZh: '建議節奏 1.5～3.5 秒 / 次（下蹲 2 秒、起身 1 秒；低於 1.2 秒將提示放慢控制）',
    commonFaults: [
      { title: '膝蓋內扣', trigger: '雙膝水平寬度小於雙踝寬 85%', fix: '膝蓋主動朝腳尖方向外推' },
      { title: '軀幹過度前傾', trigger: '下蹲時軀幹前傾角 > 45°', fix: '抬頭挺胸、核心收緊' },
      { title: '重心過度前移', trigger: '膝蓋前推 > 0.4 倍小腿長且髖未下沉', fix: '臀部先向後坐、重心放腳跟' },
      { title: '半程深蹲', trigger: '僅蹲至 100°～135° 即折返站起', fix: '再蹲低至大腿平行地面（不予計數）' },
    ],
  },
  curl: {
    exerciseKey: 'curl',
    nameZh: '二頭肌彎舉（Bicep Curl）',
    nameEn: 'Standing / Seated Bicep Curl',
    summaryZh: '孤立訓練肱二頭肌；完整經歷「手臂伸直預備 → 彎舉至頂點收縮 → 控制下放回伸直」即計為 1 次有效動作（可選頂點即計數）。',
    cameraSetupZh: '建議側面或斜側面 45°～90° 拍攝，僅需單側「肩、肘、腕」入鏡即可運作（近距離坐姿亦可；若髖部入鏡將同步計算軀幹傾角）。',
    coreJointsZh: ['肩關節 (11/12)', '肘關節 (13/14)', '腕關節 (15/16)', '髖關節 (23/24 可選)'],
    angleSpecs: [
      { label: '起始 / 下放伸直角', target: '肘角 ≥ 150°', detail: '手臂自然垂放保留微張力，連續 3 幀確認進入 DOWN' },
      { label: '頂點完整收縮角', target: '肘角 ≤ 65°', detail: '符合實際啞鈴負重之二頭肌頂峰收縮角度，連續 3 幀確認 UP' },
      { label: '大臂穩定安全上限', target: '大臂角 ≤ 42°', detail: '考量 3D 自然外展與頂點微前移，持續過度晃動才警示' },
      { label: '軀幹直立安全上限', target: '軀幹角 ≤ 28°', detail: '自動扣除起始微傾基準，防止明顯後仰借力甩動' },
    ],
    tempoSpecZh: '建議節奏 1.5～3.5 秒 / 次（向心 1 秒、離心慢放 2 秒；低於 1.1 秒將提示放慢控制）',
    commonFaults: [
      { title: '大臂前後晃動', trigger: '大臂擺動持續超過 42°', fix: '手肘固定夾緊身體兩側' },
      { title: '軀幹後仰借力', trigger: '彎舉過程中軀幹傾角持續 > 28°', fix: '收緊核心保持身體直立，必要時降重' },
      { title: '彎舉高度不足', trigger: '僅彎至 65°～115° 即提前下放', fix: '完整收縮至 65° 以內（不予計數）' },
      { title: '離心失控過快', trigger: '單次動作耗時低於 1.1 秒', fix: '放慢下放速度以維持肌肉張力' },
    ],
  },
  press: {
    exerciseKey: 'press',
    nameZh: '過頭肩推（Overhead Press）',
    nameEn: 'Seated / Standing Overhead Press',
    summaryZh: '訓練三角肌前中束、肱三頭肌與核心抗伸展穩定度；完整經歷「肩部預備 → 垂直推舉過頭 → 控制下放回肩」即計為 1 次有效動作。',
    cameraSetupZh: '建議正面或微斜 45° 拍攝，僅需單側「肩、肘、腕」入鏡即可運作（近距離坐姿亦可，上方需預留舉高空間；若髖部入鏡將同步檢測後仰）。',
    coreJointsZh: ['肩關節 (11/12)', '肘關節 (13/14)', '腕關節 (15/16)', '髖關節 (23/24 可選)'],
    angleSpecs: [
      { label: '起始／下放重置門檻', target: '肘角 < 95° 且大臂 < 60°', detail: '手肘確實降回肩膀以下且手腕接近肩高，連續 3 幀重置' },
      { label: '頂點推舉雙重達標', target: '肘角 > 160° 且大臂 > 150°', detail: '手臂完全推直過頭，且手腕高於肩膀 > 0.8 倍上臂長' },
      { label: '防斜舉垂直度規範', target: '|ΔX| < 0.45 × ΔY', detail: '手腕相對肩膀水平偏移須小於垂直高度差 45%，嚴防斜舉卡視角' },
      { label: '核心抗後仰上限', target: '軀幹角 ≤ 20°', detail: '肩—髖連線相對垂直軸夾角（髖部入鏡時自動啟用）' },
    ],
    tempoSpecZh: '建議節奏 1.5～3.5 秒 / 次（垂直上推 1 秒、控制下放 2 秒；低於 1.1 秒將提示放慢控制）',
    commonFaults: [
      { title: '往前斜舉代償', trigger: '手肘伸直但 |ΔX| ≥ 0.45 × (肩Y - 腕Y)', fix: '手臂垂直向上推過頭頂，勿往前斜舉（不予計數）' },
      { title: '腰部後仰代償', trigger: '軀幹相對垂直軸傾角 > 20°', fix: '收緊腹肌與臀部，保持軀幹直立' },
      { title: '頂點未推直', trigger: '肘角未達 160° 或大臂未達 150° 即下放', fix: '手臂完全推直過頭後再下放（不予計數）' },
      { title: '下放控制過快', trigger: '單次動作耗時低於 1.1 秒', fix: '慢速控制下放回肩膀高度' },
    ],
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

// =============================================================================
// 7. 互動式 AI 語音教練參數與台詞設定
// =============================================================================

export const VOICE_COACH_CONFIG = {
  /** 預設語速（1.08 自然流暢且有帶動感） */
  DEFAULT_RATE: 1.08,
  /** 語調（1.05 讓聲音更有精神） */
  DEFAULT_PITCH: 1.05,
  /** 錯誤糾正語速 */
  ERROR_RATE: 1.1,
  /** 計數播報語速 */
  REP_RATE: 1.1,
  /** 連續兩句非緊急語音之間的最小呼吸空間（毫秒） */
  MIN_NON_URGENT_GAP_MS: 1200,
  /** Single-Slot Pending Queue 暫存語音最長有效時間（毫秒，超過即丟棄） */
  PENDING_MAX_AGE_MS: 2000,
  /** 姿勢錯誤須連續維持超過此幀數（約 0.5 秒）才觸發語音，防止單幀抖動誤報 */
  ERROR_MIN_HOLD_FRAMES: 15,
  /** 同一錯誤碼冷卻時間（毫秒） */
  SAME_ERROR_COOLDOWN_MS: 3800,
  /** 不同錯誤碼之間的最小間隔（毫秒） */
  ANY_ERROR_COOLDOWN_MS: 2200,
  /** 動作階段步驟引導冷卻時間（毫秒，偶爾觸發不每下都唸） */
  STAGE_CUE_COOLDOWN_MS: 12000,
  /** 閒置無動作觸發鼓勵之超時門檻（毫秒） */
  IDLE_ENCOURAGE_TIMEOUT_MS: 8000,
  /** 語音播報結束後字幕氣泡保留時間（毫秒） */
  CAPTION_LINGER_MS: 1800,
} as const;

/** 事件 A：在選擇頁面切換動作時的介紹與發力要領（不含「準備」、「開始」行動指令） */
export const VOICE_EXERCISE_INTRO: Record<ExerciseKey, string> = {
  squat: '深蹲訓練，主要鍛鍊腿部與臀部肌群，過程保持背部打直、膝蓋對齊腳尖。',
  curl: '二頭肌彎舉，主要鍛鍊手臂前側，過程大臂需夾緊身體兩側。',
  press: '過頭肩推，主要鍛鍊肩部與上肢推力，過程收緊核心、手臂垂直向上推舉。',
};

/** 事件 B：點擊「開始訓練」進入正式訓練時的預備姿勢提醒與起跑指令 */
export const VOICE_TRAINING_START: Record<ExerciseKey, string> = {
  squat: '請站到鏡頭前，雙腳與肩同寬，抬頭挺胸。預備，開始！',
  curl: '請面對鏡頭，雙手自然下垂，大臂夾緊身體。預備，開始！',
  press: '請面對鏡頭，雙手舉至肩高，收緊核心。預備，開始！',
};

/** 情境 A：達到有效目標階段時偶爾觸發的節奏提示 */
export const VOICE_STAGE_CUES: Record<ExerciseKey, { targetStage: 'DOWN' | 'UP'; text: string }> = {
  squat: { targetStage: 'DOWN', text: '很好，撐住！往上推！' },
  curl: { targetStage: 'UP', text: '漂亮，慢慢下放！' },
  press: { targetStage: 'UP', text: '漂亮，慢慢下放！' },
};

/** 情境 C：閒置超時鼓勵台詞庫（親切帶動、有標點停頓） */
export const VOICE_IDLE_ENCOURAGEMENTS: readonly string[] = [
  '喘口氣，準備好我們就繼續下一組！',
  '加油！節奏不要停，再來一下！',
  '表現很棒，深呼吸，繼續挑戰！',
];

/** 組合真人教練節奏計數台詞（輪流變化，每 5 下給一次肯定） */
export function formatRepCountSpeech(repCount: number): string {
  if (repCount % 5 === 0) {
    return `${repCount} 下，漂亮！`;
  }
  const mod = repCount % 5;
  if (mod === 2) {
    return `${repCount} 下，節奏很棒！`;
  }
  if (mod === 4) {
    return `${repCount} 下，保持住！`;
  }
  return `${repCount} 下！`;
}
