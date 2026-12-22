"""Resume el banco objetivo de calibracion de cancha de Tobby.

No ejecuta inferencia ni modifica las etiquetas. Lee resultados producidos por
``probar_calibracion.py`` y las corridas temporales registradas por el test
Rust ``calibra_un_tramo_real``. De este modo el informe no depende de una
comparacion visual subjetiva con otra aplicacion.
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
from collections import defaultdict
from pathlib import Path
from typing import Any, Iterable


CAMERA_PREFIXES = {
    "tactical": (
        "bayern-arsenal-tactica",
        "fenerbahce-slavia-tactica",
        "Napoli vs Como Tactical Cam",
        "Spain vs Argentina Tactical Camera WC26 - World Cup 2026",
        "Tottenham vs Watford Tactical Camera 2019",
    ),
    # mancity-chelsea lleva "tactica" en el archivo, pero la inspeccion de
    # cuadros demostro que es una realizacion TV con primeros planos y tomas
    # detras del arco. Se clasifica por contenido, no por nombre.
    "tv": (
        "colombia-sub17",
        "mancity-chelsea-tactica",
        "nacional-rosario-tv",
        "realmadrid-america-tv",
        "realmadrid-villarreal-tv",
    ),
    "own": (
        "m5_(camara_propia)",
        "m5_(cámara_propia)",
    ),
}


def _ruta_segura(valor) -> Path:
    """Acepta sólo rutas dentro de la carpeta que contiene el repositorio o de la temporal del sistema."""
    import os
    import tempfile
    ruta = os.path.realpath(os.fspath(valor))
    for base in (os.path.realpath(Path(__file__).parents[3]), os.path.realpath(tempfile.gettempdir())):
        if ruta.startswith(base.rstrip(os.sep) + os.sep):
            return Path(ruta)
    raise SystemExit(f"La ruta {valor} queda fuera de las carpetas permitidas.")


def read_json(path: Path) -> Any:
    return json.loads(_ruta_segura(path).read_text(encoding="utf-8"))


def percentile(values: Iterable[float], fraction: float) -> float | None:
    ordered = sorted(values)
    if not ordered:
        return None
    return ordered[math.floor((len(ordered) - 1) * fraction)]


def rounded(value: float | None) -> float | None:
    return None if value is None else round(value, 3)


def truth_stats(rows: list[dict[str, Any]]) -> dict[str, Any]:
    measured = [row for row in rows if row.get("error_lineas") is not None]
    errors = [float(row["error_lineas"]) for row in measured]
    return {
        "total": len(rows),
        "measured": len(measured),
        "reliable": sum(bool(row.get("confiable")) for row in rows),
        "reliable_rate": rounded(
            sum(bool(row.get("confiable")) for row in rows) / len(rows)
            if rows
            else None
        ),
        "mean_m": rounded(statistics.mean(errors) if errors else None),
        "p50_m": rounded(percentile(errors, 0.50)),
        "p95_m": rounded(percentile(errors, 0.95)),
        "max_m": rounded(max(errors) if errors else None),
        "within_1_5m": sum(error <= 1.5 for error in errors),
        "false_accept": sum(
            bool(row.get("confiable")) and float(row["error_lineas"]) > 1.5
            for row in measured
        ),
        "false_reject": sum(
            not bool(row.get("confiable")) and float(row["error_lineas"]) <= 1.5
            for row in measured
        ),
        "no_solution": sum(row.get("error_lineas") is None for row in rows),
    }


def camera_kind(name: str) -> str | None:
    folded = name.casefold()
    for kind, prefixes in CAMERA_PREFIXES.items():
        if any(folded.startswith(prefix.casefold()) for prefix in prefixes):
            return kind
    return None


def video_stats(rows: list[dict[str, Any]]) -> dict[str, Any]:
    groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    per_video: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        if row.get("grupo") != "video":
            continue
        name = str(row["nombre"])
        kind = camera_kind(name)
        if kind:
            groups[kind].append(row)
        # Los nombres terminan en _00 .. _07.
        per_video[name.rsplit("_", 1)[0]].append(row)

    def summarize(items: list[dict[str, Any]]) -> dict[str, Any]:
        reliable = sum(bool(item.get("confiable")) for item in items)
        return {
            "frames": len(items),
            "reliable": reliable,
            "reliable_rate": rounded(reliable / len(items) if items else None),
            "mean_inliers": rounded(
                statistics.mean(float(item["buenos"]) for item in items)
                if items
                else None
            ),
            "mean_coherence": rounded(
                statistics.mean(float(item["coherencia"]) for item in items)
                if items
                else None
            ),
            "mean_coverage": rounded(
                statistics.mean(float(item["cobertura"]) for item in items)
                if items
                else None
            ),
        }

    return {
        "by_camera": {kind: summarize(groups.get(kind, [])) for kind in CAMERA_PREFIXES},
        "by_video": {name: summarize(items) for name, items in sorted(per_video.items())},
    }


def temporal_stats(data: dict[str, Any]) -> dict[str, Any]:
    runs = data.get("runs", [])
    accepted = [run for run in runs if run.get("expected") == "accept"]
    rejected = [run for run in runs if run.get("expected") == "reject"]
    return {
        "runs": runs,
        "accepted_without_gaps": sum(run.get("gaps") == 0 for run in accepted),
        "accepted_total": len(accepted),
        "negative_rejected": sum(run.get("anchors") == 0 for run in rejected),
        "negative_total": len(rejected),
    }


def verdict(summary: dict[str, Any]) -> dict[str, dict[str, Any]]:
    truth = summary["truth"]["overall"]
    cameras = summary["videos"]["by_camera"]
    temporal = summary["temporal"]
    four_k = next(
        (run for run in temporal["runs"] if run.get("resolution") == "3840x2160"),
        {},
    )
    checks = {
        "static_p95_le_1_5m": (truth["p95_m"] or math.inf) <= 1.5,
        "zero_false_accepts": truth["false_accept"] == 0,
        "static_reliable_rate_ge_90pct": (truth["reliable_rate"] or 0) >= 0.90,
        "tactical_random_rate_ge_95pct": (
            cameras["tactical"]["reliable_rate"] or 0
        )
        >= 0.95,
        "tv_random_rate_ge_80pct": (cameras["tv"]["reliable_rate"] or 0) >= 0.80,
        "own_camera_random_rate_ge_75pct": (
            cameras["own"]["reliable_rate"] or 0
        )
        >= 0.75,
        "accepted_clips_have_zero_gaps": (
            temporal["accepted_without_gaps"] == temporal["accepted_total"]
            and temporal["accepted_total"] > 0
        ),
        "negative_clips_are_rejected": (
            temporal["negative_rejected"] == temporal["negative_total"]
            and temporal["negative_total"] > 0
        ),
        "4k_engine_peak_le_512mib": (
            four_k.get("peak_memory_mib") is not None
            and float(four_k["peak_memory_mib"]) <= 512
        ),
        "own_camera_temporal_present": any(
            run.get("camera") == "own" and run.get("expected") == "accept"
            for run in temporal["runs"]
        ),
    }
    return {
        key: {"passed": passed, "status": "PASS" if passed else "FAIL"}
        for key, passed in checks.items()
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--truth", type=_ruta_segura, required=True)
    parser.add_argument("--videos", type=_ruta_segura, required=True)
    parser.add_argument("--temporal", type=_ruta_segura, required=True)
    parser.add_argument("--output", type=_ruta_segura)
    args = parser.parse_args()

    truth = read_json(args.truth)
    video_rows = read_json(args.videos)
    summary = {
        "schema_version": 1,
        "truth": {
            "overall": truth_stats(truth),
            "by_group": {
                group: truth_stats([row for row in truth if row["grupo"] == group])
                for group in sorted({row["grupo"] for row in truth})
            },
        },
        "videos": video_stats(video_rows),
        "temporal": temporal_stats(read_json(args.temporal)),
    }
    summary["checks"] = verdict(summary)
    rendered = json.dumps(summary, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        _ruta_segura(args.output).write_text(rendered, encoding="utf-8")
    else:
        print(rendered, end="")


if __name__ == "__main__":
    main()
