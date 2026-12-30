"""Local HTTP interface for the Grenoble mobility explorer."""
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import unicodedata
from urllib.parse import parse_qs, urlsplit

from .network import distance, load, road_settings

ROOT = Path(__file__).resolve().parents[2]


def normalized(text):
    return "".join(c for c in unicodedata.normalize("NFKD", text.casefold())
                   if not unicodedata.combining(c))


def parse_point(value):
    lat, lon = map(float, value.split(","))
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ValueError("Coordonnées invalides.")
    return lat, lon


def route_response(network, origin, destination, mode):
    start = network.snap(origin, mode)
    end = network.snap(destination, mode)
    if start == end:
        raise ValueError("Sépare les deux points de départ et d’arrivée.")
    routes = {key: network.route(start, end, mode, key) for key in ("time", "distance", "quiet")}
    return {"routes": routes, "start": network.nodes[start], "end": network.nodes[end],
            "snap_m": [round(distance(origin, network.nodes[start])),
                       round(distance(destination, network.nodes[end]))]}


def handler_for(network):
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(ROOT / "web"), **kwargs)

        def reply(self, body, status=200):
            payload = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def do_GET(self):
            url = urlsplit(self.path)
            if not url.path.startswith("/api/"):
                return super().do_GET()
            params = parse_qs(url.query)
            def arg(key, default=""):
                return params.get(key, [default])[0]
            try:
                if url.path == "/api/meta":
                    return self.reply({"bounds": network.bounds, "timestamp": network.timestamp,
                                       "nodes": len(network.nodes), "ways": len(network.ways)})
                if url.path == "/api/places":
                    query = normalized(arg("q").strip())
                    if len(query) < 2:
                        return self.reply([])
                    matches = [p for p in network.places if query in normalized(p["name"])]
                    matches.sort(key=lambda p: (not normalized(p["name"]).startswith(query),
                                                p["kind"] == "street", len(p["name"])))
                    return self.reply(matches[:8])
                if url.path == "/api/route":
                    return self.reply(route_response(network, parse_point(arg("from")),
                                                     parse_point(arg("to")), arg("mode", "bike")))
                if url.path == "/api/network":
                    south, west, north, east = map(float, arg("bbox").split(","))
                    mode = arg("mode", "bike")
                    lines = []
                    for _, ids, tags in network.ways:
                        if road_settings(tags, mode) is None:
                            continue
                        run = []
                        for i, node in enumerate(ids):
                            lat, lon = network.nodes[node]
                            visible = south <= lat <= north and west <= lon <= east
                            if visible:
                                if not run and i:
                                    run.append(network.nodes[ids[i-1]])
                                run.append([lat, lon])
                            elif run:
                                run.append([lat, lon])
                                lines.append(run)
                                run = []
                        if len(run) > 1:
                            lines.append(run)
                    return self.reply(lines)
                return self.reply({"error": "Ressource inconnue."}, 404)
            except (ValueError, KeyError) as exc:
                return self.reply({"error": str(exc)}, 400)

    return Handler


def main():
    parser = argparse.ArgumentParser(description="Grenoble Mobility Studio")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    network = load(ROOT / "data" / "grenoble.json.gz")
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler_for(network))
    print(f"Grenoble Mobility Studio · http://127.0.0.1:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()


if __name__ == "__main__":
    main()
