"""幾何運算與 EMA 座標平滑濾波單元測試（test_geometry.py）。"""

import math
import unittest

from utils.geometry import EMASmoother, calculate_angle, calculate_vertical_angle
from utils.types import LandmarkPoint


class TestGeometryFunctions(unittest.TestCase):
    """驗證三點向量夾角與相對垂直軸傾角計算精確度。"""

    def test_calculate_angle_standard_degrees(self) -> None:
        # 0 度：兩向量完全同向
        self.assertAlmostEqual(calculate_angle((10.0, 0.0), (0.0, 0.0), (20.0, 0.0)), 0.0, places=5)
        # 90 度：直角
        self.assertAlmostEqual(calculate_angle((0.0, 10.0), (0.0, 0.0), (10.0, 0.0)), 90.0, places=5)
        # 180 度：直線展開
        self.assertAlmostEqual(calculate_angle((-10.0, 0.0), (0.0, 0.0), (10.0, 0.0)), 180.0, places=5)
        # 45 度：對角線
        self.assertAlmostEqual(calculate_angle((10.0, 0.0), (0.0, 0.0), (10.0, 10.0)), 45.0, places=4)

    def test_calculate_angle_zero_vector_safe(self) -> None:
        # 重合點（零向量）不應拋出除以零例外，且回傳值不是 NaN
        angle = calculate_angle((50.0, 50.0), (50.0, 50.0), (100.0, 100.0))
        self.assertFalse(math.isnan(angle))
        self.assertTrue(0.0 <= angle <= 180.0)

    def test_calculate_vertical_angle(self) -> None:
        # OpenCV 影像座標系 Y 軸向下：髖 (100, 300) 指向肩 (100, 100) 為正上方 -> 0 度
        self.assertAlmostEqual(
            calculate_vertical_angle((100.0, 300.0), (100.0, 100.0), upward=True),
            0.0,
            places=5,
        )
        # 前傾 45 度：肩 (200, 200)、髖 (100, 300) -> dx=100, dy=-100
        self.assertAlmostEqual(
            calculate_vertical_angle((100.0, 300.0), (200.0, 200.0), upward=True),
            45.0,
            places=4,
        )
        # 垂直向下（大臂自然下垂）：肩 (100, 100) 指向肘 (100, 250) -> 0 度
        self.assertAlmostEqual(
            calculate_vertical_angle((100.0, 100.0), (100.0, 250.0), upward=False),
            0.0,
            places=5,
        )


class TestEMASmoother(unittest.TestCase):
    """驗證 EMA 濾波器之初始化、收斂、低可見度保護與失聯重置行為。"""

    def test_first_frame_initialization_and_convergence(self) -> None:
        smoother = EMASmoother(alpha=0.5, min_visibility=0.5, max_missing_frames=5)

        # 首幀應直接等於觀測值，無滯後且抖動為 0
        out0, jitter0 = smoother.update({11: LandmarkPoint(100.0, 200.0, 0.0, 0.9)})
        self.assertIsNotNone(out0)
        assert out0 is not None
        self.assertAlmostEqual(out0[11].x, 100.0)
        self.assertAlmostEqual(jitter0, 0.0)

        # 第二幀移動至 x=200，alpha=0.5 -> 預期平滑至 150
        out1, jitter1 = smoother.update({11: LandmarkPoint(200.0, 200.0, 0.0, 0.9)})
        assert out1 is not None
        self.assertAlmostEqual(out1[11].x, 150.0)
        self.assertAlmostEqual(jitter1, 50.0)

        # 持續輸入 x=200 應逐步收斂至 200
        for _ in range(20):
            out1, _ = smoother.update({11: LandmarkPoint(200.0, 200.0, 0.0, 0.9)})
        assert out1 is not None
        self.assertAlmostEqual(out1[11].x, 200.0, places=3)

    def test_low_visibility_protection_and_missing_reset(self) -> None:
        smoother = EMASmoother(alpha=0.4, min_visibility=0.5, max_missing_frames=3)
        smoother.update({25: LandmarkPoint(120.0, 300.0, 0.0, 0.95)})

        # 低信心噪點（visibility = 0.2 < 0.5）：座標應維持 120.0，但保留 visibility=0.2 供狀態機辨識
        protected, _ = smoother.update({25: LandmarkPoint(999.0, 999.0, 0.0, 0.2)})
        assert protected is not None
        self.assertAlmostEqual(protected[25].x, 120.0)
        self.assertAlmostEqual(protected[25].visibility, 0.2)

        # 連續 3 幀未偵測到人體後應自動重置歷史，重新入鏡時不再被舊座標拖影拉扯
        for _ in range(3):
            res, _ = smoother.update(None)
            self.assertIsNone(res)

        reentry, _ = smoother.update({25: LandmarkPoint(500.0, 400.0, 0.0, 0.95)})
        assert reentry is not None
        self.assertAlmostEqual(reentry[25].x, 500.0)


if __name__ == "__main__":
    unittest.main()
