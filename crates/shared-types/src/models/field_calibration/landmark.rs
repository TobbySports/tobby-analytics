use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Las 32 referencias semanticas verificadas del dataset de cancha.
///
/// El discriminante es parte del contrato entre COCO, los modelos ONNX, Rust
/// y la interfaz. Sigue exactamente la numeracion `01`..`32` del dataset; no se
/// debe reordenar. Un modelo diferente tiene que declarar su relacion de
/// canales en el manifiesto, no cambiar estos indices.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
#[repr(u8)]
pub enum FootballLandmark {
    TopLeftCorner = 0,
    LeftPenaltyAreaGoalLineTop = 1,
    LeftGoalAreaGoalLineTop = 2,
    LeftGoalAreaGoalLineBottom = 3,
    LeftPenaltyAreaGoalLineBottom = 4,
    BottomLeftCorner = 5,
    LeftGoalAreaFrontTop = 6,
    LeftGoalAreaFrontBottom = 7,
    LeftPenaltySpot = 8,
    LeftPenaltyAreaFrontTop = 9,
    LeftPenaltyArcTop = 10,
    LeftPenaltyArcBottom = 11,
    LeftPenaltyAreaFrontBottom = 12,
    CenterCircleLeft = 13,
    HalfwayTop = 14,
    CenterCircleTop = 15,
    CenterCircleBottom = 16,
    HalfwayBottom = 17,
    CenterCircleRight = 18,
    RightPenaltyAreaFrontTop = 19,
    RightPenaltyArcTop = 20,
    RightPenaltyArcBottom = 21,
    RightPenaltyAreaFrontBottom = 22,
    RightPenaltySpot = 23,
    RightGoalAreaFrontTop = 24,
    RightGoalAreaFrontBottom = 25,
    TopRightCorner = 26,
    RightPenaltyAreaGoalLineTop = 27,
    RightGoalAreaGoalLineTop = 28,
    RightGoalAreaGoalLineBottom = 29,
    RightPenaltyAreaGoalLineBottom = 30,
    BottomRightCorner = 31,
}

impl FootballLandmark {
    pub const COUNT: usize = 32;

    pub const ALL: [Self; Self::COUNT] = [
        Self::TopLeftCorner,
        Self::LeftPenaltyAreaGoalLineTop,
        Self::LeftGoalAreaGoalLineTop,
        Self::LeftGoalAreaGoalLineBottom,
        Self::LeftPenaltyAreaGoalLineBottom,
        Self::BottomLeftCorner,
        Self::LeftGoalAreaFrontTop,
        Self::LeftGoalAreaFrontBottom,
        Self::LeftPenaltySpot,
        Self::LeftPenaltyAreaFrontTop,
        Self::LeftPenaltyArcTop,
        Self::LeftPenaltyArcBottom,
        Self::LeftPenaltyAreaFrontBottom,
        Self::CenterCircleLeft,
        Self::HalfwayTop,
        Self::CenterCircleTop,
        Self::CenterCircleBottom,
        Self::HalfwayBottom,
        Self::CenterCircleRight,
        Self::RightPenaltyAreaFrontTop,
        Self::RightPenaltyArcTop,
        Self::RightPenaltyArcBottom,
        Self::RightPenaltyAreaFrontBottom,
        Self::RightPenaltySpot,
        Self::RightGoalAreaFrontTop,
        Self::RightGoalAreaFrontBottom,
        Self::TopRightCorner,
        Self::RightPenaltyAreaGoalLineTop,
        Self::RightGoalAreaGoalLineTop,
        Self::RightGoalAreaGoalLineBottom,
        Self::RightPenaltyAreaGoalLineBottom,
        Self::BottomRightCorner,
    ];

    pub const fn index(self) -> usize {
        self as usize
    }
    pub const fn dataset_number(self) -> u8 {
        self as u8 + 1
    }
}

#[cfg(test)]
mod tests {
    use super::FootballLandmark;

    #[test]
    fn indices_match_the_verified_coco_numbering() {
        assert_eq!(FootballLandmark::ALL.len(), 32);
        for (index, landmark) in FootballLandmark::ALL.into_iter().enumerate() {
            assert_eq!(landmark.index(), index);
            assert_eq!(landmark.dataset_number(), index as u8 + 1);
        }
        assert_eq!(FootballLandmark::LeftPenaltySpot.dataset_number(), 9);
        assert_eq!(FootballLandmark::CenterCircleLeft.dataset_number(), 14);
        assert_eq!(FootballLandmark::RightPenaltySpot.dataset_number(), 24);
    }
}
