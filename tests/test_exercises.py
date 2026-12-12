"""深蹲與二頭肌彎舉狀態機及端到端輔助模組單元測試（test_exercises.py）。"""

import math
import tempfile
import unittest
from pathlib import Path

import numpy as np

from exercises.bicep_curl import (
    WARN_ELBOW_SWING,
    WARN_INCOMPLETE_CURL,
    WARN_LOW_VIS_CURL,
    BicepCurlAnalyzer,
)
from exercises.squat import (
    WARN_LOW_VIS_SQUAT,
    WARN_SHALLOW_SQUAT,
    WARN_TORSO_LEAN,
    SquatAnalyzer,
)
from utils.metrics_logger import MetricsLogger
from utils.pose_estimator import PoseEstimator
from utils.types import LandmarkPoint, LandmarksMap, PerformanceMetrics, PreprocessConfig
from utils.visualizer import HUDVisualizer


def make_squat_landmarks(
    knee_angle_deg: float,
    torso_lean_deg: float = 15.0,
    visibility: float = 0.95,
    side: str = "left",
) -> LandmarksMap:
    """依指定膝關節夾角與軀幹前傾角合成像素座標關節點字典。

    固定膝蓋於 (300, 350)、腳踝於正下方 (300, 470)（小腿向量指向正下方 90°）。
    髖部相對於膝蓋位於上方偏左，使 ∠Hip-Knee-Ankle 精確等於 knee_angle_deg。
    肩部相對於髖部以垂直向上偏右 torso_lean_deg 產生指定軀幹傾角。
    """
    kx, ky = 300.0, 350.0
    ax, ay = 300.0, 470.0  # 膝 -> 踝 向量為 (0, +120)

    thigh_len = 120.0
    rad_knee = math.radians(knee_angle_deg)
    # 令 膝 -> 髖 向量與 (0, +1) 夾角為 knee_angle_deg：(-sin(theta), cos(theta)) * L
    hx = kx - math.sin(rad_knee) * thigh_len
    hy = ky + math.cos(rad_knee) * thigh_len

    torso_len = 140.0
    rad_torso = math.radians(torso_lean_deg)
    # 髖 -> 肩 向量與垂直向上 (0, -1) 夾角為 torso_lean_deg
    sx = hx + math.sin(rad_torso) * torso_len
    sy = hy - math.cos(rad_torso) * torso_len

    ids = (11, 23, 25, 27) if side == "left" else (12, 24, 26, 28)
    other_ids = (12, 24, 26, 28) if side == "left" else (11, 23, 25, 27)

    lm: LandmarksMap = {
        ids[0]: LandmarkPoint(sx, sy, 0.0, visibility),
        ids[1]: LandmarkPoint(hx, hy, 0.0, visibility),
        ids[2]: LandmarkPoint(kx, ky, 0.0, visibility),
        ids[3]: LandmarkPoint(ax, ay, 0.0, visibility),
    }
    for oid in other_ids:
        lm[oid] = LandmarkPoint(100.0, 100.0, 0.0, 0.2)
    return lm


def make_curl_landmarks(
    elbow_angle_deg: float,
    upper_arm_angle_deg: float = 10.0,
    visibility: float = 0.95,
    side: str = "left",
) -> LandmarksMap:
    """依指定肘關節夾角與大臂擺動角（髖-肩-肘夾角）合成像素座標關節點字典。"""
    sx, sy = 300.0, 180.0
    hx, hy = 300.0, 340.0  # 肩 -> 髖 向量為正下方 (0, +160)

    upper_len = 110.0
    rad_ua = math.radians(upper_arm_angle_deg)
    # 肩 -> 肘 向量與 肩 -> 髖 (0, +1) 夾角為 upper_arm_angle_deg
    ex = sx + math.sin(rad_ua) * upper_len
    ey = sy + math.cos(rad_ua) * upper_len

    # 肘 -> 肩 單位向量角度
    vec_es_x, vec_es_y = sx - ex, sy - ey
    base_rad = math.atan2(vec_es_y, vec_es_x)
    forearm_len = 105.0
    wrist_rad = base_rad - math.radians(elbow_angle_deg)
    wx = ex + math.cos(wrist_rad) * forearm_len
    wy = ey + math.sin(wrist_rad) * forearm_len

    ids = (11, 13, 15, 23) if side == "left" else (12, 14, 16, 24)
    other_ids = (12, 14, 16, 24) if side == "left" else (11, 13, 15, 23)

    lm: LandmarksMap = {
        ids[0]: LandmarkPoint(sx, sy, 0.0, visibility),
        ids[1]: LandmarkPoint(ex, ey, 0.0, visibility),
        ids[2]: LandmarkPoint(wx, wy, 0.0, visibility),
        ids[3]: LandmarkPoint(hx, hy, 0.0, visibility),
    }
    for oid in other_ids:
        lm[oid] = LandmarkPoint(100.0, 100.0, 0.0, 0.2)
    return lm


class TestSquatStateMachine(unittest.TestCase):
    """模擬完整深蹲、半程深蹲與軀幹前傾違規序列。"""

    def test_three_valid_reps_shallow_squat_and_torso_lean(self) -> None:
        analyzer = SquatAnalyzer(side_mode="auto")

        # 初始站立就位：IDLE -> UP（連續 3 幀 >= 160°）
        for _ in range(3):
            fb = analyzer.update(make_squat_landmarks(172.0, torso_lean_deg=10.0))
        self.assertEqual(fb.stage, "UP")
        self.assertEqual(fb.rep_count, 0)

        # 模擬 3 下標準完整深蹲（170° -> 90° 連續 3 幀 -> 170° 連續 3 幀）
        for expected_rep in range(1, 4):
            for _ in range(3):
                fb = analyzer.update(make_squat_landmarks(92.0, torso_lean_deg=25.0))
            self.assertEqual(fb.stage, "DOWN")
            self.assertTrue(fb.is_form_valid)

            for _ in range(3):
                fb = analyzer.update(make_squat_landmarks(170.0, torso_lean_deg=10.0))
            self.assertEqual(fb.stage, "UP")
            self.assertEqual(fb.rep_count, expected_rep)

        # 模擬 1 下半程深蹲（僅蹲至 120°，未達 100° 即站回 165°）：不應計數且觸發 Squat Deeper!
        for _ in range(3):
            fb = analyzer.update(make_squat_landmarks(120.0, torso_lean_deg=20.0))
        self.assertEqual(fb.stage, "UP")
        fb = analyzer.update(make_squat_landmarks(165.0, torso_lean_deg=10.0))
        self.assertEqual(fb.rep_count, 3)
        self.assertIn(WARN_SHALLOW_SQUAT, fb.warnings)
        self.assertFalse(fb.is_form_valid)

        # 模擬軀幹過度前傾（torso_lean = 55° > 45° 連續 3 幀）：觸發 Keep Chest Up! 並標紅軀幹
        for _ in range(3):
            fb = analyzer.update(make_squat_landmarks(95.0, torso_lean_deg=55.0))
        self.assertIn(WARN_TORSO_LEAN, fb.warnings)
        self.assertFalse(fb.is_form_valid)
        self.assertIn((11, 23), fb.fault_segments)

    def test_low_visibility_pauses_and_resets_after_timeout(self) -> None:
        analyzer = SquatAnalyzer(side_mode="left")
        for _ in range(3):
            analyzer.update(make_squat_landmarks(170.0))
        self.assertEqual(analyzer.stage, "UP")

        # 連續 16 幀低可見度應觸發警告並自動重置回 IDLE
        for _ in range(16):
            fb = analyzer.update(make_squat_landmarks(90.0, visibility=0.2))
        self.assertIn(WARN_LOW_VIS_SQUAT, fb.warnings)
        self.assertEqual(fb.stage, "IDLE")
        self.assertEqual(fb.rep_count, 0)


class TestBicepCurlStateMachine(unittest.TestCase):
    """模擬完整二頭肌彎舉、半程彎舉與大臂晃動借力序列。"""

    def test_three_valid_curls_incomplete_rep_and_elbow_swing(self) -> None:
        analyzer = BicepCurlAnalyzer(side_mode="auto", count_on_peak=False)

        # 初始手臂自然伸直：IDLE -> DOWN（連續 3 幀 >= 155°）
        for _ in range(3):
            fb = analyzer.update(make_curl_landmarks(165.0, upper_arm_angle_deg=8.0))
        self.assertEqual(fb.stage, "DOWN")
        self.assertEqual(fb.rep_count, 0)

        # 模擬 3 下標準彎舉（彎舉至 <= 45° 進入 UP -> 控制下放至 >= 155° 回到 DOWN 計數 +1）
        for expected_rep in range(1, 4):
            for _ in range(3):
                fb = analyzer.update(make_curl_landmarks(38.0, upper_arm_angle_deg=12.0))
            self.assertEqual(fb.stage, "UP")
            self.assertTrue(fb.is_form_valid)

            for _ in range(3):
                fb = analyzer.update(make_curl_landmarks(162.0, upper_arm_angle_deg=8.0))
            self.assertEqual(fb.stage, "DOWN")
            self.assertEqual(fb.rep_count, expected_rep)

        # 模擬 1 下半程彎舉（僅彎至 90°，未達 45° 即下放回 155°）：不計數且觸發 Curl Higher!
        for _ in range(2):
            analyzer.update(make_curl_landmarks(90.0, upper_arm_angle_deg=10.0))
        fb = analyzer.update(make_curl_landmarks(155.0, upper_arm_angle_deg=10.0))
        self.assertEqual(fb.rep_count, 3)
        self.assertIn(WARN_INCOMPLETE_CURL, fb.warnings)
        self.assertFalse(fb.is_form_valid)

        # 模擬甩臂借力（大臂夾角 42° > 30° 連續 3 幀）：觸發 Keep Elbow Fixed! 並標紅肩-肘連線
        for _ in range(3):
            fb = analyzer.update(make_curl_landmarks(40.0, upper_arm_angle_deg=42.0))
        self.assertIn(WARN_ELBOW_SWING, fb.warnings)
        self.assertFalse(fb.is_form_valid)
        self.assertIn((11, 13), fb.fault_segments)

        # 低可見度警告檢查
        fb_low = analyzer.update(make_curl_landmarks(40.0, visibility=0.1))
        self.assertIn(WARN_LOW_VIS_CURL, fb_low.warnings)


class TestVisualizerAndLoggerIntegration(unittest.TestCase):
    """驗證 HUD 視覺化渲染與 CSV 實驗記錄器整合無誤。"""

    def test_hud_render_and_csv_logging(self) -> None:
        frame = np.zeros((540, 960, 3), dtype=np.uint8)
        landmarks = make_squat_landmarks(95.0, torso_lean_deg=50.0)
        analyzer = SquatAnalyzer()
        for _ in range(3):
            feedback = analyzer.update(landmarks)

        pre_cfg = PreprocessConfig(enable_gaussian=True, enable_clahe=True)
        metrics = PerformanceMetrics(
            fps=29.5,
            preprocess_ms=2.4,
            inference_ms=18.2,
            total_ms=22.0,
            core_visibility=0.95,
            all_visibility=0.88,
            jitter_px=1.2,
            is_logging=True,
        )

        visualizer = HUDVisualizer(use_chinese=False)
        rendered = visualizer.render(frame, landmarks, feedback, metrics, pre_cfg)
        self.assertEqual(rendered.shape, frame.shape)
        self.assertGreater(int(rendered.sum()), 0)

        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp_path = Path(tmp_dir)
            logger = MetricsLogger(logs_dir=tmp_path / "logs", snapshots_dir=tmp_path / "snaps")
            csv_path = logger.start_session("Squat", pre_cfg)
            self.assertTrue(Path(csv_path).is_file())

            logger.log_frame(1, feedback, metrics, pre_cfg)
            summary = logger.stop_session()
            self.assertEqual(summary["total_frames"], 1.0)
            self.assertAlmostEqual(summary["avg_core_visibility"], 0.95)

            snap_prefix = logger.save_snapshot(frame, frame, rendered, tag="Squat_G+C")
            self.assertTrue(Path(f"{snap_prefix}_3_hud.png").is_file())

        # 驗證正規化關節點至像素尺度之轉換精確度（消除 16:9 比例壓縮失真）
        class _DummyLM:
            def __init__(self, x: float, y: float, z: float, visibility: float) -> None:
                self.x = x
                self.y = y
                self.z = z
                self.visibility = visibility

        converted = PoseEstimator._convert_landmarks([_DummyLM(0.5, 0.25, -0.1, 0.9)], 960, 540)
        self.assertAlmostEqual(converted[0].x, 480.0)
        self.assertAlmostEqual(converted[0].y, 135.0)
        self.assertAlmostEqual(converted[0].visibility, 0.9)


if __name__ == "__main__":
    unittest.main()
