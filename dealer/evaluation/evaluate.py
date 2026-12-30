"""Generate private deal scenarios with the released Net in cloud only."""
from __future__ import annotations

import argparse
import copy
import itertools
import json
import os
import random
import resource
import secrets
import statistics
import subprocess
import re
import time
from pathlib import Path

import torch
from hyperdou.ftt_model import FTTActorV6
from service.engine import CpuEngine
from service.schema import DecisionRequest, FULL_DECK


class Bridge:
    def __init__(self):
        self.process = subprocess.Popen(["node", "/opt/evaluation/bridge.cjs"],
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        text=True, bufsize=1)

    def call(self, command, **values):
        self.process.stdin.write(json.dumps({"command": command, **values}) + "\n")
        self.process.stdin.flush()
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError("REFEREE_EXITED")
        value = json.loads(line)
        if not value["ok"]:
            raise RuntimeError(value["error"])
        return value

    def close(self):
        self.process.terminate()
        self.process.wait(timeout=10)


def shuffled_deal(generator):
    cards = list(FULL_DECK)
    generator.shuffle(cards)
    return {"hands": [sorted(cards[:17]), sorted(cards[17:34]), sorted(cards[34:51])],
            "bottom": sorted(cards[51:]), "openingSeat": generator.randrange(3)}


def percentile(values, p):
    values = sorted(values)
    return round(values[min(len(values) - 1, int((len(values) - 1) * p))], 3) if values else 0


@torch.inference_mode()
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--candidates", type=int, default=100)
    parser.add_argument("--purpose", choices=["demo", "production"], default="demo")
    parser.add_argument("--seed", type=int, default=2026123001)
    parser.add_argument("--out", default="/out/private/raw.json")
    args = parser.parse_args()
    if not 1 <= args.candidates <= 10000:
        raise ValueError("INVALID_CANDIDATE_COUNT")
    generator = random.Random(args.seed) if args.purpose == "demo" else secrets.SystemRandom()
    engine = CpuEngine(os.environ["MODEL_PATH"], threads=1)
    bridge = Bridge()
    times, records, games = [], [], 0
    coverage = {"landlord_seats": set(), "final_rob": 0, "redraw": 0, "spring": 0, "informationSetChecks": 0}
    started = time.perf_counter()

    def audit_observation(deal):
        # Same own hand, kitty and public state; redistribute the two unseen hands.
        body = {"request_id": "visibility-audit", "state_version": 0, "seat": 0,
                "mode": "pure", "deal": {"first": deal["hands"][0], "second": deal["hands"][1],
                                           "third": deal["hands"][2], "bottom": deal["bottom"]}}
        changed = copy.deepcopy(body)
        unseen = changed["deal"]["second"] + changed["deal"]["third"]
        random.Random(73).shuffle(unseen)
        changed["deal"]["second"], changed["deal"]["third"] = unseen[:17], unseen[17:]
        first = engine._player(DecisionRequest.model_validate(body))._step_micro_greedy()[1]
        second = engine._player(DecisionRequest.model_validate(changed))._step_micro_greedy()[1]
        if not torch.equal(first, second):
            raise RuntimeError("PRIVATE_HAND_DEPENDENCY")
        coverage["informationSetChecks"] += 1

    def match(deals, proxy, net_opponents):
        nonlocal games
        bridge.call("reset", deals=deals, proxy=proxy)
        state = bridge.call("auction")
        landlord = state["landlord"]
        model_seats = set(net_opponents)
        if proxy == "net":
            model_seats.add(0)
        if landlord != 0:
            model_seats.add(next(s for s in (1, 2) if s != landlord))
        raw = state["playDeal"]
        body = {"request_id": "offline-evaluation", "state_version": 0, "seat": 0,
                "mode": "pure", "deal": {
                    "first": raw["hands"][landlord], "second": raw["hands"][(landlord + 1) % 3],
                    "third": raw["hands"][(landlord + 2) % 3], "bottom": raw["bottom"]}}
        player = engine._player(DecisionRequest.model_validate(body)) if model_seats else None
        initial_unused = state["initialUnused"]
        coverage["landlord_seats"].add(landlord)
        coverage["redraw"] += int(initial_unused)
        coverage["final_rob"] += int(sum(e["action"] == "bid" and e["deal"] == state["dealRound"]
                                             for e in state["publicEvents"]) == 4)
        for turn in range(256):
            seat = state["turn"]
            if player and player.env.observe()[-1] != (seat - landlord) % 3:
                raise RuntimeError("ROLE_MAPPING_MISMATCH")
            if seat in model_seats:
                begin = time.perf_counter()
                action = player.act()
                times.append((time.perf_counter() - begin) * 1000)
            else:
                action = bridge.call("choose", policy="basic" if seat == 0 and proxy == "basic" else "planner")["action"]
            state = bridge.call("commit", seat=seat, action=action)
            if player and seat not in model_seats:
                for micro in player.env.encode_external_macro(action):
                    if not player.env.observe()[2][micro]:
                        raise RuntimeError("RULE_ACTION_OUTSIDE_MODEL_MASK")
                    for cache in player.caches_by_seat:
                        FTTActorV6.advance_caches_empty(cache, steps=1)
                    player.env.step_micro(int(micro))
            if player and bool(player.env.done) != state["done"]:
                raise RuntimeError("TERMINAL_STATE_MISMATCH")
            if state["done"]:
                games += 1
                coverage["spring"] += int(state["spring"] is not None)
                # With a base multiplier of one, the referee already includes all spring and bomb factors.
                return {"proxy": proxy, "opponents": sorted(net_opponents),
                        "opponentCount": 2 if landlord == 0 else 1,
                        "landlord": landlord, "initialUnused": initial_unused,
                        "win": state["winner"] == 0 if landlord == 0 else state["winner"] != landlord,
                        "turns": turn + 1, "scores": state["scores"]}
        raise RuntimeError("ACTION_LIMIT")

    try:
        for index in range(args.candidates):
            deals = [shuffled_deal(generator) for _ in range(3)]
            if index < 5:
                audit_observation(deals[0])
            scenarios = []
            for proxy in ("basic", "planner", "net", "holdout-cautious"):
                bridge.call("reset", deals=deals, proxy=proxy)
                preview = bridge.call("auction")
                opponents = [1, 2] if preview["landlord"] == 0 else [preview["landlord"]]
                for assignment in itertools.product((False, True), repeat=len(opponents)):
                    selected = [s for s, enabled in zip(opponents, assignment) if enabled]
                    result = match(deals, proxy, selected)
                    if result["landlord"] != preview["landlord"]:
                        raise RuntimeError("NONDETERMINISTIC_AUCTION")
                    scenarios.append(result)
            records.append({**deals[0], "focusSeat": 0, "scenarios": scenarios})
            if (index + 1) % 10 == 0:
                print(json.dumps({"completed_candidates": index + 1, "games": games,
                                  "elapsed_seconds": round(time.perf_counter() - started, 2)}), flush=True)
    finally:
        bridge.close()
    coverage["landlord_seats"] = sorted(coverage["landlord_seats"])
    elapsed = time.perf_counter() - started
    result = {"schemaVersion": 1, "purpose": args.purpose,
              "backendRevision": os.environ["SOURCE_REVISION"], "records": records,
              "metrics": {"candidates": len(records), "games": games, "compatibilityFailures": 0,
                          "elapsedSeconds": round(elapsed, 3), "secondsPerCandidate": round(elapsed / len(records), 3),
                          "modelActions": len(times), "modelActionMeanMs": round(statistics.mean(times), 3),
                          "modelActionP95Ms": percentile(times, .95), "modelActionP99Ms": percentile(times, .99),
                          "peakPythonRssMiB": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 2),
                          "coverage": coverage}}
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, separators=(",", ":")) + "\n", encoding="utf-8")
    # Only aggregate metadata reaches public stdout. No production cards or seeds.
    print(json.dumps(result["metrics"]), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        code = str(error) if re.fullmatch(r"[A-Z0-9_]{1,80}", str(error)) else type(error).__name__
        print(json.dumps({"error": code}), flush=True)
        raise SystemExit(1)
