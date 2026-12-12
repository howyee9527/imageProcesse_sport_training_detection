# 系統規格開發書（Software Design Document, SDD）

- **專題名稱**：AI 居家健身教練（影像處理導論期末專題）
- **文件版本**：v1.0.0
- **技術棧**：Python 3.10+、OpenCV (`opencv-python`)、MediaPipe (`mediapipe`)、NumPy (`numpy`)
- **影像來源**：手機 App 即時串流（IP Webcam URL / 虛擬 Webcam 裝置索引）與本地測試影片（`.mp4`）
- **首波支援動作**：深蹲（Squat）、二頭肌彎舉（Bicep Curl）

---

## 1. 專案目標與開發原則

本專案旨在結合**傳統數位影像處理演算法**與**輕量級人體姿態估測模型（MediaPipe Pose）**，打造一套可在一般筆電 CPU 上即時運行的居家健身輔助系統。系統不僅能自動計算動作次數與偵測常見錯誤姿勢，更內建影像前處理即時開關與量化指標記錄機制，便於評估低光源與雜訊環境下前處理對骨架偵測穩定度的影響。

### 開發與協作原則
1. **高內聚、低耦合**：影像來源、影像前處理、幾何濾波、動作狀態機與畫面繪製各自獨立成模組，透過明確的介面合約溝通。
2. **參數集中管理**：所有前處理參數、EMA 平滑係數、動作角度閾值與 UI 樣式皆集中於 `config.py`，禁止於業務邏輯中散落魔術數字（Magic Numbers）。
3. **可重現的實驗對比**：支援本地 `.mp4` 影片輸入、即時開關前處理演算法、畫面截圖與 CSV 指標匯出，確保期末報告數據可重現。
4. **畫面文字編碼規範**：由於 OpenCV 原生 `cv2.putText` 僅支援 ASCII 字元（直接繪製中文會出現亂碼 `???`），UI 渲染模組預設採用**簡潔英文標籤**以確保最高即時效能（FPS）；若期末展示需顯示繁體中文提示，保留透過 `Pillow` 載入系統中文字型（如 Windows `msjh.ttc`）的可選切換介面，所有程式註解與文件一律使用繁體中文。

---

## 2. 系統架構與資料流（System Architecture & Pipeline）

### 2.1 端到端資料處理管線

系統以「逐幀處理（Frame-by-Frame）」的同步迴圈運作，每幀影像依序通過五個核心階段：影像擷取、影像前處理、骨架推論、座標平滑濾波、動作狀態機判定與 HUD 視覺化輸出。

```mermaid
flowchart LR
    A["1. 影像擷取<br/>VideoSource<br/>(IP Webcam / Camera / .mp4)"] -->|BGR Frame| B["2. 影像前處理<br/>ImagePreprocessor<br/>(Gaussian Blur + LAB CLAHE)"]
    B -->|BGR -> RGB| C["3. 姿態估測<br/>MediaPipe Pose<br/>(33 Landmarks)"]
    C -->|Raw Landmarks + Visibility| D["4. 座標平滑濾波<br/>EMASmoother<br/>(指數移動平均)"]
    D -->|Smoothed Landmarks| E["5. 動作幾何與狀態機<br/>Squat / BicepCurl<br/>(角度計算 + 狀態轉移 + 糾錯)"]
    E -->|ExerciseFeedback| F["6. 視覺化與指標記錄<br/>HUDVisualizer & Logger<br/>(OpenCV Window / CSV / Snapshot)"]
    B -.->|前處理耗時 / Raw 對比幀| F
    C -.->|Visibility Score / 推論耗時| F
```

### 2.2 各階段資料流詳細說明

| 階段 | 對應模組 | 輸入格式 | 輸出格式 | 核心職責與注意事項 |
| :--- | :--- | :--- | :--- | :--- |
| **1. 影像擷取** | `utils/video_source.py` | CLI 參數 / 設定來源（裝置索引 `int`、URL `str`、`.mp4` 路徑） | `frame: np.ndarray` (`H×W×3`, `uint8`, `BGR`) | 統一封裝 `cv2.VideoCapture`，處理畫面等比例縮放至標準解析度（預設寬度 `960px`）、`.mp4` 循環播放與串流斷線偵測。 |
| **2. 影像前處理** | `utils/preprocessing.py` | 原始 `BGR` 影像、`PreprocessConfig` | 處理後 `BGR` 影像、前處理耗時 (`ms`) | 依據即時開關決定是否套用高斯濾波與 LAB 色彩空間 CLAHE 增強；同時保留原始幀引用，供左右對比（Split-View）或截圖使用。 |
| **3. 骨架推論** | `main.py`（呼叫 MediaPipe） | `RGB` 影像（`cv2.cvtColor(BGR2RGB)`，設 `writeable=False` 避免額外複製） | 33 個正規化關節點 `(x, y, z, visibility)` | 呼叫 `mp.solutions.pose.Pose`（預設 `model_complexity=1`）取得人體關鍵點，並即時統計整體與核心關節之平均 Visibility Score。 |
| **4. 座標濾波** | `utils/geometry.py` | 當幀原始關節點字典 `dict[int, LandmarkPoint]` | 平滑後關節點字典 `dict[int, LandmarkPoint]` | 使用 EMA 濾波器抑制骨架高頻抖動，計算與前一幀的座標位移量；若連續多幀未偵測到人體則自動重置濾波器狀態。 |
| **5. 動作判定** | `exercises/squat.py`<br>`exercises/bicep_curl.py` | 平滑後關節點字典與畫面尺寸 `(W, H)` | `ExerciseFeedback` 資料物件 | 自動選擇可見度較高之身體側（或固定側）、計算主要/輔助關節夾角、驅動狀態機計數並觸發錯誤姿勢警告。 |
| **6. 視覺化輸出** | `utils/visualizer.py` | 顯示幀、骨架點、`ExerciseFeedback`、`PerformanceMetrics` | OpenCV 視窗渲染、截圖 `.png`、實驗數據 `.csv` | 繪製骨架連線、關鍵關節角度弧線/數值、動作進度條、計數面板、警告訊息與即時 FPS / Visibility 監控數據。 |

### 2.3 影像來源切換策略

程式啟動時透過命令列參數（`argparse`）或預設設定指定來源，支援三種模式：

1. **虛擬 Webcam / 筆電攝影機（裝置索引）**：例如 `--source 0`（內建攝影機）或 `--source 1`（DroidCam / Camo / Iriun 等虛擬攝影機裝置）。
2. **手機 IP Webcam 即時串流（HTTP / RTSP URL）**：例如 `--source http://192.168.1.100:8080/video`。設定較小緩衝區（`CAP_PROP_BUFFERSIZE = 1`）降低串流延遲。
3. **本地測試影片（`.mp4` 檔案）**：例如 `--source assets/sample_squat.mp4`。支援暫停播放（`Space` 鍵）與播畢自動循環，方便在相同影片幀序列下進行「有無前處理」的嚴格對照實驗。

---

## 3. 目錄結構設計（Directory Structure）

```text
ai-fitness-coach/
├── AGENTS.md                   # 專案開發規範（語言、技術棧與架構約束）
├── SDD.md                      # 系統規格開發書（本文件）
├── README.md                   # 專案簡介、安裝教學、快捷鍵與執行範例
├── requirements.txt            # 固定版本相依套件清單
├── config.py                   # 全域參數集中設定（前處理、EMA、動作閾值、UI 樣式）
├── main.py                     # 主程式入口（CLI 參數解析、主迴圈、快捷鍵事件分發）
│
├── utils/                      # 通用工具與演算法模組
│   ├── __init__.py
│   ├── video_source.py         # 影像來源抽象層（Webcam / IP Webcam / .mp4）
│   ├── preprocessing.py        # 影像前處理模組（Gaussian Blur、LAB-CLAHE、對比視圖）
│   ├── geometry.py             # 幾何計算（2D 向量夾角、垂直傾角）與 EMA 座標濾波器
│   ├── visualizer.py           # OpenCV 畫面繪製（骨架、角度標註、狀態面板、進度條）
│   └── metrics_logger.py       # 實驗指標計算與匯出（FPS、Visibility、CSV / 截圖）
│
├── exercises/                  # 健身動作邏輯模組（各自獨立狀態機）
│   ├── __init__.py
│   ├── base.py                 # 動作分析器抽象基底類別（BaseExercise）與共用語意資料結構
│   ├── squat.py                # 深蹲（Squat）幾何判定、狀態機與錯誤糾正
│   └── bicep_curl.py           # 二頭肌彎舉（Bicep Curl）幾何判定、狀態機與錯誤糾正
│
├── assets/                     # 測試影片範例與選配字型（建議大型影片加入 .gitignore）
│   └── .gitkeep
│
├── outputs/                    # 執行期輸出目錄（不納入版控，加入 .gitignore）
│   ├── snapshots/              # 快捷鍵截圖（Raw vs Preprocessed 報告配圖）
│   └── logs/                   # 實驗量化數據 CSV 檔
│
└── tests/                      # 單元測試（驗證幾何公式、EMA 濾波與狀態機轉移）
    ├── test_geometry.py
    ├── test_preprocessing.py
    └── test_exercises.py
```

### 團隊 GitHub 協作分工建議

| 負責模組 | 對應檔案 | 交付重點 |
| :--- | :--- | :--- |
| **A. 影像前處理與實驗分析** | `utils/preprocessing.py`、`utils/metrics_logger.py`、`utils/video_source.py` | 實作 Gaussian + CLAHE 管線、即時開關/對比畫面、FPS 與 Visibility 統計匯出。 |
| **B. 幾何運算與動作狀態機** | `utils/geometry.py`、`exercises/base.py`、`exercises/squat.py`、`exercises/bicep_curl.py` | 實作夾角計算、EMA 濾波、深蹲與彎舉狀態機與錯誤姿勢判定，並撰寫單元測試。 |
| **C. 系統整合與 UI 視覺化** | `config.py`、`main.py`、`utils/visualizer.py`、`README.md` | 串接 MediaPipe 主迴圈、設計 OpenCV HUD 排版與快捷鍵互動、整理展示影片與報告圖表。 |

---

## 4. 影像前處理模組規格（Image Preprocessing）

居家健身場景常面臨**室內逆光、低照度、高 ISO 雜訊與對比度不足**等問題，導致 MediaPipe 在四肢或暗部關節點出現偵測飄移或漏檢。本模組以傳統影像處理管線改善輸入品質，並支援即時開關與量化比較。

### 4.1 處理管線與順序設計

當同時開啟降噪與對比度增強時，規定處理順序為：**先高斯濾波（Gaussian Blur），再套用 CLAHE 對比度增強**。

- **設計理由**：低光影像常伴隨高頻感測器雜訊；若先執行 CLAHE，局部直方圖等化會將暗部雜訊同步放大。先以輕量級高斯核心平滑高頻雜訊，再於感知均勻的色彩空間增強亮度對比，可在抑制雜訊的同時保留人體輪廓邊緣。

```mermaid
flowchart LR
    In["輸入 BGR 影像"] --> G{"enable_gaussian?"}
    G -->|Yes| GB["GaussianBlur<br/>(ksize, sigmaX)"]
    G -->|No| C
    GB --> C{"enable_clahe?"}
    C -->|Yes| LAB["BGR -> LAB<br/>分離 L, A, B 通道"]
    LAB --> CL["僅對 L 通道套用 CLAHE<br/>(clipLimit, tileGridSize)"]
    CL --> Merge["合併 L', A, B<br/>LAB -> BGR"]
    C -->|No| Out["輸出 BGR 影像"]
    Merge --> Out
```

### 4.2 演算法參數設計（集中於 `config.py`）

| 演算法 | 參數名稱 | 預設值 | 建議調整範圍 | 設計說明 |
| :--- | :--- | :---: | :---: | :--- |
| **高斯濾波**<br>(`cv2.GaussianBlur`) | `GAUSSIAN_KSIZE` | `(5, 5)` | `(3, 3)` ~ `(7, 7)`（須為正奇數） | `(5, 5)` 在抑制手機低光雜訊與保留人體邊緣之間取得平衡；過大（如 `9×9`）會導致肢體邊界模糊，反而不利於骨架定位。 |
| | `GAUSSIAN_SIGMA_X` | `0.0` | `0.0` ~ `2.0` | 設為 `0.0` 時由 OpenCV 依核心尺寸自動計算標準差（`5×5` 對應 $\sigma \approx 1.1$）。 |
| **CLAHE 增強**<br>(`cv2.createCLAHE`) | `CLAHE_CLIP_LIMIT` | `2.5` | `1.5` ~ `4.0` | 限制局部直方圖對比度放大上限，避免過度增強產生塊狀偽影或雜訊放大。 |
| | `CLAHE_TILE_GRID_SIZE` | `(8, 8)` | `(4, 4)` ~ `(16, 16)` | 將影像切分為 $8 \times 8$ 局部區塊做自適應直方圖等化，兼顧局部逆光補償與運算速度。 |
| **色彩空間處理** | 增強通道 | `LAB` 之 `L` 通道 | 固定 | 僅針對亮度通道（Lightness）均衡化，不直接對 BGR 三通道分別處理，避免產生色偏影響 MediaPipe 膚色與衣著特徵辨識。 |

### 4.3 即時開關與對比顯示機制

`ImagePreprocessor` 必須支援於程式執行期間透過快捷鍵即時切換狀態（無需重啟）：
1. **獨立開關**：可單獨開關高斯濾波（`G` 鍵）或 CLAHE（`C` 鍵），以便進行消融實驗（Ablation Study：Raw / Gaussian Only / CLAHE Only / Both）。
2. **總開關**：一鍵同時開關全部前處理（`P` 鍵），快速比較前後效果。
3. **分割對比視圖（Split-View）**：按 `V` 鍵切換一般模式與「左半 Raw / 右半 Preprocessed」同框對比模式（僅影響顯示畫面，MediaPipe 仍以目前設定之完整影像進行推論，且畫面上標註 `RAW` / `PREPROCESSED` 分隔線，方便期末報告截圖）。
4. **實驗截圖**：按 `S` 鍵將當前「Raw 原圖、Preprocessed 結果圖、含 HUD 疊加圖」成組儲存至 `outputs/snapshots/`。

### 4.4 期末報告實驗對比指標規格

為提供具說服力的定量評估，系統於記憶體中維護滑動視窗統計並支援匯出 CSV（按 `L` 鍵開始/停止記錄至 `outputs/logs/`）：

| 指標名稱 | 計算定義 | 實驗意義 |
| :--- | :--- | :--- |
| **即時 FPS** | $\text{FPS} = \frac{1}{\Delta t_{\text{frame}}}$（顯示 30 幀移動平均值） | 評估加入高斯濾波與 CLAHE 後對系統即時性的計算開銷（目標 $\ge 20\text{ FPS}$）。 |
| **分階段耗時（ms）** | `preprocess_ms`、`inference_ms`、`total_ms` | 精確量化前處理本身耗時佔整體管線之比例。 |
| **核心關節平均可見度**<br>（`core_visibility`） | 當下動作核心關節點之 MediaPipe `visibility` 平均值（範圍 $[0, 1]$）<br>- 深蹲：肩、髖、膝、踝（活動側 4 點）<br>- 彎舉：肩、肘、腕、髖（活動側 4 點） | 核心指標：驗證低光/逆光下開啟 CLAHE + Gaussian 是否顯著提升關鍵關節點辨識信心度。 |
| **全身平均可見度**<br>（`all_visibility`） | 33 個關節點 `visibility` 平均值 | 評估整體骨架偵測品質。 |
| **低信心幀比例**<br>（`low_conf_ratio`） | 記錄區間內 `core_visibility < 0.6` 之幀數佔總幀數百分比 | 衡量前處理是否有效減少關鍵點遺失或遮蔽誤判。 |
| **關鍵點抖動度（Jitter）** | 連續幀核心關節像素位移標準差（EMA 濾波前 vs 濾波後） | 驗證 EMA 濾波器與高斯降噪對關節座標穩定度的改善幅度。 |

---

## 5. 動作幾何與狀態機規格（Exercise Logic & State Machines）

### 5.1 基礎幾何數學定義

#### 1. 三點向量夾角（Joint Angle）
給定三個 2D 像素座標點 $A = (x_a, y_a)$、頂點（關節中心）$B = (x_b, y_b)$、$C = (x_c, y_c)$，定義從頂點出發的兩個向量：

$$\vec{u} = A - B = (x_a - x_b,\; y_a - y_b), \qquad \vec{v} = C - B = (x_c - x_b,\; y_c - y_b)$$

夾角 $\theta \in [0^\circ, 180^\circ]$ 由向量點積公式求得：

$$\theta = \arccos\!\left(\operatorname{clip}\!\left(\frac{\vec{u} \cdot \vec{v}}{\|\vec{u}\| \, \|\vec{v}\| + \varepsilon},\; -1.0,\; 1.0\right)\right) \times \frac{180^\circ}{\pi}$$

- 其中 $\varepsilon = 10^{-8}$ 用於防止零向量除以零；$\operatorname{clip}(\cdot, -1.0, 1.0)$ 用於避免浮點精度誤差導致 $\arccos$ 回傳 `NaN`。
- **座標尺度規範**：為避免非正方形畫面（如 16:9）造成正規化座標 $(x, y) \in [0, 1]$ 在水平與垂直方向比例失真，**所有角度計算前必須先將正規化座標乘上影像寬高 $(W, H)$ 轉換為像素座標**。

#### 2. 相對垂直軸傾角（Vertical Inclination Angle）
於 OpenCV 影像座標系中，$x$ 軸向右、$y$ 軸向下。令某肢段向量為 $\vec{w} = P_{\text{end}} - P_{\text{start}} = (\Delta x, \Delta y)$：
- **與垂直向上向量 $\vec{e}_{\uparrow} = (0, -1)$ 之夾角**（用於深蹲軀幹傾角，從髖指向肩）：
  $$\theta_{\text{torso}} = \arccos\!\left(\operatorname{clip}\!\left(\frac{-\Delta y}{\sqrt{\Delta x^2 + \Delta y^2} + \varepsilon},\; -1.0,\; 1.0\right)\right) \times \frac{180^\circ}{\pi}$$
- **與垂直向下向量 $\vec{e}_{\downarrow} = (0, 1)$ 之夾角**（用於彎舉大臂晃動角，從肩指向肘）：
  $$\theta_{\text{arm\_vertical}} = \arccos\!\left(\operatorname{clip}\!\left(\frac{\Delta y}{\sqrt{\Delta x^2 + \Delta y^2} + \varepsilon},\; -1.0,\; 1.0\right)\right) \times \frac{180^\circ}{\pi}$$

---

### 5.2 關節點座標平滑濾波（EMA）

MediaPipe 單幀推論出的關節點座標常帶有高頻微幅抖動，若直接計算角度會導致數值跳動與狀態機誤觸發。系統在 `utils/geometry.py` 中實作**指數移動平均（Exponential Moving Average, EMA）濾波器**。

#### 數學公式
對任意關節點 $i \in \{0, \dots, 32\}$ 在第 $t$ 幀的原始座標 $p_{i,t} = (x_{i,t}, y_{i,t})$，平滑後座標 $\hat{p}_{i,t}$ 定義為：

$$\hat{p}_{i,t} = \begin{cases} p_{i,t}, & t = 0 \text{（首幀或重置後初始化）} \\ \alpha \cdot p_{i,t} + (1 - \alpha) \cdot \hat{p}_{i,t-1}, & t \ge 1 \end{cases}$$

- **預設平滑係數**：$\alpha = 0.35$（集中定義於 `config.py` 之 `EMA_ALPHA`）。
- **參數權衡說明**：
  - $\alpha$ 越接近 $1.0$：延遲越低、反應越靈敏，但高頻抖動抑制效果越弱。
  - $\alpha$ 越接近 $0.0$：軌跡越平滑，但快速動作會產生明顯滯後（Lag），導致計數延遲。
  - 健身動作屬於中低頻週期運動（單次約 1.5 ~ 3.5 秒），$\alpha \in [0.25, 0.45]$ 兼顧低延遲與平滑度，故預設取 `0.35`。
- **可見度保護與重置條件**：
  - 若當幀某關節點之 `visibility < MIN_LANDMARK_VISIBILITY`（預設 `0.5`），該幀暫緩以低信心噪點覆蓋，可降低有效權重（或沿用 $\hat{p}_{i,t-1}$ 並標記低可見度）。
  - 若連續 `MAX_MISSING_FRAMES`（預設 `15` 幀）未偵測到人體骨架，自動清空濾波器歷史狀態，避免人物重新入鏡時產生長距離拖影。

---

### 5.3 身體側邊自動選擇策略

深蹲與二頭肌彎舉皆建議以**側面或斜側面（約 45° ~ 90°）**拍攝，以確保關節彎曲角度不受透視投影嚴重壓縮。
- 預設 `ACTIVE_SIDE = "auto"`：比較左側與右側核心關節點的平均 `visibility`，自動採用較清晰的一側計算角度；為防止左右兩側可見度相近時頻繁切換，僅當另一側平均可見度高出當前側 `0.1` 以上時才進行切換。
- 亦可於 `config.py` 手動指定 `"left"` 或 `"right"`。

---

### 5.4 深蹲（Squat）規格

#### 1. 使用關節點（MediaPipe Pose Landmark IDs）
- **肩（Shoulder）**：左 `11` / 右 `12`
- **髖（Hip）**：左 `23` / 右 `24`
- **膝（Knee）**：左 `25` / 右 `26`
- **踝（Ankle）**：左 `27` / 右 `28`

#### 2. 幾何特徵定義
- **主要角度 — 膝關節夾角（髖—膝—踝）**：
  $$\theta_{\text{knee}} = \angle(\text{Hip},\; \text{Knee},\; \text{Ankle})$$
  完全站直約 $170^\circ \sim 180^\circ$；大腿平行地面（標準深蹲底部）約 $80^\circ \sim 100^\circ$。
- **輔助角度 — 軀幹傾角（Trunk / Torso Lean Angle）**：
  以向量 $\vec{w}_{\text{torso}} = \text{Shoulder} - \text{Hip}$ 與垂直向上向量 $\vec{e}_{\uparrow} = (0, -1)$ 之夾角 $\theta_{\text{torso}}$ 衡量上半身前傾程度。直立時接近 $0^\circ$，正常深蹲前傾約 $15^\circ \sim 40^\circ$。

#### 3. 角度閾值與狀態機設計

| 參數名稱 | 預設閾值 | 說明 |
| :--- | :---: | :--- |
| `SQUAT_STAND_ANGLE` | `160.0°` | 判定為「完全站立」之膝關節下限角（$\theta_{\text{knee}} \ge 160^\circ$）。 |
| `SQUAT_DOWN_START_ANGLE` | `145.0°` | 離開站姿進入下蹲準備區之遲滯邊界，用於偵測半程深蹲。 |
| `SQUAT_BOTTOM_ANGLE` | `100.0°` | 判定為「下蹲達標（底部）」之膝關節上限角（$\theta_{\text{knee}} \le 100^\circ$）。 |
| `SQUAT_TORSO_MAX_ANGLE` | `45.0°` | 軀幹過度前傾之警告閾值（$\theta_{\text{torso}} > 45^\circ$）。 |
| `SQUAT_MIN_HOLD_FRAMES` | `3` 幀 | 狀態確認所需連續達標幀數，防止單幀異常值誤觸發。 |

#### 狀態定義與轉移流程（`IDLE -> DOWN -> UP`）

```mermaid
stateDiagram-v2
    [*] --> IDLE : 系統啟動 / 重置
    IDLE --> UP : 偵測到標準站立<br/>(theta_knee >= 160° 連續 3 幀)
    UP --> DOWN : 下蹲達標<br/>(theta_knee <= 100° 連續 3 幀)
    DOWN --> UP : 站起完成<br/>(theta_knee >= 160° 連續 3 幀)<br/>[rep_count += 1]
    UP --> IDLE : 連續低可見度 > 15 幀
    DOWN --> IDLE : 連續低可見度 > 15 幀
```

- **各狀態語意**：
  - `IDLE`：尚未進入有效站立預備姿勢（或關節可見度不足），不計數。
  - `UP`：已就位之站立狀態（準備下蹲，或剛完成一次起身計數）。
  - `DOWN`：已到達有效深蹲深度（$\theta_{\text{knee}} \le 100^\circ$），等待起身完成動作。
- **計數時機**：僅在 `DOWN -> UP` 轉移成立時 `rep_count += 1`，確保完整經歷「站立 → 達標下蹲 → 完整站起」才計為有效次數。
- **動作進度百分比（`progress`）**：將 $\theta_{\text{knee}} \in [160^\circ, 100^\circ]$ 線性映射至 $[0\%, 100\%]$（超出範圍夾限於 $0\% \sim 100\%$），供畫面進度條顯示。

#### 4. 深蹲錯誤姿勢觸發條件

| 錯誤代碼 | 觸發條件 | 畫面提示（英文 HUD / 對應中文含義） | 處理方式 |
| :--- | :--- | :--- | :--- |
| `TORSO_LEAN` | 下蹲過程中 $\theta_{\text{torso}} > 45^\circ$（連續 3 幀） | `Keep Chest Up!`（請抬頭挺胸，勿過度前傾） | 標紅軀幹連線並顯示警告；可選擇仍計數但標記 `is_form_valid = False`。 |
| `SHALLOW_SQUAT` | 處於 `UP` 狀態曾下蹲至 $100^\circ < \theta_{\text{knee\_min}} \le 135^\circ$，未達 `DOWN` 即折返回升至 $\ge 155^\circ$ | `Squat Deeper!`（下蹲深度不足，請蹲低一點） | 不增加計數，並維持提示約 1.5 秒。 |
| `LOW_VISIBILITY` | 活動側肩/髖/膝/踝任一點 `visibility < 0.5` | `Adjust Camera / Full Body`（請調整鏡頭以拍到全身） | 暫停狀態轉移，避免誤計。 |

---

### 5.5 二頭肌彎舉（Bicep Curl）規格

#### 1. 使用關節點（MediaPipe Pose Landmark IDs）
- **肩（Shoulder）**：左 `11` / 右 `12`
- **肘（Elbow）**：左 `13` / 右 `14`
- **腕（Wrist）**：左 `15` / 右 `16`
- **髖（Hip）**：左 `23` / 右 `24`

#### 2. 幾何特徵定義
- **主要角度 — 肘關節夾角（肩—肘—腕）**：
  $$\theta_{\text{elbow}} = \angle(\text{Shoulder},\; \text{Elbow},\; \text{Wrist})$$
  手臂自然下垂伸直約 $160^\circ \sim 175^\circ$；完全彎舉至頂點約 $30^\circ \sim 45^\circ$。
- **輔助角度 — 大臂穩定度（Upper Arm Stability）**：
  同時支援以「髖—肩—肘」夾角衡量大臂相對軀幹的擺動（避免身體微傾造成誤判）：
  $$\theta_{\text{upper\_arm}} = \angle(\text{Hip},\; \text{Shoulder},\; \text{Elbow})$$
  標準動作中大臂應緊貼身體兩側，$\theta_{\text{upper\_arm}}$ 維持在 $0^\circ \sim 25^\circ$ 之內；若肘部明顯前甩或後擺借力，$\theta_{\text{upper\_arm}}$ 將顯著增大。

#### 3. 角度閾值與狀態機設計

| 參數名稱 | 預設閾值 | 說明 |
| :--- | :---: | :--- |
| `CURL_EXTEND_ANGLE` | `155.0°` | 手臂完全伸直下放之肘關節下限角（$\theta_{\text{elbow}} \ge 155^\circ$）。 |
| `CURL_FLEX_ANGLE` | `45.0°` | 彎舉至頂點收縮之肘關節上限角（$\theta_{\text{elbow}} \le 45^\circ$）。 |
| `CURL_HALF_REP_ANGLE` | `110.0°` | 判斷「半程折返（頂點收縮不足）」之中間門檻角。 |
| `CURL_UPPER_ARM_MAX_ANGLE` | `30.0°` | 大臂穩定度上限（$\theta_{\text{upper\_arm}} > 30^\circ$ 觸發肘部晃動警告）。 |
| `CURL_MIN_HOLD_FRAMES` | `3` 幀 | 狀態確認所需連續達標幀數。 |

#### 狀態定義與轉移流程（`IDLE -> DOWN -> UP`）

```mermaid
stateDiagram-v2
    [*] --> IDLE : 系統啟動 / 重置
    IDLE --> DOWN : 偵測到手臂伸直預備<br/>(theta_elbow >= 155° 連續 3 幀)
    DOWN --> UP : 彎舉至頂點達標<br/>(theta_elbow <= 45° 連續 3 幀)<br/>[標記到達頂點]
    UP --> DOWN : 控制下放回伸直<br/>(theta_elbow >= 155° 連續 3 幀)<br/>[rep_count += 1]
    DOWN --> IDLE : 連續低可見度 > 15 幀
    UP --> IDLE : 連續低可見度 > 15 幀
```

- **各狀態語意**：
  - `IDLE`：尚未完成手臂下垂伸直預備（或可見度不足），不計數。
  - `DOWN`：手臂處於下放伸直位置（預備向上彎舉）。
  - `UP`：已完成向上彎舉並達到頂點收縮角度（$\theta_{\text{elbow}} \le 45^\circ$）。
- **計數時機**：在完成完整離心下放、觸發 `UP -> DOWN` 轉移時 `rep_count += 1`（亦可於 `config.py` 設定 `CURL_COUNT_ON_PEAK = False`，確保訓練者完整控制下放階段而非甩臂即計數）。
- **動作進度百分比（`progress`）**：將 $\theta_{\text{elbow}} \in [155^\circ, 45^\circ]$ 線性映射至 $[0\%, 100\%]$。

#### 4. 二頭肌彎舉錯誤姿勢觸發條件

| 錯誤代碼 | 觸發條件 | 畫面提示（英文 HUD / 對應中文含義） | 處理方式 |
| :--- | :--- | :--- | :--- |
| `ELBOW_SWING` | 彎舉過程中 $\theta_{\text{upper\_arm}} > 30^\circ$（連續 3 幀） | `Keep Elbow Fixed!`（大臂過度晃動，請夾緊上臂勿借力） | 標紅肩—肘連線並提示警告，設 `is_form_valid = False`。 |
| `INCOMPLETE_CURL` | 處於 `DOWN` 狀態曾向上彎舉至 $45^\circ < \theta_{\text{elbow\_min}} \le 110^\circ$，未達 `UP` 即下放回 $\ge 150^\circ$ | `Curl Higher!`（彎舉高度不足，請完整收縮） | 不計數並維持警告提示約 1.5 秒。 |
| `LOW_VISIBILITY` | 活動側肩/肘/腕/髖任一點 `visibility < 0.5` | `Show Full Arm`（請確保手臂完整入鏡） | 暫停狀態轉移，避免誤計。 |

---

## 6. 介面操作與模組介面合約（UI & Module Interfaces）

### 6.1 共用資料結構定義（Type Contracts）

所有模組間傳遞之資料均使用 Python `dataclasses` 與標準型別註記（Type Hints），確保團隊各成員可平行開發與獨立測試。

```python
from dataclasses import dataclass, field
from typing import Dict, List, Literal, Optional, Tuple

@dataclass
class LandmarkPoint:
    """單一關節點座標（像素座標與正規化可見度）"""
    x: float              # 像素 X 座標 (0 ~ frame_width)
    y: float              # 像素 Y 座標 (0 ~ frame_height)
    z: float              # MediaPipe 相對深度
    visibility: float     # 信心度/可見度 (0.0 ~ 1.0)

# 以 MediaPipe Landmark ID (0~32) 為鍵之字典
LandmarksMap = Dict[int, LandmarkPoint]

@dataclass
class PreprocessConfig:
    """影像前處理即時設定"""
    enable_gaussian: bool = True
    enable_clahe: bool = True
    gaussian_ksize: Tuple[int, int] = (5, 5)
    gaussian_sigma_x: float = 0.0
    clahe_clip_limit: float = 2.5
    clahe_tile_grid_size: Tuple[int, int] = (8, 8)
    split_view: bool = False  # True 時顯示左 Raw / 右 Preprocessed

@dataclass
class ExerciseFeedback:
    """動作分析器單幀回傳合約"""
    exercise_name: str                       # "Squat" 或 "Bicep Curl"
    rep_count: int                           # 累計有效次數
    stage: Literal["IDLE", "DOWN", "UP"]     # 當前狀態機狀態
    primary_angle: Optional[float]           # 主要角（深蹲膝角 / 彎舉肘角）
    secondary_angle: Optional[float]         # 輔助角（軀幹傾角 / 大臂穩定角）
    progress: float                          # 動作進度 0.0 ~ 100.0
    is_form_valid: bool                      # 當幀姿勢是否符合規範
    warnings: List[str] = field(default_factory=list)  # 錯誤姿勢提示文字清單
    active_side: Literal["left", "right"] = "left"     # 當前採計之身體側
    core_landmark_ids: Tuple[int, ...] = ()            # 該動作核心關節 ID（供指標計算與高亮繪製）

@dataclass
class PerformanceMetrics:
    """效能與實驗對比指標"""
    fps: float
    preprocess_ms: float
    inference_ms: float
    total_ms: float
    core_visibility: float
    all_visibility: float
    jitter_px: float
    is_logging: bool
```

### 6.2 各模組介面合約（Function & Class Signatures）

#### 1. `utils/video_source.py`
```python
class VideoSource:
    def __init__(self, source: int | str, target_width: int = 960, loop_video: bool = True) -> None: ...
    def read(self) -> Tuple[bool, Optional[np.ndarray]]:
        """讀取並縮放下一幀 BGR 影像；若為本地影片且 loop_video=True，播畢自動回到首幀。"""
    def is_video_file(self) -> bool: ...
    def release(self) -> None: ...
```

#### 2. `utils/preprocessing.py`
```python
def apply_gaussian_blur(
    frame: np.ndarray,
    ksize: Tuple[int, int] = (5, 5),
    sigma_x: float = 0.0,
) -> np.ndarray: ...

def apply_clahe(
    frame: np.ndarray,
    clip_limit: float = 2.5,
    tile_grid_size: Tuple[int, int] = (8, 8),
) -> np.ndarray:
    """於 LAB 色彩空間之 L 通道套用 CLAHE 並轉回 BGR。"""

class ImagePreprocessor:
    def __init__(self, config: PreprocessConfig) -> None: ...
    def process(self, frame: np.ndarray) -> Tuple[np.ndarray, float]:
        """回傳 (處理後 BGR 影像, 耗時 ms)。若開關皆為 False 則回傳原圖副本與 0.0。"""
    def compose_split_view(self, raw_frame: np.ndarray, proc_frame: np.ndarray) -> np.ndarray:
        """合成左半原圖、右半前處理對比畫面（含中央分隔線與標籤）。"""
    def toggle_all(self) -> bool: ...
    def toggle_gaussian(self) -> bool: ...
    def toggle_clahe(self) -> bool: ...
    def toggle_split_view(self) -> bool: ...
```

#### 3. `utils/geometry.py`
```python
def calculate_angle(
    a: Tuple[float, float],
    b: Tuple[float, float],
    c: Tuple[float, float],
) -> float:
    """計算以 b 為頂點之三點夾角（度數 0.0 ~ 180.0）。"""

def calculate_vertical_angle(
    start: Tuple[float, float],
    end: Tuple[float, float],
    upward: bool = True,
) -> float:
    """計算向量 (end - start) 與垂直向上(upward=True)或垂直向下向量之夾角（0.0 ~ 180.0）。"""

class EMASmoother:
    def __init__(self, alpha: float = 0.35, min_visibility: float = 0.5) -> None: ...
    def update(self, landmarks: Optional[LandmarksMap]) -> Tuple[Optional[LandmarksMap], float]:
        """輸入原始關節點字典，回傳 (平滑後關節點字典, 平均位移抖動像素 jitter_px)。"""
    def reset(self) -> None: ...
```

#### 4. `exercises/base.py`、`exercises/squat.py`、`exercises/bicep_curl.py`
```python
class BaseExercise(ABC):
    name: str
    def __init__(self, side_mode: Literal["auto", "left", "right"] = "auto") -> None: ...
    @abstractmethod
    def update(self, landmarks: Optional[LandmarksMap]) -> ExerciseFeedback:
        """接收平滑後關節點字典，更新狀態機並回傳 ExerciseFeedback。"""
    @abstractmethod
    def reset(self) -> None:
        """歸零計數、狀態回復 IDLE、清除警告。"""

class SquatAnalyzer(BaseExercise): ...
class BicepCurlAnalyzer(BaseExercise): ...
```

#### 5. `utils/visualizer.py` & `utils/metrics_logger.py`
```python
class HUDVisualizer:
    def render(
        self,
        frame: np.ndarray,
        landmarks: Optional[LandmarksMap],
        feedback: ExerciseFeedback,
        metrics: PerformanceMetrics,
        pre_cfg: PreprocessConfig,
    ) -> np.ndarray:
        """將骨架、關節角度標註、狀態資訊面板、進度條與警告疊加至影像上回傳。"""

class MetricsLogger:
    def start_session(self, exercise_name: str, pre_cfg: PreprocessConfig) -> str:
        """建立帶時間戳之 CSV 實驗記錄檔並回傳路徑。"""
    def log_frame(self, frame_idx: int, feedback: ExerciseFeedback, metrics: PerformanceMetrics, pre_cfg: PreprocessConfig) -> None: ...
    def stop_session(self) -> Dict[str, float]:
        """結束記錄並回傳彙總統計（平均 FPS、平均核心 Visibility、低信心幀比例等）。"""
    def save_snapshot(self, raw_frame: np.ndarray, proc_frame: np.ndarray, hud_frame: np.ndarray, tag: str) -> str: ...
```

---

### 6.3 OpenCV 視窗快捷鍵配置

主迴圈透過 `key = cv2.waitKey(1) & 0xFF` 監聽鍵盤事件（支援大小寫自動正規化）：

| 按鍵 | 功能說明 | 預期行為 |
| :---: | :--- | :--- |
| **`1`** | 切換至 **深蹲（Squat）** | 切換分析器為 `SquatAnalyzer`，不清除前處理開關狀態，重置 EMA 與當前動作計數。 |
| **`2`** | 切換至 **二頭肌彎舉（Bicep Curl）** | 切換分析器為 `BicepCurlAnalyzer`，重置 EMA 與當前動作計數。 |
| **`P`** | **一鍵開關前處理**（All Preprocessing） | 同時切換 Gaussian + CLAHE 開啟或全部關閉（便於即時 Demo 對比）。 |
| **`C`** | 獨立開關 **CLAHE 對比度增強** | 切換 `enable_clahe` 狀態（用於消融實驗）。 |
| **`G`** | 獨立開關 **高斯濾波降噪** | 切換 `enable_gaussian` 狀態（用於消融實驗）。 |
| **`V`** | 切換 **對比視圖（Split-View）** | 切換全畫面與「左 Raw / 右 Preprocessed」分割畫面。 |
| **`R`** | **重置計數與狀態** | 呼叫 `exercise.reset()` 與 `smoother.reset()`，將 Reps 歸零、Stage 回到 `IDLE`。 |
| **`Space`** | **暫停 / 繼續**（主要用於 `.mp4` 測試影片） | 凍結影像幀讀取以仔細觀察特定姿勢角度與前處理細節。 |
| **`S`** | **儲存實驗對比截圖** | 將 Raw / Preprocessed / HUD 三張圖存至 `outputs/snapshots/`。 |
| **`L`** | **開始 / 停止 CSV 數據記錄** | 記錄逐幀 FPS、耗時與 Visibility Score，停止時於終端機印出彙總表。 |
| **`Q` / `ESC`** | **結束程式** | 若記錄中則先安全寫入並關閉 CSV，釋放攝影機與 OpenCV 視窗。 |

---

### 6.4 OpenCV 畫面資訊排版（HUD Layout）

視窗目標解析度預設為 `960 × 540`（依來源比例自動維持），採**半透明深色底框（Alpha Blending）**呈現資訊，避免遮擋使用者身體動作：

```text
+-----------------------------------------------------------------------+
| [左上：動作主面板]                                 [右上：系統與實驗監控] |
| +----------------------------+           +--------------------------+ |
| | MODE : SQUAT (LEFT)        |           | FPS      : 28.4          | |
| | REPS : 12                  |           | PREPROC  : ON (G+C) 3.2ms| |
| | STAGE: DOWN                |           | VIS(CORE): 0.94          | |
| | KNEE : 94.2 deg            |           | REC      : ● LOGGING     | |
| | TORSO: 28.5 deg            |           +--------------------------+ |
| +----------------------------+                                        |
|                                                                [右緣] |
|                       ( 人體骨架與關節角度標註 )                [進度] |
|                       - 正常骨架線：青綠色                      [ 條 ] |
|                       - 錯誤部位線：亮紅色                      [ 85%] |
|                       - 關節旁標註：94°                        [████] |
|                                                                       |
|           +----------------------------------------------+            |
|           |  WARNING: Keep Chest Up! (Torso > 45 deg)    |  <- 有錯才顯|
|           +----------------------------------------------+            |
| [底部狀態列] [1]Squat [2]Curl [P]Preproc [C]CLAHE [G]Blur [V]Split [R]Reset [Q]Quit
+-----------------------------------------------------------------------+
```

#### 色彩編碼規範（BGR 格式）
- **正常骨架與標準姿勢**：翠綠色 `(80, 220, 100)`
- **關節關鍵點與進度條**：亮青色 `(255, 210, 60)`
- **次要提示 / 狀態準備中（`IDLE`）**：琥珀黃 `(0, 200, 255)`
- **錯誤姿勢警告與違規肢段高亮**：警示紅 `(60, 60, 255)`
- **半透明 HUD 背景面板**：深灰黑 `(25, 25, 25)`，混合權重 `alpha = 0.65`

---

## 7. 參數集中管理總表（`config.py` 規劃）

所有可調參數於 `config.py` 統一維護，方便團隊微調與撰寫報告附錄：

| 類別 | 參數常數 | 預設值 | 說明 |
| :--- | :--- | :---: | :--- |
| **影像來源** | `DEFAULT_SOURCE` | `0` | 預設鏡頭索引（可由 `--source` 覆寫） |
| | `FRAME_TARGET_WIDTH` | `960` | 處理與顯示統一寬度（保持長寬比） |
| **MediaPipe** | `MP_MODEL_COMPLEXITY` | `1` | 0=極速、1=均衡（推薦）、2=高精準 |
| | `MP_MIN_DETECTION_CONF` | `0.5` | 人體初始偵測信心閾值 |
| | `MP_MIN_TRACKING_CONF` | `0.5` | 連續幀追蹤信心閾值 |
| **前處理** | `GAUSSIAN_KSIZE` / `GAUSSIAN_SIGMA_X` | `(5, 5)` / `0.0` | 高斯濾波核心與標準差 |
| | `CLAHE_CLIP_LIMIT` / `CLAHE_TILE_GRID_SIZE` | `2.5` / `(8, 8)` | LAB L 通道 CLAHE 參數 |
| **座標濾波** | `EMA_ALPHA` | `0.35` | EMA 平滑係數 $\alpha$ |
| | `MIN_LANDMARK_VISIBILITY` | `0.5` | 有效關節點最小可見度 |
| | `MAX_MISSING_FRAMES` | `15` | 連續失聯重置幀數上限 |
| **深蹲** | `SQUAT_STAND_ANGLE` / `SQUAT_BOTTOM_ANGLE` | `160.0` / `100.0` | 站立與底部膝角閾值（度） |
| | `SQUAT_TORSO_MAX_ANGLE` | `45.0` | 軀幹過度前傾警告閾值（度） |
| **二頭肌彎舉** | `CURL_EXTEND_ANGLE` / `CURL_FLEX_ANGLE` | `155.0` / `45.0` | 伸直與頂點肘角閾值（度） |
| | `CURL_UPPER_ARM_MAX_ANGLE` | `30.0` | 大臂晃動警告閾值（度） |

---

## 8. 驗證計畫與開發里程碑

### 8.1 單元測試驗證（`tests/`）
1. **幾何計算測試（`test_geometry.py`）**：驗證 $0^\circ$、$90^\circ$、$180^\circ$ 夾角精確度、零向量不拋出例外、`EMASmoother` 收斂與重置行為。
2. **前處理測試（`test_preprocessing.py`）**：驗證輸入/輸出維度與 `dtype` 一致、開關為 `False` 時輸出等同原圖、低亮度測試圖開啟 CLAHE 後亮度標準差提升。
3. **狀態機測試（`test_exercises.py`）**：以合成關鍵點角度序列模擬「完整深蹲 3 下 + 半程深蹲 1 下 + 前傾違規 1 下」及「完整彎舉 3 下 + 甩臂違規 1 下」，驗證計數正確且警告準確觸發。

### 8.2 期末報告對照實驗設計
使用同一段**低光源 / 逆光環境錄製的本地 `.mp4` 測試影片**，分別執行以下四組條件並匯出 CSV：
1. **Baseline（Raw）**：`Gaussian=OFF, CLAHE=OFF`
2. **Gaussian Only**：`Gaussian=ON, CLAHE=OFF`
3. **CLAHE Only**：`Gaussian=OFF, CLAHE=ON`
4. **Full Pipeline**：`Gaussian=ON, CLAHE=ON`

比較四組條件下的 **平均 FPS、前處理耗時、核心關節平均 Visibility Score、低信心幀比例與座標抖動度**，搭配 `S` 鍵擷取的 Split-View 畫面作為期末報告成果佐證。
