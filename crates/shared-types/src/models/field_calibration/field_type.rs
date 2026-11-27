use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export)]
pub enum FieldType {
    Football,
    AmericanFootballNcaa,
    AmericanFootballNfl,
    BasketballNba,
    BasketballFiba,
    BasketballNcaa,
    FieldHockey,
    RugbyUnion,
    RugbyLeague,
    Futsal,
    IceHockeyIihf,
    Handball,
    Tennis,
    GaelicFootball,
    Netball,
    Volleyball,
    Padel,
    Lacrosse,
    Baseball,
    IceHockeyNhl,
    CustomGrid,
}

/// Dimensiones de cancha en metros: [largo, ancho].
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FieldSize {
    pub default: [f64; 2],
    pub min: [f64; 2],
    pub max: [f64; 2],
}

impl FieldType {
    pub const fn size(self) -> FieldSize {
        match self {
            FieldType::AmericanFootballNfl => FieldSize {
                default: [109.75, 48.75],
                min: [109.75, 48.75],
                max: [109.75, 48.75],
            },
            FieldType::AmericanFootballNcaa => FieldSize {
                default: [109.75, 48.75],
                min: [109.75, 48.75],
                max: [109.75, 48.75],
            },
            FieldType::Baseball => FieldSize {
                default: [121.92, 121.92],
                min: [121.92, 121.92],
                max: [200.0, 200.0],
            },
            FieldType::BasketballNba => FieldSize {
                default: [28.65, 15.24],
                min: [28.65, 15.24],
                max: [28.65, 15.24],
            },
            FieldType::BasketballNcaa => FieldSize {
                default: [28.65, 15.24],
                min: [28.65, 15.24],
                max: [28.65, 15.24],
            },
            FieldType::BasketballFiba => FieldSize {
                default: [28.0, 15.0],
                min: [28.0, 15.0],
                max: [28.0, 15.0],
            },
            FieldType::FieldHockey => FieldSize {
                default: [91.44, 54.86],
                min: [91.44, 54.86],
                max: [91.44, 54.86],
            },
            FieldType::Football => FieldSize {
                default: [105.0, 68.0],
                min: [90.0, 45.0],
                max: [120.0, 90.0],
            },
            FieldType::Futsal => FieldSize {
                default: [40.0, 20.0],
                min: [25.0, 15.0],
                max: [42.0, 25.0],
            },
            FieldType::GaelicFootball => FieldSize {
                default: [130.0, 80.0],
                min: [130.0, 80.0],
                max: [145.0, 90.0],
            },
            FieldType::Handball => FieldSize {
                default: [40.0, 20.0],
                min: [40.0, 20.0],
                max: [40.0, 20.0],
            },
            FieldType::IceHockeyNhl => FieldSize {
                default: [60.96, 25.9],
                min: [60.96, 25.9],
                max: [60.96, 25.9],
            },
            FieldType::IceHockeyIihf => FieldSize {
                default: [61.0, 30.0],
                min: [61.0, 30.0],
                max: [61.0, 30.0],
            },
            FieldType::Lacrosse => FieldSize {
                default: [100.59, 54.86],
                min: [100.59, 54.86],
                max: [100.59, 54.86],
            },
            FieldType::Netball => FieldSize {
                default: [30.5, 15.25],
                min: [30.5, 15.25],
                max: [30.5, 15.25],
            },
            FieldType::Padel => FieldSize {
                default: [20.0, 10.0],
                min: [20.0, 10.0],
                max: [20.0, 10.0],
            },
            FieldType::RugbyLeague => FieldSize {
                default: [122.0, 68.0],
                min: [112.0, 68.0],
                max: [122.0, 68.0],
            },
            FieldType::RugbyUnion => FieldSize {
                default: [144.0, 70.0],
                min: [106.0, 68.0],
                max: [144.0, 70.0],
            },
            FieldType::Tennis => FieldSize {
                default: [23.77, 10.97],
                min: [23.77, 10.97],
                max: [23.77, 10.97],
            },
            FieldType::Volleyball => FieldSize {
                default: [18.0, 9.0],
                min: [18.0, 9.0],
                max: [18.0, 9.0],
            },
            FieldType::CustomGrid => FieldSize {
                default: [10.0, 10.0],
                min: [1.0, 1.0],
                max: [150.0, 150.0],
            },
        }
    }
}
