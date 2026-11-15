// Duplicado en frontend/src/app/core/constants/math.constants.ts: si cambia uno, cambia el otro.
pub const DECIMAL_PRECISION: u32 = 6;
pub const PRECISION: f64 = 10u64.pow(DECIMAL_PRECISION) as f64;
pub const EPSILON: f64 = 1.0 / PRECISION;
