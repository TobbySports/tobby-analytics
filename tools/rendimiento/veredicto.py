"""Decide si un cambio se queda, comparando dos medidas del banco. Sin acceso a Tobby ni a disco."""
from statistics import median

ACEPTAR, DESCARTAR, REPETIR, NO_COMPARABLE = "ACEPTAR", "DESCARTAR", "REPETIR", "NO COMPARABLE"


def resumen(valores: list[float]) -> dict:
    """Mediana y dispersión (distancia entre extremos, en % de la mediana)."""
    centro = median(valores)
    return {"mediana": round(centro, 2), "dispersion": round(100 * (max(valores) - min(valores)) / centro, 1) if centro else 0.0, "valores": [round(v, 2) for v in valores]}


def mejora(antes: float, ahora: float, mas_es_mejor: bool) -> float:
    """Cuánto más rápido va, en %. Negativo si empeora."""
    if not antes or not ahora:
        return 0.0
    return 100 * ((ahora / antes) if mas_es_mejor else (antes / ahora)) - 100


def misma_situacion(a: dict, b: dict) -> list[str]:
    """Motivos por los que dos medidas no se pueden comparar."""
    motivos = [f"{campo}: {a.get(campo)} y {b.get(campo)}" for campo in ("equipo", "corriente", "ahorro", "compilacion") if a.get(campo) != b.get(campo)]
    if min(a.get("memoria_libre_gb", 0), b.get("memoria_libre_gb", 0)) < 0.5:
        motivos.append("menos de 0,5 GB de memoria libre")
    return motivos


def decidir(base: dict, candidato: dict, reglas: dict) -> dict:
    """`base` y `candidato`: {'condiciones', 'escenarios': {nombre: resumen}, 'controles': {nombre: bool}}."""
    principal, sube = reglas["principal"], reglas["mas_es_mejor"]
    motivos = misma_situacion(base["condiciones"], candidato["condiciones"])
    cambios = {n: round(mejora(e["mediana"], candidato["escenarios"][n]["mediana"], sube), 1) for n, e in base["escenarios"].items() if n in candidato["escenarios"]}
    fallos = [n for n, bien in candidato["controles"].items() if not bien]
    salida = {"mejoras": cambios, "motivos": motivos}
    if fallos:
        # Un resultado incorrecto no se salva por ser rápido.
        return {**salida, "decision": DESCARTAR, "motivos": [f"control fallido: {n}" for n in fallos]}
    if motivos or principal not in cambios:
        return {**salida, "decision": NO_COMPARABLE, "motivos": motivos or [f"falta el escenario {principal}"]}
    peores = [n for n, v in cambios.items() if n != principal and v < -reglas["empeora_como_maximo"]]
    varia = lambda n: max(base["escenarios"][n]["dispersion"], candidato["escenarios"][n]["dispersion"])
    ruido = varia(principal)
    if cambios[principal] < reglas["mejora_minima"]:
        return {**salida, "decision": DESCARTAR, "motivos": [f"mejora {cambios[principal]} %, menos del {reglas['mejora_minima']} % acordado"]}
    if ruido > cambios[principal]:
        return {**salida, "decision": REPETIR, "motivos": [f"las repeticiones varían un {ruido} %, más que la mejora"]}
    if peores:
        seguro = any(varia(n) < -cambios[n] for n in peores)
        return {**salida, "decision": DESCARTAR if seguro else REPETIR, "motivos": [f"empeora {n} un {-cambios[n]} % (las repeticiones varían un {varia(n)} %)" for n in peores]}
    return {**salida, "decision": ACEPTAR, "motivos": []}


def cumple_meta(escenarios: dict, meta: dict) -> bool:
    """La meta es un valor fijo (`valor`) o una fracción de otro escenario (`fraccion` de `referencia`)."""
    actual = escenarios[meta["escenario"]]["mediana"]
    limite = meta["valor"] if "valor" in meta else meta["fraccion"] * escenarios[meta["referencia"]]["mediana"]
    return actual >= limite if meta["mas_es_mejor"] else actual <= limite
