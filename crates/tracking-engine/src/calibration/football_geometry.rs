use std::fmt;

use shared_types::models::field_calibration::field_type::FieldType;
use shared_types::models::field_calibration::{FieldDimensions, FootballLandmark};

const CENTER_CIRCLE_RADIUS_M: f64 = 9.15;
const PENALTY_AREA_DEPTH_M: f64 = 16.5;
const PENALTY_AREA_WIDTH_M: f64 = 40.32;
const GOAL_AREA_DEPTH_M: f64 = 5.5;
const GOAL_AREA_WIDTH_M: f64 = 18.32;
const PENALTY_SPOT_DISTANCE_M: f64 = 11.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FieldPointMeters {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LandmarkPoint {
    pub landmark: FootballLandmark,
    pub position: FieldPointMeters,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FootballFieldGeometry {
    dimensions: FieldDimensions,
    points: [LandmarkPoint; FootballLandmark::COUNT],
}

impl FootballFieldGeometry {
    pub fn new(length_m: f64, width_m: f64) -> Result<Self, GeometryError> {
        let dimensions = FieldDimensions {
            field_type: FieldType::Football,
            length_m,
            width_m,
        };
        if !dimensions.is_valid() || length_m <= width_m {
            return Err(GeometryError::UnsupportedDimensions { length_m, width_m });
        }
        let center_y = width_m * 0.5;
        let penalty_top = center_y - PENALTY_AREA_WIDTH_M * 0.5;
        let penalty_bottom = center_y + PENALTY_AREA_WIDTH_M * 0.5;
        let goal_top = center_y - GOAL_AREA_WIDTH_M * 0.5;
        let goal_bottom = center_y + GOAL_AREA_WIDTH_M * 0.5;
        let half_length = length_m * 0.5;
        let arc_offset_y = (CENTER_CIRCLE_RADIUS_M.powi(2)
            - (PENALTY_AREA_DEPTH_M - PENALTY_SPOT_DISTANCE_M).powi(2))
        .sqrt();
        let p = |landmark, x, y| LandmarkPoint {
            landmark,
            position: FieldPointMeters { x, y },
        };
        let points = [
            p(FootballLandmark::TopLeftCorner, 0.0, 0.0),
            p(
                FootballLandmark::LeftPenaltyAreaGoalLineTop,
                0.0,
                penalty_top,
            ),
            p(FootballLandmark::LeftGoalAreaGoalLineTop, 0.0, goal_top),
            p(
                FootballLandmark::LeftGoalAreaGoalLineBottom,
                0.0,
                goal_bottom,
            ),
            p(
                FootballLandmark::LeftPenaltyAreaGoalLineBottom,
                0.0,
                penalty_bottom,
            ),
            p(FootballLandmark::BottomLeftCorner, 0.0, width_m),
            p(
                FootballLandmark::LeftGoalAreaFrontTop,
                GOAL_AREA_DEPTH_M,
                goal_top,
            ),
            p(
                FootballLandmark::LeftGoalAreaFrontBottom,
                GOAL_AREA_DEPTH_M,
                goal_bottom,
            ),
            p(
                FootballLandmark::LeftPenaltySpot,
                PENALTY_SPOT_DISTANCE_M,
                center_y,
            ),
            p(
                FootballLandmark::LeftPenaltyAreaFrontTop,
                PENALTY_AREA_DEPTH_M,
                penalty_top,
            ),
            p(
                FootballLandmark::LeftPenaltyArcTop,
                PENALTY_AREA_DEPTH_M,
                center_y - arc_offset_y,
            ),
            p(
                FootballLandmark::LeftPenaltyArcBottom,
                PENALTY_AREA_DEPTH_M,
                center_y + arc_offset_y,
            ),
            p(
                FootballLandmark::LeftPenaltyAreaFrontBottom,
                PENALTY_AREA_DEPTH_M,
                penalty_bottom,
            ),
            p(
                FootballLandmark::CenterCircleLeft,
                half_length - CENTER_CIRCLE_RADIUS_M,
                center_y,
            ),
            p(FootballLandmark::HalfwayTop, half_length, 0.0),
            p(
                FootballLandmark::CenterCircleTop,
                half_length,
                center_y - CENTER_CIRCLE_RADIUS_M,
            ),
            p(
                FootballLandmark::CenterCircleBottom,
                half_length,
                center_y + CENTER_CIRCLE_RADIUS_M,
            ),
            p(FootballLandmark::HalfwayBottom, half_length, width_m),
            p(
                FootballLandmark::CenterCircleRight,
                half_length + CENTER_CIRCLE_RADIUS_M,
                center_y,
            ),
            p(
                FootballLandmark::RightPenaltyAreaFrontTop,
                length_m - PENALTY_AREA_DEPTH_M,
                penalty_top,
            ),
            p(
                FootballLandmark::RightPenaltyArcTop,
                length_m - PENALTY_AREA_DEPTH_M,
                center_y - arc_offset_y,
            ),
            p(
                FootballLandmark::RightPenaltyArcBottom,
                length_m - PENALTY_AREA_DEPTH_M,
                center_y + arc_offset_y,
            ),
            p(
                FootballLandmark::RightPenaltyAreaFrontBottom,
                length_m - PENALTY_AREA_DEPTH_M,
                penalty_bottom,
            ),
            p(
                FootballLandmark::RightPenaltySpot,
                length_m - PENALTY_SPOT_DISTANCE_M,
                center_y,
            ),
            p(
                FootballLandmark::RightGoalAreaFrontTop,
                length_m - GOAL_AREA_DEPTH_M,
                goal_top,
            ),
            p(
                FootballLandmark::RightGoalAreaFrontBottom,
                length_m - GOAL_AREA_DEPTH_M,
                goal_bottom,
            ),
            p(FootballLandmark::TopRightCorner, length_m, 0.0),
            p(
                FootballLandmark::RightPenaltyAreaGoalLineTop,
                length_m,
                penalty_top,
            ),
            p(
                FootballLandmark::RightGoalAreaGoalLineTop,
                length_m,
                goal_top,
            ),
            p(
                FootballLandmark::RightGoalAreaGoalLineBottom,
                length_m,
                goal_bottom,
            ),
            p(
                FootballLandmark::RightPenaltyAreaGoalLineBottom,
                length_m,
                penalty_bottom,
            ),
            p(FootballLandmark::BottomRightCorner, length_m, width_m),
            p(
                FootballLandmark::LeftPenaltyAreaTopExtension,
                PENALTY_AREA_DEPTH_M,
                0.0,
            ),
            p(
                FootballLandmark::CenterCircleLeftTopExtension,
                half_length - CENTER_CIRCLE_RADIUS_M,
                0.0,
            ),
            p(
                FootballLandmark::CenterCircleRightTopExtension,
                half_length + CENTER_CIRCLE_RADIUS_M,
                0.0,
            ),
            p(
                FootballLandmark::RightPenaltyAreaTopExtension,
                length_m - PENALTY_AREA_DEPTH_M,
                0.0,
            ),
            p(
                FootballLandmark::LeftPenaltyAreaBottomExtension,
                PENALTY_AREA_DEPTH_M,
                width_m,
            ),
            p(
                FootballLandmark::CenterCircleLeftBottomExtension,
                half_length - CENTER_CIRCLE_RADIUS_M,
                width_m,
            ),
            p(
                FootballLandmark::CenterCircleRightBottomExtension,
                half_length + CENTER_CIRCLE_RADIUS_M,
                width_m,
            ),
            p(
                FootballLandmark::RightPenaltyAreaBottomExtension,
                length_m - PENALTY_AREA_DEPTH_M,
                width_m,
            ),
        ];
        debug_assert!(
            points
                .iter()
                .enumerate()
                .all(|(i, point)| point.landmark.index() == i)
        );
        Ok(Self { dimensions, points })
    }

    pub fn dimensions(&self) -> FieldDimensions {
        self.dimensions
    }
    pub fn points(&self) -> &[LandmarkPoint; FootballLandmark::COUNT] {
        &self.points
    }
    pub fn point(&self, landmark: FootballLandmark) -> FieldPointMeters {
        self.points[landmark.index()].position
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum GeometryError {
    UnsupportedDimensions { length_m: f64, width_m: f64 },
}

impl fmt::Display for GeometryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnsupportedDimensions { length_m, width_m } => write!(
                f,
                "unsupported football field dimensions: {length_m} x {width_m} m"
            ),
        }
    }
}
impl std::error::Error for GeometryError {}

#[cfg(test)]
mod tests {
    use super::{CENTER_CIRCLE_RADIUS_M, FootballFieldGeometry, GeometryError};
    use shared_types::models::field_calibration::FootballLandmark;
    fn close(a: f64, b: f64) {
        assert!((a - b).abs() < 1.0e-9, "{a} != {b}");
    }

    #[test]
    fn geometry_preserves_legacy_32_and_adds_the_tobby_v2_points() {
        let field = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        assert_eq!(field.points().len(), 40);
        for (index, point) in field.points().iter().enumerate() {
            assert_eq!(point.landmark.index(), index);
            assert!((0.0..=105.0).contains(&point.position.x));
            assert!((0.0..=68.0).contains(&point.position.y));
        }
        assert_eq!(field.point(FootballLandmark::LeftPenaltySpot).x, 11.0);
        assert_eq!(field.point(FootballLandmark::RightPenaltySpot).x, 94.0);
        close(
            field.point(FootballLandmark::LeftPenaltyAreaTopExtension).x,
            16.5,
        );
        close(
            field
                .point(FootballLandmark::CenterCircleLeftTopExtension)
                .x,
            43.35,
        );
        close(
            field
                .point(FootballLandmark::CenterCircleRightBottomExtension)
                .x,
            61.65,
        );
        close(
            field
                .point(FootballLandmark::RightPenaltyAreaBottomExtension)
                .x,
            88.5,
        );
        close(
            field
                .point(FootballLandmark::RightPenaltyAreaBottomExtension)
                .y,
            68.0,
        );
    }

    #[test]
    fn dimensions_move_center_and_bands_but_not_regulation_areas() {
        let field = FootballFieldGeometry::new(100.0, 64.0).unwrap();
        close(field.point(FootballLandmark::HalfwayTop).x, 50.0);
        close(field.point(FootballLandmark::BottomLeftCorner).y, 64.0);
        close(
            field.point(FootballLandmark::LeftPenaltyAreaFrontTop).x,
            16.5,
        );
        close(
            field.point(FootballLandmark::RightPenaltyAreaFrontTop).x,
            83.5,
        );
        close(field.point(FootballLandmark::LeftGoalAreaFrontTop).x, 5.5);
    }

    #[test]
    fn penalty_arc_intersections_are_on_the_regulation_circle() {
        let field = FootballFieldGeometry::new(105.0, 68.0).unwrap();
        let point = field.point(FootballLandmark::LeftPenaltyArcTop);
        close(
            ((point.x - 11.0).powi(2) + (point.y - 34.0).powi(2)).sqrt(),
            CENTER_CIRCLE_RADIUS_M,
        );
    }

    #[test]
    fn invalid_dimensions_are_rejected() {
        assert_eq!(
            FootballFieldGeometry::new(80.0, 68.0),
            Err(GeometryError::UnsupportedDimensions {
                length_m: 80.0,
                width_m: 68.0
            })
        );
        assert!(FootballFieldGeometry::new(90.0, 90.0).is_err());
    }
}
