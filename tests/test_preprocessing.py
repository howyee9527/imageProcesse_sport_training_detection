"""影像前處理演算法與對比視圖單元測試（test_preprocessing.py）。"""

import unittest

import cv2
import numpy as np

from utils.preprocessing import ImagePreprocessor, apply_clahe, apply_gaussian_blur
from utils.types import PreprocessConfig


class TestImagePreprocessing(unittest.TestCase):
    """驗證高斯濾波、LAB-CLAHE 管線與即時開關行為。"""

    def setUp(self) -> None:
        # 建立低亮度且含局部明暗結構之合成 BGR 測試圖 (240 x 320 x 3)
        rng = np.random.default_rng(seed=42)
        base = np.zeros((240, 320, 3), dtype=np.uint8)
        base[40:200, 80:240] = 35
        base[80:160, 120:200] = 65
        noise = rng.integers(0, 18, size=base.shape, dtype=np.uint8)
        self.dark_noisy_frame = cv2.add(base, noise)

    def test_disabled_preprocessing_returns_exact_copy(self) -> None:
        cfg = PreprocessConfig(enable_gaussian=False, enable_clahe=False)
        pre = ImagePreprocessor(cfg)
        out, elapsed_ms = pre.process(self.dark_noisy_frame)

        self.assertEqual(elapsed_ms, 0.0)
        self.assertEqual(out.shape, self.dark_noisy_frame.shape)
        self.assertEqual(out.dtype, np.uint8)
        self.assertIsNot(out, self.dark_noisy_frame)
        np.testing.assert_array_equal(out, self.dark_noisy_frame)

    def test_clahe_enhances_low_light_contrast(self) -> None:
        enhanced = apply_clahe(self.dark_noisy_frame, clip_limit=2.5, tile_grid_size=(8, 8))
        self.assertEqual(enhanced.shape, self.dark_noisy_frame.shape)
        self.assertEqual(enhanced.dtype, np.uint8)

        raw_gray_std = float(cv2.cvtColor(self.dark_noisy_frame, cv2.COLOR_BGR2GRAY).std())
        enh_gray_std = float(cv2.cvtColor(enhanced, cv2.COLOR_BGR2GRAY).std())
        self.assertGreater(enh_gray_std, raw_gray_std)

    def test_gaussian_blur_reduces_high_frequency_variance(self) -> None:
        blurred = apply_gaussian_blur(self.dark_noisy_frame, ksize=(5, 5), sigma_x=0.0)
        raw_lap_var = float(cv2.Laplacian(self.dark_noisy_frame, cv2.CV_64F).var())
        blur_lap_var = float(cv2.Laplacian(blurred, cv2.CV_64F).var())
        self.assertLess(blur_lap_var, raw_lap_var)

    def test_toggles_and_split_view(self) -> None:
        pre = ImagePreprocessor(PreprocessConfig(enable_gaussian=True, enable_clahe=True))
        proc, elapsed_ms = pre.process(self.dark_noisy_frame)
        self.assertGreaterEqual(elapsed_ms, 0.0)

        # 合成左右對比視圖維度應與原圖一致
        split = pre.compose_split_view(self.dark_noisy_frame, proc)
        self.assertEqual(split.shape, self.dark_noisy_frame.shape)

        # 驗證總開關與單獨開關切換邏輯
        self.assertFalse(pre.toggle_all())
        self.assertEqual(pre.describe_mode(), "OFF")
        self.assertTrue(pre.toggle_clahe())
        self.assertEqual(pre.describe_mode(), "C")
        self.assertTrue(pre.toggle_gaussian())
        self.assertEqual(pre.describe_mode(), "G+C")
        self.assertTrue(pre.toggle_split_view())


if __name__ == "__main__":
    unittest.main()
