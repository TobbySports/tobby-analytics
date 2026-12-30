"""Pruebas del propio banco (sin Tobby ni videos): python -m unittest test_banco"""
import unittest

import numpy as np

from banco import lugares
from copia import plan
from cuadros import desfase, hay_trazo
from reparto import parte
from veredicto import ACEPTAR, DESCARTAR, NO_COMPARABLE, REPETIR, cumple_meta, decidir, mejora, resumen

REGLAS = {"principal": "muchos", "mas_es_mejor": True, "mejora_minima": 25, "empeora_como_maximo": 8}
SITUACION = {"equipo": "x", "corriente": "red", "ahorro": False, "compilacion": "optimizada", "memoria_libre_gb": 2}


def medida(muchos, pocos=(50, 50, 50), controles=None, **situacion):
    return {"condiciones": {**SITUACION, **situacion}, "escenarios": {"muchos": resumen(list(muchos)), "pocos": resumen(list(pocos))}, "controles": controles or {"imagen": True}}


class Veredicto(unittest.TestCase):
    base = medida((20, 20, 21))

    def decision(self, candidato):
        return decidir(self.base, candidato, REGLAS)["decision"]

    def test_acepta_una_mejora_clara(self):
        self.assertEqual(self.decision(medida((45, 46, 47))), ACEPTAR)

    def test_descarta_lo_que_no_llega_al_minimo(self):
        self.assertEqual(self.decision(medida((22, 22, 22))), DESCARTAR)

    def test_descarta_lo_rapido_pero_incorrecto(self):
        self.assertEqual(self.decision(medida((90, 90, 90), controles={"imagen": False})), DESCARTAR)

    def test_descarta_si_empeora_otro_caso(self):
        self.assertEqual(self.decision(medida((45, 45, 45), pocos=(40, 40, 40))), DESCARTAR)

    def test_pide_repetir_si_no_es_seguro_que_empeore(self):
        self.assertEqual(self.decision(medida((45, 45, 45), pocos=(38, 45, 52))), REPETIR)

    def test_pide_repetir_si_el_ruido_supera_la_mejora(self):
        self.assertEqual(self.decision(medida((15, 27, 40))), REPETIR)

    def test_no_compara_bateria_con_corriente(self):
        self.assertEqual(self.decision(medida((45, 45, 45), corriente="batería")), NO_COMPARABLE)

    def test_no_compara_con_el_ahorro_de_energia(self):
        self.assertEqual(self.decision(medida((45, 45, 45), ahorro=True)), NO_COMPARABLE)

    def test_no_compara_compilaciones_distintas(self):
        self.assertEqual(self.decision(medida((45, 45, 45), compilacion="desarrollo")), NO_COMPARABLE)

    def test_mejora_en_tiempos_y_en_cuadros(self):
        self.assertAlmostEqual(mejora(20, 30, True), 50)
        self.assertAlmostEqual(mejora(30, 20, False), 50)

    def test_meta_relativa_a_otro_escenario(self):
        meta = {"escenario": "muchos", "fraccion": 0.9, "referencia": "pocos", "mas_es_mejor": True}
        self.assertTrue(cumple_meta(medida((46, 46, 46))["escenarios"], meta))
        self.assertFalse(cumple_meta(medida((44, 44, 44))["escenarios"], meta))


class Copia(unittest.TestCase):
    cortes = [float(s) for s in range(0, 61, 2)]

    def tramos(self, *dibujos):
        return plan(self.cortes, 10, 50, list(dibujos))

    def test_sin_dibujos_copia_todo(self):
        self.assertEqual(self.tramos(), [("copiar", 10, 50)])

    def test_convierte_solo_alrededor_del_dibujo(self):
        self.assertEqual(self.tramos((21.3, 24.5)), [("copiar", 10, 20), ("convertir", 20, 26), ("copiar", 26, 50)])

    def test_junta_dibujos_que_comparten_trozo(self):
        self.assertEqual(self.tramos((21, 23), (23.5, 27)), [("copiar", 10, 20), ("convertir", 20, 28), ("copiar", 28, 50)])

    def test_dibujos_en_los_extremos(self):
        self.assertEqual(self.tramos((9, 11), (49, 55)), [("convertir", 10, 12), ("copiar", 12, 48), ("convertir", 48, 50)])

    def test_no_deja_huecos(self):
        tramos = self.tramos((13, 14), (30, 31), (31.5, 40))
        self.assertTrue(all(a[2] == b[1] for a, b in zip(tramos, tramos[1:])))


class Lugares(unittest.TestCase):
    def test_mide_en_el_hueco_mas_largo(self):
        sitio = lugares({"inicio": 1000, "fin": 35_000, "dibujos": [(1000, 3000), (2000, 14_000), (15_000, 15_500)]})
        self.assertTrue(1000 <= sitio["con"] < 14_000)
        self.assertTrue(15_500 < sitio["hueco"] < sitio["agregar"] < sitio["lejos"] < 35_000)
        self.assertLess(sitio["hueco"] + sitio["libre"], 35_000)

    def test_sin_hueco_permite_exportar(self):
        sitio = lugares({"inicio": 0, "fin": 20_000, "dibujos": [(9000, 11_000)]})
        self.assertIsNone(sitio["hueco"])
        self.assertNotIn("agregar", sitio)

    def test_clip_cubierto_y_anotaciones_exteriores(self):
        sitio = lugares({"inicio": 1000, "fin": 5000, "dibujos": [(0, 8000), (50000, 60000)]})
        self.assertEqual(sitio["con"], 1000)
        self.assertIsNone(sitio["hueco"])

    def test_sin_dibujos_dentro_del_clip(self):
        with self.assertRaises(SystemExit):
            lugares({"inicio": 0, "fin": 20_000, "dibujos": [(23000, 24000)]})


class Cuadros(unittest.TestCase):
    def test_trazo_fino_de_color_y_ruido(self):
        original = np.zeros((100, 200, 3), dtype=np.uint8)
        salida = original.copy()
        salida[::5, ::5] = 120
        self.assertFalse(hay_trazo(salida, original))
        salida[42, 10:180] = (255, 255, 0)
        self.assertTrue(hay_trazo(salida, original))
        self.assertFalse(hay_trazo(salida, salida))

    def test_detecta_un_video_atrasado(self):
        video = np.random.default_rng(1).integers(0, 255, (40, 18, 32)).astype(np.int16)
        self.assertEqual(desfase(video, video), 0)
        self.assertEqual(abs(desfase(video[2:], video)), 2)


class Reparto(unittest.TestCase):
    motor = "core/services/rendering/render-engine.ts"

    def test_reparte_por_parte_de_tobby(self):
        self.assertEqual(parte([("onUpdate", "core/services/rendering/text/text.renderer.ts"), ("update", self.motor)]), "actualizar dibujos")
        self.assertEqual(parte([("renderObject", "node_modules/three/build"), ("_doRender", self.motor)]), "pintar el lienzo")
        self.assertEqual(parte([("x", "core/components/timeline/timeline.component.ts"), ("refreshView", "node_modules/@angular/core")]), "línea de tiempo")
        self.assertEqual(parte([("refreshView", "node_modules/@angular/core")]), "interfaz (Angular)")
        self.assertEqual(parte([("(idle)", "")]), "libre")


if __name__ == "__main__":
    unittest.main()
