# 專案規範：AI 居家健身教練（影像處理導論期末專題）
- **語言規範：** 一律使用繁體中文回覆，程式碼註解與畫面提示文字也使用繁體中文（OpenCV 畫面若需渲染中文請留意字型編碼或暫用英文標籤避免亂碼，並註明原因）。
- **技術棧：** Python 3.10+、OpenCV (`opencv-python`)、MediaPipe (`mediapipe`)、NumPy。
- **模組化架構：**
  - `utils/preprocessing.py`：放置影像前處理演算法（如 CLAHE 對比度增強、高斯濾波降噪），需支援即時開關對比，方便期末報告截圖與數據比較。
  - `utils/geometry.py`：放置向量夾角計算、關節座標平滑濾波（EMA 或移動平均）。
  - `exercises/`：將不同健身動作的狀態機（State Machine）與姿勢糾正邏輯分開（例如 `squat.py` 與 `bicep_curl.py`）。
- **開發原則：** 保持程式碼簡潔、高可讀性，關鍵參數（如角度閾值、濾波係數）集中管理以便調整。
