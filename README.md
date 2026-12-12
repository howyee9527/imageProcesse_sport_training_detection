# AI 居家健身教練（影像處理導論期末專題）

結合**傳統數位影像處理演算法（Gaussian Blur 降噪 + LAB 色彩空間 CLAHE 對比度增強）**與**輕量級人體姿態估測模型（MediaPipe Pose）**，打造可在一般筆電 CPU 上即時運作的居家健身動作計數與姿勢糾正系統，並內建消融實驗（Ablation Study）即時開關、左右分割對比視圖（Split-View）與量化指標 CSV 匯出機制。

---

## 核心特色

1. **傳統影像前處理管線與即時對比**
   - 針對室內低光源、逆光與高 ISO 雜訊場景，採用 **「先高斯濾波降噪 → 再於 LAB 色彩空間針對亮度通道（L）套用 CLAHE 自適應直方圖等化」** 的管線順序，在提升暗部肢體輪廓對比的同時避免放大雜訊或造成色偏。
   - 支援執行期單鍵獨立切換 Gaussian Blur、CLAHE、一鍵全開/全關，以及 **左半原圖（RAW）/ 右半前處理（PREPROCESSED）同框對比模式**。
2. **幾何運算與指數移動平均（EMA）平滑濾波**
   - 將正規化座標轉換至真實影像像素尺度後計算 2D 向量夾角，消除 16:9 畫面長寬比造成的角度失真。
   - 以 EMA 濾波器抑制關節點高頻微幅抖動，並具備低可見度保護與連續失聯自動重置機制。
3. **雙健身動作狀態機與即時姿勢糾正**
   - **深蹲（Squat）**：追蹤膝關節夾角與軀幹相對垂直軸前傾角，自動偵測**半程深蹲（`Squat Deeper!`）**與**軀幹過度前傾（`Keep Chest Up!`）**，並即時標紅違規肢段。
   - **二頭肌彎舉（Bicep Curl）**：追蹤肘關節夾角與大臂穩定度（髖—肩—肘夾角），自動偵測**收縮高度不足（`Curl Higher!`）**與**大臂晃動借力（`Keep Elbow Fixed!`）**。
4. **期末報告實驗指標匯出**
   - 一鍵成組儲存 `Raw / Preprocessed / HUD` 實驗對比截圖（`.png`）與逐幀量化數據（`.csv`），自動統計平均 FPS、前處理耗時、核心關節 Visibility Score、低信心幀比例與關節位移抖動度。

---

## 專案目錄結構

```text
imageProcesse_sport_training_detection-main/
├── AGENTS.md                   # 專案開發與語言規範
├── SDD.md                      # 系統規格開發書（Software Design Document）
├── README.md                   # 專案說明、安裝與操作指南
├── requirements.txt            # Python 相依套件清單
├── config.py                   # 全域參數集中管理（前處理、EMA、動作角度閾值、HUD 色彩）
├── main.py                     # 主程式入口（CLI 解析、主迴圈與快捷鍵分發）
├── utils/
│   ├── types.py                # 跨模組共用 Dataclasses 型別合約
│   ├── video_source.py         # 影像來源抽象層（Webcam / IP Webcam URL / .mp4 循環播放）
│   ├── preprocessing.py        # 影像前處理模組（Gaussian Blur、LAB-CLAHE、Split-View）
│   ├── geometry.py             # 2D 向量夾角、垂直軸傾角與 EMA 座標平滑濾波器
│   ├── visualizer.py           # OpenCV 半透明 HUD 面板、骨架渲染與選配中文支援
│   └── metrics_logger.py       # 即時 FPS、Visibility 統計、CSV 記錄與實驗截圖
├── exercises/
│   ├── base.py                 # 動作狀態機抽象基底類別（含身體側邊自動選擇與遲滯防抖）
│   ├── squat.py                # 深蹲幾何判定、狀態機與錯誤糾正
│   └── bicep_curl.py           # 二頭肌彎舉幾何判定、狀態機與錯誤糾正
├── assets/                     # 本地測試影片放置目錄
├── outputs/                    # 執行期輸出目錄（自動建立，已加入 .gitignore）
│   ├── snapshots/              # 快捷鍵 S 儲存之實驗對比截圖
│   └── logs/                   # 快捷鍵 L 匯出之實驗量化數據 CSV
└── tests/                      # 單元測試（幾何、前處理、動作狀態機）
```

---

## 環境需求與安裝

- **Python 版本**：建議 **Python 3.10 ~ 3.12**（需支援 `mediapipe` 之 `mp.solutions.pose`）

```powershell
# 1. 建立並啟用虛擬環境（建議）
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. 安裝相依套件
pip install -r requirements.txt
```

---

## 啟動與影像來源設定

### 1. 使用筆電內建攝影機或手機虛擬 Webcam（DroidCam / Camo / Iriun）
```powershell
# 預設開啟攝影機索引 0（深蹲模式）
python main.py

# 指定虛擬攝影機索引 1，並以二頭肌彎舉模式啟動
python main.py --source 1 --exercise curl
```

### 2. 使用手機 IP Webcam 即時網路串流
```powershell
python main.py --source http://192.168.1.100:8080/video
```

### 3. 使用本地 `.mp4` 測試影片（支援自動循環播放與單幀暫停對比）
```powershell
# 開啟分割對比視圖（左半原圖 / 右半前處理）播放測試影片
python main.py --source assets/sample_squat.mp4 --split-view

# 選配：若需於畫面顯示繁體中文 HUD 面板與中文警告（需系統具備微軟正黑體與 Pillow）
python main.py --source assets/sample_squat.mp4 --chinese-ui
```
> **註**：OpenCV 原生 `cv2.putText` 僅支援 ASCII 字元（直接繪製中文會出現 `???` 亂碼），因此系統預設採用英文 HUD 標籤以確保最高即時效能（FPS）；可加上 `--chinese-ui` 切換為 Pillow 繁體中文渲染。

---

## 視窗互動快捷鍵一覽

| 快捷鍵 | 功能說明 | 實驗 / 展示用途 |
| :---: | :--- | :--- |
| **`1`** | 切換至 **深蹲（Squat）** | 自動重置計數與濾波器，保留當前前處理開關設定 |
| **`2`** | 切換至 **二頭肌彎舉（Bicep Curl）** | 自動重置計數與濾波器，保留當前前處理開關設定 |
| **`P`** | **一鍵開關全部前處理** | 快速切換 `Gaussian + CLAHE` 全開與 `RAW` 全關 |
| **`C`** | 獨立開關 **LAB-CLAHE 對比度增強** | 消融實驗：單獨評估局部亮度對比增強效果 |
| **`G`** | 獨立開關 **高斯濾波降噪** | 消融實驗：單獨評估高頻雜訊抑制效果 |
| **`V`** | 切換 **左右分割對比視圖（Split-View）** | 同框呈現左半 `RAW` 與右半 `PREPROCESSED` |
| **`Space`** | **暫停 / 繼續播放** | 凍結當前影片幀，可搭配 `P / C / G / V` 觀察同一幀前處理差異 |
| **`S`** | **儲存實驗對比截圖** | 成組輸出 `1_raw.png`、`2_preprocessed.png`、`3_hud.png` 至 `outputs/snapshots/` |
| **`L`** | **開始 / 停止 CSV 數據記錄** | 匯出逐幀數據至 `outputs/logs/`，停止時於終端機印出實驗統計摘要表 |
| **`R`** | **重置動作計數與狀態** | 將次數歸零並把狀態機回復至 `IDLE` |
| **`Q` / `ESC`** | **安全結束程式** | 自動儲存未關閉之 CSV 記錄並釋放攝影機與視窗資源 |

---

## 執行單元測試

```powershell
# 使用 pytest 執行完整測試套件
pytest -v

# 或使用 Python 內建 unittest 執行
python -m unittest discover -s tests -v
```
