"""Local deterministic demonstration station. It can only post to /demo."""
import argparse

import json
import math
import os
import random
import time
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

LOCAL_HTTP = build_opener(ProxyHandler({}))


def generate(at, every=20):
    seconds = at.timestamp()
    hour = (seconds / 3600 + 4) % 24
    step = int(seconds / every)
    randomizer = random.Random(step)
    daily = math.sin((hour - 8) * math.tau / 24)
    mist_elapsed = (seconds + 720) % 7200
    mist = mist_elapsed < 600
    after_mist = 5 * math.exp(-mist_elapsed / 2100)
    cooling = (seconds + 1800) % 10800 < 5200
    light = 7 <= hour < 21
    measurements = []
    for zone, temperature, humidity in (("canopy", 25.2, 71), ("moss", 23.3, 79), ("water", 22.1, 84)):
        t = round(temperature + daily * 1.35 - cooling * .72 + randomizer.uniform(-.24, .24), 2)
        h = round(humidity - daily * 3.2 + after_mist + randomizer.uniform(-.62, .62), 2)
        measurements.extend(({"sensorId": zone + "-t", "value": t}, {"sensorId": zone + "-h", "value": h}))
    incoming = 16.9 + daily * .8
    measurements.extend({"sensorId": key, "value": round(value, 3)} for key, value in {
        "window-t": 18 + daily * 3.2, "in-t": incoming, "out-t": incoming + (2.1 + daily * .21 if cooling else .17),
        "loop-flow": .64 + daily * .03 if cooling else 0, "light-state": int(light), "fogger-state": int(mist),
        "pump-state": 1, "fan-state": int(cooling), "cooling-state": int(cooling)
    }.items())
    if step % 127 == 35:
        measurements[3].update(value=None, valid=False)
    if 60 <= step % 701 < 72:
        measurements = [point for point in measurements if point["sensorId"] not in ("canopy-t", "canopy-h")]
    if step % 173 == 42:
        measurements[5].update(value=114)
    return at, measurements


def send(api, key, samples):
    readings = []
    for at, points in samples:
        stamp = at.isoformat(timespec="seconds")
        readings.extend(dict(point, at=stamp) for point in points)
    request = Request(api.rstrip("/") + "/api/stations/demo/telemetry",
                      data=json.dumps({"readings": readings}).encode(),
                      headers={"Content-Type": "application/json", "X-Device-Key": key}, method="POST")
    with LOCAL_HTTP.open(request, timeout=15) as result:
        return json.load(result)["accepted"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default=os.environ.get("TAIGA_API", "http://127.0.0.1:8080"))
    parser.add_argument("--days", type=int, default=7, choices=range(8), metavar="0..7")
    parser.add_argument("--interval", type=int, default=20)
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    if args.interval < 5:
        parser.error("--interval must be at least 5 seconds")
    if os.environ.get("TAIGA_DEMO", "true").lower() != "true":
        print("Demonstration is disabled.")
        if args.once:
            return
        while True:
            time.sleep(3600)

    key = os.environ.get("TAIGA_DEMO_KEY", "local-taiga-demo-key")
    now = datetime.now(timezone.utc).replace(microsecond=0)
    while True:
        try:
            send(args.api, key, [generate(now, args.interval)])
            break
        except (URLError, TimeoutError) as error:
            if args.once or isinstance(error, HTTPError) and error.code in (400, 401, 403):
                raise
            print(f"Waiting for API: {error}", flush=True)
            time.sleep(5)
            now = datetime.now(timezone.utc).replace(microsecond=0)

    step = 900
    end = int(now.timestamp()) // step * step
    if args.days:
        # Keep the last day dense for detailed comparison. Time slots stay idempotent on restarts.
        dense_start = end - 86400
        stamps = list(range(end - args.days * 86400, dense_start, step))
        stamps.extend(range(dense_start, int(now.timestamp()) // 300 * 300 + 1, 300))
        times = [datetime.fromtimestamp(stamp, timezone.utc) for stamp in stamps]
        accepted = 0
        for index in range(0, len(times), 8):
            sample = [generate(at, args.interval) for at in times[index:index + 8]]
            for attempt in range(3):
                try:
                    accepted += send(args.api, key, sample)
                    break
                except (URLError, TimeoutError):
                    if attempt == 2:
                        raise
                    time.sleep(2 ** attempt)
        print(f"Demo archive: {accepted} new readings.", flush=True)
    if args.once:
        return
    print(f"Streaming demonstration samples every {args.interval}s.", flush=True)
    while True:
        at = datetime.now(timezone.utc).replace(microsecond=0)
        try:
            count = send(args.api, key, [generate(at, args.interval)])
            print(f"{at.isoformat()} {count} demo readings", flush=True)
        except (URLError, TimeoutError) as error:
            print(f"Send failed: {error}", flush=True)
        time.sleep(args.interval)


if __name__ == "__main__":
    main()
