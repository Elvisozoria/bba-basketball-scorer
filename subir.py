#!/usr/bin/env python3
"""Sube las jugadas del anotador (bba-anotador/2) a la mesa técnica.

  python3 subir.py <export.json> <gameId> [--q 1,2] [--dry]

Usa mesa.py de BBAthletics-web (misma auth: BBA_MESA_EMAIL / BBA_MESA_PASSWORD).
Se niega a subir un cuarto que ya tenga jugadas en la mesa (evita duplicados).
"""
import importlib.util
import json
import os
import sys
import time
from collections import Counter
from pathlib import Path

MESA = Path.home() / "dev/clientes/BBAthletics-web/scripts/mesa.py"
spec = importlib.util.spec_from_file_location("mesa", MESA)
mesa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mesa)


def main(args):
    dry = "--dry" in args
    args = [a for a in args if a != "--dry"]
    quarters = None
    if "--q" in args:
        i = args.index("--q")
        quarters = {int(x) for x in args[i + 1].split(",")}
        del args[i:i + 2]
    if len(args) != 2:
        sys.exit(__doc__)
    path, game_id = args

    data = json.load(open(path))
    if data.get("formato") != "bba-anotador/2":
        sys.exit("No es un export del anotador (formato bba-anotador/2).")
    events = sorted(data["events"], key=lambda e: e["orden"])
    if quarters:
        events = [e for e in events if e["q"] in quarters]
    if not events:
        sys.exit("No hay jugadas para subir.")

    game = mesa.get_game(game_id)
    teams = (game["teamA"], game["teamB"])
    bad = {e["team"] for e in events} - set(teams)
    if bad:
        sys.exit(f"Equipos {bad} no juegan en {game_id} {teams}.")
    if any(not e.get("player") for e in events):
        sys.exit("Hay jugadas sin jugador; resuélvelas en el anotador antes de subir.")
    taken = {e["q"] for e in mesa.get_events(game_id)} & {e["q"] for e in events}
    if taken:
        sys.exit(f"La mesa ya tiene jugadas del cuarto {sorted(taken)}; no subo para no duplicar.")

    pts = Counter()
    for e in events:
        pts[e["team"]] += mesa.POINTS.get(e["t"], 0)
    ptsA = int(game.get("ptsA") or 0) + pts[teams[0]]
    ptsB = int(game.get("ptsB") or 0) + pts[teams[1]]
    qs = sorted({e["q"] for e in events})
    resumen = {
        "juego": game_id, "jugadas": len(events), "cuartos": qs,
        "tipos": dict(Counter(e["t"] for e in events).most_common()),
        "puntos_subidos": dict(pts), "marcador_queda": {teams[0]: ptsA, teams[1]: ptsB},
    }
    if dry:
        print(json.dumps(resumen, ensure_ascii=False, indent=2))
        return

    creds = Path.home() / "dev/ia-workspace/secrets/.env.bba-mesa"
    if "BBA_MESA_EMAIL" not in os.environ and creds.exists():
        for line in creds.read_text().splitlines():
            k, _, v = line.partition("=")
            os.environ[k] = v.strip("'")
    token, email = mesa.sign_in()
    base = int(time.time() * 1000)
    # Firestore: máx. 500 escrituras por commit; cada tanda = 150 jugadas + historial (+ marcador al final).
    for start in range(0, len(events), 150):
        chunk = events[start:start + 150]
        writes = []
        for i, e in enumerate(chunk, start):
            ev = {"t": e["t"], "team": e["team"], "player": e["player"], "q": e["q"], "seq": base + i, "by": email}
            writes.append({
                "update": {
                    "name": f"{mesa.DOC_PREFIX}/liveGames/{game_id}/events/{mesa.new_id()}",
                    "fields": {k: mesa.encode_value(v) for k, v in ev.items()},
                },
                "currentDocument": {"exists": False},
            })
        last = start + len(chunk) >= len(events)
        note = f"anotador: {len(chunk)} jugadas de video (C{qs[0]}–C{qs[-1]}), tanda {start // 150 + 1}"
        writes.append(mesa.audit_write(game_id, {**mesa.audit_entry("set", email), "note": note}))
        if last:
            writes.append(mesa.merge_write(f"liveGames/{game_id}", {"ptsA": ptsA, "ptsB": ptsB, "quarter": qs[-1]}))
        mesa.commit(writes, token)
    print(json.dumps({"subido": True, **resumen}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main(sys.argv[1:])
