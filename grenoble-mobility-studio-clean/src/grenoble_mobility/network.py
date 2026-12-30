"""Build mode-specific graphs and compare routes on a local OSM snapshot."""
from collections import defaultdict
from functools import lru_cache
import gzip
import heapq
import itertools
import json
import math
from pathlib import Path

CAR_ROADS = {
    "motorway": 90, "trunk": 70, "primary": 50, "secondary": 40,
    "tertiary": 35, "residential": 25, "living_street": 10,
    "unclassified": 25, "service": 15, "track": 12,
}
WALK_ROADS = set(CAR_ROADS) - {"motorway", "trunk"} | {
    "footway", "path", "pedestrian", "steps", "cycleway", "bridleway",
}
BIKE_ROADS = set(CAR_ROADS) - {"motorway", "trunk"} | {"cycleway", "path", "bridleway"}
BLOCKED = {"no", "private"}


def distance(a, b):
    """Great-circle distance in meters between (latitude, longitude) pairs."""
    lat1, lat2 = math.radians(a[0]), math.radians(b[0])
    dy = lat2 - lat1
    dx = math.radians(b[1] - a[1])
    h = math.sin(dy / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dx / 2) ** 2
    return 12710000 * math.asin(min(1, math.sqrt(h)))


def road_settings(tags, mode):
    """Return speed and permitted directions, or None for excluded ways."""
    road = tags.get("highway", "")
    base = road.removesuffix("_link")
    if mode == "car":
        if base not in CAR_ROADS:
            return None
        access = tags.get("motorcar", tags.get("motor_vehicle", tags.get("vehicle", tags.get("access"))))
        speed = CAR_ROADS[base]
        limit = tags.get("maxspeed", "")
        if limit.isdigit() and int(limit) > 0:
            speed = min(speed, int(limit))
    elif mode == "bike":
        if base not in BIKE_ROADS and tags.get("bicycle") not in {"yes", "designated", "permissive"}:
            return None
        access = tags.get("bicycle", tags.get("vehicle", tags.get("access")))
        speed = 16 if base in {"cycleway", "primary", "secondary", "tertiary"} else 14
        if tags.get("surface") in {"gravel", "unpaved", "ground", "dirt"}:
            speed = 10
    elif mode == "walk":
        if base not in WALK_ROADS and tags.get("foot") not in {"yes", "designated", "permissive"}:
            return None
        access = tags.get("foot", tags.get("access"))
        speed = 3 if base == "steps" else 4.8
    else:
        raise ValueError("Mode inconnu.")
    if access in BLOCKED:
        return None

    if mode == "walk":
        direction = tags.get("oneway:foot", "no")
    elif mode == "bike":
        direction = tags.get("oneway:bicycle", tags.get("oneway", "yes" if tags.get("junction") == "roundabout" else "no"))
        if any("opposite" in tags.get(k, "") for k in ("cycleway", "cycleway:left", "cycleway:right")):
            direction = "no"
    else:
        direction = tags.get("oneway", "yes" if tags.get("junction") == "roundabout" or base == "motorway" else "no")
    forward = direction != "-1"
    backward = direction not in {"yes", "1", "true"}
    # A quiet route penalizes major roads as a proxy for comfort.
    penalty = {"motorway": 2.5, "trunk": 2.2, "primary": 1.8, "secondary": 1.4,
               "tertiary": 1.15}.get(base, 1)
    return speed, forward, backward, penalty


def main_component(adjacency, nodes):
    """Find the largest strongly connected component using two DFS passes."""
    reverse = defaultdict(list)
    for node, edges in adjacency.items():
        for dest, *_ in edges:
            reverse[dest].append(node)
    seen, order = set(), []
    for root in nodes:
        if root in seen:
            continue
        seen.add(root)
        stack = [(root, iter(adjacency.get(root, ())))]
        while stack:
            node, edges = stack[-1]
            edge = next(edges, None)
            if edge is None:
                order.append(node)
                stack.pop()
            elif edge[0] not in seen:
                seen.add(edge[0])
                stack.append((edge[0], iter(adjacency.get(edge[0], ()))))
    seen.clear()
    largest = []
    for root in reversed(order):
        if root in seen:
            continue
        seen.add(root)
        component, stack = [], [root]
        while stack:
            node = stack.pop()
            component.append(node)
            for parent in reverse.get(node, ()):
                if parent not in seen:
                    seen.add(parent)
                    stack.append(parent)
        if len(component) > len(largest):
            largest = component
    return largest


class Network:
    def __init__(self, dataset):
        self.nodes = dataset["nodes"]
        self.ways = dataset["ways"]
        self.places = dataset["places"]
        self.bounds = dataset["bounds"]
        self.timestamp = dataset["timestamp"]

    @lru_cache(maxsize=3)
    def graph(self, mode):
        if mode not in {"car", "bike", "walk"}:
            raise ValueError("Mode inconnu.")
        adjacency = defaultdict(list)
        cells = defaultdict(list)
        used = set()
        for _, ids, tags in self.ways:
            settings = road_settings(tags, mode)
            if settings is None:
                continue
            speed, forward, backward, penalty = settings
            name = tags.get("name") or tags.get("ref") or "Voie sans nom"
            for a, b in zip(ids, ids[1:]):
                length = distance(self.nodes[a], self.nodes[b])
                if length < 0.1:
                    continue
                seconds = length * 3.6 / speed
                if forward:
                    adjacency[a].append((b, length, seconds, name, penalty))
                if backward:
                    adjacency[b].append((a, length, seconds, name, penalty))
                used.update((a, b))
        for node in main_component(adjacency, used):
            lat, lon = self.nodes[node]
            cells[(math.floor(lat * 500), math.floor(lon * 500))].append(node)
        return adjacency, cells

    def snap(self, point, mode):
        _, cells = self.graph(mode)
        lat, lon = point
        south, west, north, east = self.bounds
        if not (south <= lat <= north and west <= lon <= east):
            raise ValueError("Choisis un point dans la zone de Grenoble.")
        y, x = math.floor(lat * 500), math.floor(lon * 500)
        candidates = (n for dy in range(-5, 6) for dx in range(-5, 6)
                      for n in cells.get((y + dy, x + dx), ()))
        node = min(candidates, key=lambda n: distance(point, self.nodes[n]), default=None)
        if node is None or distance(point, self.nodes[node]) > 650:
            raise ValueError("Aucune voie adaptée à moins de 650 m de ce point.")
        return node

    def route(self, start, end, mode, objective):
        if objective not in {"distance", "time", "quiet"}:
            raise ValueError("Critère inconnu.")
        graph, _ = self.graph(mode)
        max_speed = {"car": 130, "bike": 16, "walk": 4.8}[mode]
        counter = itertools.count()
        def heuristic(n):
            straight = distance(self.nodes[n], self.nodes[end])
            return straight if objective == "distance" else straight * 3.6 / max_speed
        queue = [(heuristic(start), 0.0, next(counter), start)]
        best = {start: 0.0}
        previous = {}
        while queue:
            _, cost, _, node = heapq.heappop(queue)
            if cost > best.get(node, math.inf):
                continue
            if node == end:
                edges = []
                while node != start:
                    parent, edge = previous[node]
                    edges.append((parent, node, edge))
                    node = parent
                edges.reverse()
                return self.describe(start, edges)
            for edge in graph.get(node, ()):
                dest, length, seconds, _, penalty = edge
                weight = length if objective == "distance" else seconds * (penalty if objective == "quiet" else 1)
                new_cost = cost + weight
                if new_cost < best.get(dest, math.inf):
                    best[dest] = new_cost
                    previous[dest] = (node, edge)
                    heapq.heappush(queue, (new_cost + heuristic(dest), new_cost, next(counter), dest))
        raise ValueError("Aucun trajet connecté pour ce mode entre ces points.")

    def describe(self, start, edges):
        meters = seconds = 0.0
        steps = []
        coordinates = [self.nodes[start]]
        for _, dest, (_, length, duration, name, _) in edges:
            meters += length
            seconds += duration
            coordinates.append(self.nodes[dest])
            if steps and steps[-1]["name"] == name:
                steps[-1]["meters"] += length
            else:
                steps.append({"name": name, "meters": length})
        return {"meters": round(meters), "seconds": round(seconds),
                "coordinates": coordinates,
                "steps": [{"name": s["name"], "meters": round(s["meters"])} for s in steps]}


def load(path: Path):
    with gzip.open(path, "rt", encoding="utf-8") as file:
        return Network(json.load(file))
