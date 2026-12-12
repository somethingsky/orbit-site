"""Keep a rolling archive of public mean orbital elements for the lab."""

import argparse
import csv
from datetime import datetime, timedelta, timezone
import gzip
from http.client import HTTPException
import io
import json
import math
import os
from pathlib import Path
import sys
import tempfile
from urllib.parse import urlencode
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "assets" / "satellites.json"
SEED = ROOT / "data" / "satellite-history.json"
GP = "https://celestrak.org/NORAD/elements/gp.php"
HISTORY = "https://satchecker.cps.iau.org/tools/get-omm-data/"
RETENTION = timedelta(days=98)
MIN_REFRESH = timedelta(hours=2)
FIELDS = (
    "MEAN_MOTION", "ECCENTRICITY", "INCLINATION", "RA_OF_ASC_NODE", "ARG_OF_PERICENTER",
    "MEAN_ANOMALY", "BSTAR", "MEAN_MOTION_DOT", "MEAN_MOTION_DDOT",
)


def download(url):
    request = Request(url, headers={
        "Accept-Encoding": "gzip",
        "User-Agent": "Space3DLab/1.0 (github.com/somethingsky/orbit-site)",
    })
    with urlopen(request, timeout=25) as response:
        data = response.read()
        if response.headers.get("Content-Encoding", "").lower() == "gzip":
            data = gzip.decompress(data)
        return data.decode("utf-8-sig")


def millisecond(date):
    return round(date.timestamp() * 1000)


def utc_date(value):
    date = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return date.replace(tzinfo=date.tzinfo or timezone.utc)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def compact(row, source):
    if not isinstance(row, dict):
        return None
    try:
        epoch = millisecond(utc_date(row["EPOCH"]))
        values = [float(row[field]) for field in FIELDS]
    except (KeyError, TypeError, ValueError, OverflowError):
        return None
    if not all(map(math.isfinite, values)) or values[0] <= 0 or not 0 <= values[1] < 1:
        return None
    return [epoch, *values, source]


def add_rows(series, rows, source):
    for row in rows:
        if not isinstance(row, dict):
            continue
        record = compact(row, source)
        if record and str(row.get("NORAD_CAT_ID")) in series:
            series[str(row["NORAD_CAT_ID"])][record[0]] = record


def load_previous(path, series, feeds, attempts):
    if not path.exists():
        return
    previous = read_json(path)
    if previous.get("version") != 1:
        raise ValueError(f"Unsupported archive version: {path}")
    for object_id, epochs in series.items():
        epochs.update((record[0], record) for record in previous["objects"].get(object_id, ()))
    feeds.update(previous.get("feeds", {}))
    attempts.update(previous.get("attempts", {}))


def atomic_json(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(handle, "w", encoding="utf-8", newline="\n") as stream:
            json.dump(payload, stream, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temporary, 0o644)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def backfill(series, now, response_cache):
    start_jd = (now - RETENTION).timestamp() / 86400 + 2440587.5
    end_jd = now.timestamp() / 86400 + 2440587.5
    failures = []
    for object_id, epochs in series.items():
        try:
            cached = response_cache / f"history-{object_id}.json" if response_cache else None
            if cached and cached.exists():
                payload = read_json(cached)
            else:
                query = urlencode(dict(id=object_id, id_type="catalog",
                                       start_date_jd=f"{start_jd:.5f}", end_date_jd=f"{end_jd:.5f}"))
                payload = json.loads(download(HISTORY + "?" + query))
                if payload.get("data") and cached:
                    atomic_json(cached, payload)
            target = {object_id: epochs}
            add_rows(target, (item.get("orbital_elements") for item in payload["data"]), "satchecker")
            print(f"SatChecker {object_id}: {len(epochs)} stored epochs", flush=True)
        except (KeyError, TypeError, ValueError, OSError) as error:
            failures.append(f"SatChecker {object_id}: {error}")
            print(failures[-1], file=sys.stderr, flush=True)
    return not failures


def refresh(series, groups, feeds, attempts, now):
    success = True
    week_start = (now - timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    for group, ids in groups.items():
        last = attempts.get(group)
        if last:
            attempted_at = utc_date(last)
            if attempted_at >= week_start or now - attempted_at < MIN_REFRESH:
                continue
        attempts[group] = now.isoformat()
        try:
            query = urlencode(dict(GROUP=group, FORMAT="CSV"))
            rows = list(csv.DictReader(io.StringIO(download(GP + "?" + query))))
            target = {object_id: series[object_id] for object_id in ids}
            valid = [row for row in rows if row.get("NORAD_CAT_ID") in target and compact(row, "celestrak")]
            if not valid:
                raise ValueError("no usable elements for the selected objects")
            add_rows(target, valid, "celestrak")
            feeds[group] = dict(time=now.isoformat(), ids=sorted({row["NORAD_CAT_ID"] for row in valid}))
            print(f"CelesTrak {group}: {len(valid)} current elements", flush=True)
        except (ValueError, OSError, EOFError, HTTPException, csv.Error) as error:
            print(f"CelesTrak {group}: {error}", file=sys.stderr, flush=True)
            success = False
    return success


def collect(args, now):
    catalog = read_json(args.catalog)
    groups = {group: {str(row["NORAD_CAT_ID"]) for row in rows} for group, rows in catalog.items()}
    series = {object_id: {} for ids in groups.values() for object_id in sorted(ids)}
    feeds, attempts = {}, {}
    for rows in catalog.values():
        add_rows(series, rows, "celestrak")
    load_previous(args.seed, series, feeds, attempts)
    if args.output.resolve() != args.seed.resolve():
        load_previous(args.output, series, feeds, attempts)

    if args.backfill:
        success = backfill(series, now, args.response_cache)
    else:
        success = refresh(series, groups, feeds, attempts, now)

    cutoff = millisecond(now - RETENTION)
    objects = {object_id: [epochs[epoch] for epoch in sorted(epochs) if epoch >= cutoff]
               for object_id, epochs in series.items()}
    if not any(objects.values()):
        print("No usable orbital elements. The previous archive was retained.", file=sys.stderr)
        return False
    payload = dict(version=1, generatedAt=now.isoformat(), feeds=feeds, attempts=attempts, objects=objects)
    atomic_json(args.output, payload)
    print(f"Archive: {sum(map(len, objects.values()))} epochs / {sum(map(bool, objects.values()))} targets", flush=True)
    return success


def main():
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument("--catalog", type=Path, default=CATALOG)
    options.add_argument("--seed", type=Path, default=SEED)
    options.add_argument("--output", type=Path, required=True)
    options.add_argument("--backfill", action="store_true", help="Import the past 98 days from IAU CPS SatChecker")
    options.add_argument("--response-cache", type=Path, help="Reuse SatChecker responses for a one-time backfill")
    args = options.parse_args()
    return 0 if collect(args, datetime.now(timezone.utc)) else 1


if __name__ == "__main__":
    sys.exit(main())
