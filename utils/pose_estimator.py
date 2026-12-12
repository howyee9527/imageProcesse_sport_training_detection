"""MediaPipe 人體姿態估測封裝層（PoseEstimator）。

優先呼叫 SDD 規範之 `mp.solutions.pose.Pose`（Python 3.10 ~ 3.12 預設路徑）；
若偵測到使用者環境為 Python 3.13+ 新版 MediaPipe（僅提供 `mp.tasks.vision.PoseLandmarker`），
則自動無縫切換至 MediaPipe Tasks Vision 後端並按需下載官方輕量模型檔，確保跨版本開箱即用。
"""

import time
import urllib.request
from pathlib import Path
from typing import Dict, Optional

import cv2
import numpy as np

import config
from utils.types import LandmarkPoint, LandmarksMap

# 官方 MediaPipe Pose Landmarker 模型網址（對應 model_complexity 0=lite, 1=full, 2=heavy）
TASK_MODELS: Dict[int, tuple[str, str]] = {
    0: (
        "pose_landmarker_lite.task",
        "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
    ),
    1: (
        "pose_landmarker_full.task",
        "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task",
    ),
    2: (
        "pose_landmarker_heavy.task",
        "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task",
    ),
}


class PoseEstimator:
    """統一封裝 MediaPipe Pose 推論並輸出影像像素尺度之 33 關節點字典。"""

    def __init__(
        self,
        model_complexity: int = config.MP_MODEL_COMPLEXITY,
        min_detection_conf: float = config.MP_MIN_DETECTION_CONF,
        min_tracking_conf: float = config.MP_MIN_TRACKING_CONF,
    ) -> None:
        try:
            import mediapipe as mp
        except ImportError as exc:
            raise RuntimeError(
                "找不到 mediapipe 套件，請先執行：pip install -r requirements.txt"
            ) from exc

        self._mp = mp
        self._backend_type: str = ""
        self._solutions_pose = None
        self._tasks_landmarker = None
        self._last_timestamp_ms: int = 0

        if hasattr(mp, "solutions") and hasattr(mp.solutions, "pose"):
            self._backend_type = "solutions"
            self._solutions_pose = mp.solutions.pose.Pose(
                static_image_mode=False,
                model_complexity=model_complexity,
                smooth_landmarks=True,
                enable_segmentation=False,
                min_detection_confidence=min_detection_conf,
                min_tracking_confidence=min_tracking_conf,
            )
        elif hasattr(mp, "tasks") and hasattr(mp.tasks, "vision"):
            self._backend_type = "tasks"
            model_path = self._ensure_task_model(model_complexity)
            BaseOptions = mp.tasks.BaseOptions
            PoseLandmarker = mp.tasks.vision.PoseLandmarker
            PoseLandmarkerOptions = mp.tasks.vision.PoseLandmarkerOptions
            RunningMode = mp.tasks.vision.RunningMode

            options = PoseLandmarkerOptions(
                base_options=BaseOptions(model_asset_path=str(model_path)),
                running_mode=RunningMode.VIDEO,
                num_poses=1,
                min_pose_detection_confidence=min_detection_conf,
                min_pose_presence_confidence=min_detection_conf,
                min_tracking_confidence=min_tracking_conf,
            )
            self._tasks_landmarker = PoseLandmarker.create_from_options(options)
        else:
            raise RuntimeError(
                "無法自目前的 mediapipe 套件中找到 solutions.pose 或 tasks.vision API。"
            )

    @staticmethod
    def _ensure_task_model(complexity: int) -> Path:
        """確保 MediaPipe Tasks 模型檔存在於 assets/ 目錄；若缺失則自動下載。"""
        filename, url = TASK_MODELS.get(complexity, TASK_MODELS[1])
        config.ASSETS_DIR.mkdir(parents=True, exist_ok=True)
        target_path = config.ASSETS_DIR / filename

        if target_path.is_file() and target_path.stat().st_size > 0:
            return target_path

        print(f"[初始化] 偵測到新版 MediaPipe Tasks 環境，正在下載官方姿態模型 {filename} ...")
        try:
            urllib.request.urlretrieve(url, str(target_path))
            print(f"[初始化] 模型已儲存至：{target_path}")
        except Exception as exc:
            if target_path.exists():
                target_path.unlink(missing_ok=True)
            raise RuntimeError(
                f"自動下載 MediaPipe 姿態模型失敗：{exc}\n"
                f"請確認網路連線，或手動下載 {url} 並放置於 {target_path}"
            ) from exc

        return target_path

    def infer(self, bgr_frame: np.ndarray) -> Optional[LandmarksMap]:
        """對輸入 BGR 影像執行人體姿態推論，回傳像素座標關節點字典（無偵測結果時回傳 None）。"""
        height, width = bgr_frame.shape[:2]
        rgb_frame = cv2.cvtColor(bgr_frame, cv2.COLOR_BGR2RGB)

        if self._backend_type == "solutions" and self._solutions_pose is not None:
            rgb_frame.flags.writeable = False
            results = self._solutions_pose.process(rgb_frame)
            if results is None or results.pose_landmarks is None:
                return None
            return self._convert_landmarks(results.pose_landmarks.landmark, width, height)

        if self._backend_type == "tasks" and self._tasks_landmarker is not None:
            rgb_contiguous = np.ascontiguousarray(rgb_frame)
            mp_image = self._mp.Image(
                image_format=self._mp.ImageFormat.SRGB,
                data=rgb_contiguous,
            )
            now_ms = int(time.monotonic() * 1000)
            if now_ms <= self._last_timestamp_ms:
                now_ms = self._last_timestamp_ms + 1
            self._last_timestamp_ms = now_ms

            result = self._tasks_landmarker.detect_for_video(mp_image, now_ms)
            if not result or not result.pose_landmarks:
                return None
            return self._convert_landmarks(result.pose_landmarks[0], width, height)

        return None

    @staticmethod
    def _convert_landmarks(raw_list, width: int, height: int) -> LandmarksMap:
        """將正規化 33 關節點序列轉為影像像素座標字典。"""
        landmarks: LandmarksMap = {}
        for idx, lm in enumerate(raw_list):
            vis = getattr(lm, "visibility", None)
            vis_val = float(vis) if vis is not None else 1.0
            landmarks[idx] = LandmarkPoint(
                x=float(lm.x) * width,
                y=float(lm.y) * height,
                z=float(lm.z) * width,
                visibility=vis_val,
            )
        return landmarks

    def close(self) -> None:
        """釋放 MediaPipe 模型資源。"""
        if self._solutions_pose is not None:
            self._solutions_pose.close()
            self._solutions_pose = None
        if self._tasks_landmarker is not None:
            self._tasks_landmarker.close()
            self._tasks_landmarker = None
