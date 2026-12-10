//! Asignacion optima (algoritmo hungaro, O(n^3)) para emparejar tracks con
//! detecciones o fragmentos entre si.

/// Valor que marca un par prohibido en la matriz de afinidad.
pub const FORBIDDEN: f64 = f64::NEG_INFINITY;

/// Empareja filas con columnas maximizando la afinidad total. Solo devuelve
/// pares con afinidad finita y mayor o igual a `minimum`. `affinity` esta en
/// orden de filas (`rows * cols`).
pub fn assign_max(affinity: &[f64], rows: usize, cols: usize, minimum: f64) -> Vec<(usize, usize)> {
    assert_eq!(affinity.len(), rows * cols, "matriz de afinidad mal dimensionada");
    if rows == 0 || cols == 0 {
        return Vec::new();
    }
    const BLOCKED: f64 = 1.0e6;
    let cost = |r: usize, c: usize| {
        let a = affinity[r * cols + c];
        if a.is_finite() && a >= minimum {
            1.0 - a
        } else {
            BLOCKED
        }
    };
    // El metodo trabaja con n <= m; si hay mas filas que columnas se transpone.
    let transposed = rows > cols;
    let (n, m) = if transposed { (cols, rows) } else { (rows, cols) };
    let at = |i: usize, j: usize| if transposed { cost(j, i) } else { cost(i, j) };

    // Potenciales u (filas), v (columnas); p[j] = fila asignada a la columna j (1-based, 0 = libre).
    let mut u = vec![0.0f64; n + 1];
    let mut v = vec![0.0f64; m + 1];
    let mut p = vec![0usize; m + 1];
    let mut way = vec![0usize; m + 1];
    for i in 1..=n {
        p[0] = i;
        let mut j0 = 0usize;
        let mut minv = vec![f64::INFINITY; m + 1];
        let mut used = vec![false; m + 1];
        loop {
            used[j0] = true;
            let i0 = p[j0];
            let mut delta = f64::INFINITY;
            let mut j1 = 0usize;
            for j in 1..=m {
                if used[j] {
                    continue;
                }
                let cur = at(i0 - 1, j - 1) - u[i0] - v[j];
                if cur < minv[j] {
                    minv[j] = cur;
                    way[j] = j0;
                }
                if minv[j] < delta {
                    delta = minv[j];
                    j1 = j;
                }
            }
            for j in 0..=m {
                if used[j] {
                    u[p[j]] += delta;
                    v[j] -= delta;
                } else {
                    minv[j] -= delta;
                }
            }
            j0 = j1;
            if p[j0] == 0 {
                break;
            }
        }
        loop {
            let j1 = way[j0];
            p[j0] = p[j1];
            j0 = j1;
            if j0 == 0 {
                break;
            }
        }
    }
    let mut pairs = Vec::new();
    for j in 1..=m {
        if p[j] == 0 {
            continue;
        }
        let (r, c) = if transposed { (j - 1, p[j] - 1) } else { (p[j] - 1, j - 1) };
        if cost(r, c) < BLOCKED {
            pairs.push((r, c));
        }
    }
    pairs.sort_unstable();
    pairs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn elige_el_emparejamiento_de_mayor_afinidad_total() {
        // Voraz tomaria (0,0)=0.9 y dejaria (1,1)=0.1; lo optimo es (0,1)+(1,0) = 1.6.
        let a = [0.9, 0.8, 0.8, 0.1];
        assert_eq!(assign_max(&a, 2, 2, 0.0), vec![(0, 1), (1, 0)]);
    }

    #[test]
    fn respeta_el_minimo_y_los_prohibidos() {
        let a = [0.2, FORBIDDEN, FORBIDDEN, 0.7];
        assert_eq!(assign_max(&a, 2, 2, 0.5), vec![(1, 1)]);
    }

    #[test]
    fn funciona_con_matrices_rectangulares() {
        // 3 filas x 2 columnas: lo mejor es (1,0)=0.3 + (2,1)=0.95 = 1.25.
        let a = [0.1, 0.9, 0.3, 0.8, 0.2, 0.95];
        assert_eq!(assign_max(&a, 3, 2, 0.0), vec![(1, 0), (2, 1)]);
        // Y transpuesta (2 filas x 3 columnas).
        let t = [0.1, 0.3, 0.2, 0.9, 0.8, 0.95];
        assert_eq!(assign_max(&t, 2, 3, 0.0), vec![(0, 1), (1, 2)]);
    }
}
