import unittest
from pathlib import Path

from grenoble_mobility.network import Network, distance, load, main_component, road_settings
from grenoble_mobility.server import normalized, parse_point, route_response

ROOT = Path(__file__).resolve().parents[1]


def small_network():
    return Network({
        "nodes": [[45.19, 5.72], [45.19, 5.721], [45.191, 5.721], [45.19, 5.722]],
        "ways": [
            [1, [0, 1, 3], {"highway": "primary", "name": "Avenue"}],
            [2, [0, 2, 3], {"highway": "residential", "name": "Rue"}],
        ],
        "places": [], "bounds": [45.18, 5.70, 45.21, 5.75], "timestamp": "test",
    })


class SettingsTests(unittest.TestCase):
    def test_distance(self):
        self.assertAlmostEqual(distance([45, 5], [45, 5]), 0)
        self.assertAlmostEqual(distance([45, 5], [45.001, 5]), 111.2, delta=1)

    def test_one_way_and_access(self):
        tags = {"highway": "residential", "oneway": "yes"}
        self.assertEqual(road_settings(tags, "car")[1:3], (True, False))
        self.assertEqual(road_settings(tags, "walk")[1:3], (True, True))
        self.assertEqual(road_settings({**tags, "oneway:bicycle": "no"}, "bike")[1:3], (True, True))
        self.assertIsNone(road_settings({**tags, "motor_vehicle": "private"}, "car"))

    def test_modes(self):
        self.assertIsNone(road_settings({"highway": "steps"}, "car"))
        self.assertIsNone(road_settings({"highway": "steps"}, "bike"))
        self.assertEqual(road_settings({"highway": "steps"}, "walk")[0], 3)
        self.assertIsNone(road_settings({"highway": "motorway"}, "walk"))

    def test_component(self):
        graph = {0: [(1,)], 1: [(0,), (2,)], 2: [], 3: []}
        self.assertEqual(set(main_component(graph, range(4))), {0, 1})

    def test_search_helpers(self):
        self.assertEqual(normalized("École"), "ecole")
        self.assertEqual(parse_point("45.19,5.72"), (45.19, 5.72))
        with self.assertRaises(ValueError):
            parse_point("nan,5")


class RoutingTests(unittest.TestCase):
    def test_route_metrics_and_geometry(self):
        network = small_network()
        result = route_response(network, network.nodes[0], network.nodes[3], "car")
        self.assertEqual(set(result["routes"]), {"time", "distance", "quiet"})
        shortest = result["routes"]["distance"]
        fastest = result["routes"]["time"]
        self.assertLessEqual(shortest["meters"], fastest["meters"])
        self.assertLessEqual(fastest["seconds"], shortest["seconds"])
        self.assertEqual(shortest["coordinates"][0], network.nodes[0])
        self.assertEqual(shortest["coordinates"][-1], network.nodes[3])

    def test_invalid_points(self):
        network = small_network()
        with self.assertRaises(ValueError):
            network.snap((44, 5), "bike")
        with self.assertRaises(ValueError):
            route_response(network, network.nodes[0], network.nodes[0], "bike")
        with self.assertRaises(ValueError):
            network.graph("unknown")

    def test_disconnected_route(self):
        network = small_network()
        network.nodes.append([45.2, 5.73])
        with self.assertRaises(ValueError):
            network.route(0, 4, "walk", "time")

    def test_grenoble_snapshot(self):
        network = load(ROOT / "data/grenoble.json.gz")
        self.assertGreater(len(network.nodes), 100000)
        for mode in ("bike", "walk", "car"):
            result = route_response(network, (45.1914, 5.7141), (45.18558, 5.7376), mode)
            self.assertGreater(result["routes"]["time"]["meters"], 1000)
            self.assertLessEqual(result["routes"]["time"]["seconds"],
                                 result["routes"]["distance"]["seconds"])
            self.assertTrue(result["routes"]["quiet"]["steps"])


if __name__ == "__main__":
    unittest.main()
