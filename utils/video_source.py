"""影像來源抽象層（VideoSource）。

統一封裝本機/虛擬攝影機（裝置索引）、手機 IP Webcam 串流（HTTP/RTSP URL）
與本地測試影片（.mp4 等），提供等比例縮放與測試影片自動循環播放功能。
"""

from pathlib import Path
from typing import Optional, Tuple

import cv2
import numpy as np

import config


class VideoSource:
    """統一管理攝影機、網路串流與本地影片檔案之影像擷取器。"""

    def __init__(
        self,
        source: int | str = config.DEFAULT_SOURCE,
        target_width: int = config.FRAME_TARGET_WIDTH,
        loop_video: bool = True,
    ) -> None:
        self.raw_source = source
        self.parsed_source: int | str = self._parse_source(source)
        self.target_width = target_width
        self.loop_video = loop_video

        self._is_file: bool = self._detect_is_video_file(self.parsed_source)
        self._is_stream: bool = self._detect_is_network_stream(self.parsed_source)
        self.cap: Optional[cv2.VideoCapture] = None
        self._open_capture()

    @staticmethod
    def _parse_source(source: int | str) -> int | str:
        """將純數字字串（如 CLI 傳入的 '0' 或 '1'）自動轉換為整數攝影機索引。"""
        if isinstance(source, int):
            return source
        stripped = source.strip()
        if stripped.isdigit():
            return int(stripped)
        return stripped

    @staticmethod
    def _detect_is_network_stream(source: int | str) -> bool:
        """判斷來源是否為網路即時串流 URL（如手機 IP Webcam）。"""
        if not isinstance(source, str):
            return False
        lower = source.lower()
        return lower.startswith(("http://", "https://", "rtsp://", "rtmp://"))

    @classmethod
    def _detect_is_video_file(cls, source: int | str) -> bool:
        """判斷來源是否為本地測試影片檔案。"""
        if not isinstance(source, str) or cls._detect_is_network_stream(source):
            return False
        return Path(source).is_file()

    def _open_capture(self) -> None:
        """初始化 OpenCV VideoCapture 並依據來源類型調整緩衝區。"""
        if self.cap is not None:
            self.cap.release()

        self.cap = cv2.VideoCapture(self.parsed_source)
        if not self.cap.isOpened():
            raise RuntimeError(
                f"無法開啟影像來源：{self.raw_source!r}。"
                "請確認攝影機索引、IP Webcam 網址或影片檔案路徑是否正確。"
            )

        # 即時攝影機與網路串流縮小緩衝區，避免累積舊幀造成畫面延遲
        if not self._is_file:
            self.cap.set(cv2.CAP_PROP_BUFFERSIZE, config.STREAM_BUFFER_SIZE)

    def read(self) -> Tuple[bool, Optional[np.ndarray]]:
        """讀取並等比例縮放下一幀 BGR 影像。

        若來源為本地影片且 loop_video=True，播放完畢時將自動回到首幀循環播放，
        方便在相同影片序列上切換前處理進行嚴格對照實驗。
        """
        if self.cap is None or not self.cap.isOpened():
            return False, None

        ret, frame = self.cap.read()

        # 本地影片播畢自動循環處理
        if not ret and self._is_file and self.loop_video:
            self.cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ret, frame = self.cap.read()
            if not ret:
                # 部分編碼器不支援直接 seek 回第 0 幀，改以重新開啟檔案確保穩定循環
                self._open_capture()
                ret, frame = self.cap.read()

        if not ret or frame is None:
            return False, None

        frame = self._resize_keep_aspect(frame)
        return True, frame

    def _resize_keep_aspect(self, frame: np.ndarray) -> np.ndarray:
        """將影像等比例縮放至目標寬度（預設 960px），確保骨架幾何比例不失真。"""
        if self.target_width <= 0:
            return frame

        height, width = frame.shape[:2]
        if width == self.target_width or width == 0:
            return frame

        scale = self.target_width / float(width)
        target_height = max(1, int(round(height * scale)))
        interpolation = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_LINEAR
        return cv2.resize(frame, (self.target_width, target_height), interpolation=interpolation)

    def is_video_file(self) -> bool:
        """回傳當前影像來源是否為本地影片檔案。"""
        return self._is_file

    def release(self) -> None:
        """安全釋放 VideoCapture 資源。"""
        if self.cap is not None:
            self.cap.release()
            self.cap = None
