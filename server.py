"""
server.py — Secure Python + SQLite backend for Bike Speedometer & Mileage Tracker.
Zero external dependencies (Python 3.13 stdlib: http.server, sqlite3, json, secrets).
Implements strict HTTP security headers, CSRF token validation, Origin checks,
parameterized SQLite queries, server-side input & odometer validation, and
path-traversal-safe static file serving.
"""

from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse
import json
import math
import mimetypes
import re
import secrets
import sqlite3
import sys

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DB_PATH = DATA_DIR / "bike_tracker.db"
HOST = "127.0.0.1"
PORT = 8125
MAX_BODY_BYTES = 2 * 1024 * 1024  # 2 MB limit
CSRF_TOKEN = secrets.token_urlsafe(32)

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

ALLOWED_STATIC_EXTS = {".html", ".css", ".js", ".svg", ".png", ".ico", ".json"}
BLOCKED_PATHS = {"/server.py", "/start-cockpit.bat"}


def create_initial_data():
    default_price = 113.53

    def make_fill(fid, amount, order):
        return {
            "id": fid,
            "date": "",
            "amount": amount,
            "pricePerLitre": default_price,
            "litres": round(amount / default_price, 4),
            "odometer": None,
            "fullTank": False,
            "note": f"Initial fill #{order} (date & km unknown — click Edit to update)",
        }

    return {
        "version": 2,
        "bike": {
            "purchaseDate": "2026-12-05",
            "purchasePrice": 0,
            "defaultPetrolPrice": default_price,
            "tankCapacityLitres": 11.2,
            "reserveLitres": 1.8,
            "ecoTargetKmpl": 55,
            "monthlyBudget": 1500,
            "soundEnabled": True,
            "startedOnReserve": True,
        },
        "fills": [
            make_fill("fill-init-1", 500, 1),
            make_fill("fill-init-2", 250, 2),
            make_fill("fill-init-3", 250, 3),
            make_fill("fill-init-4", 250, 4),
        ],
        "odometerLogs": [
            {
                "id": "odo-init-0",
                "date": "2026-12-05",
                "km": 0,
                "source": "purchase",
                "note": "Purchase day (on reserve)",
            },
            {
                "id": "odo-init-1",
                "date": "2026-12-24",
                "km": 450,
                "source": "manual",
                "note": "Approximate odometer reading",
            },
            {
                "id": "odo-init-2",
                "date": "2026-12-31",
                "km": 550,
                "source": "manual",
                "note": "Approximate odometer reading",
            },
        ],
        "services": [
            {
                "id": "srv-1",
                "number": 1,
                "label": "1st Service (Free)",
                "kmMin": 750,
                "kmMax": 1000,
                "daysMin": 15,
                "daysMax": 30,
                "dueDateMin": "2026-12-20",
                "dueDateMax": "2027-01-04",
                "status": "done",
                "completedDate": "2026-12-31",
                "completedKm": 550,
                "cost": 0,
                "notes": "First service completed by 31 Dec 2026.",
            },
            {
                "id": "srv-2",
                "number": 2,
                "label": "2nd Service (Free)",
                "kmMin": 5500,
                "kmMax": 6000,
                "daysMin": 165,
                "daysMax": 180,
                "dueDateMin": "2027-05-19",
                "dueDateMax": "2027-06-03",
                "status": "upcoming",
                "completedDate": "",
                "completedKm": None,
                "cost": None,
                "notes": "",
            },
            {
                "id": "srv-3",
                "number": 3,
                "label": "3rd Service (Free)",
                "kmMin": 11500,
                "kmMax": 12000,
                "daysMin": 350,
                "daysMax": 365,
                "dueDateMin": "2027-11-20",
                "dueDateMax": "2027-12-05",
                "status": "upcoming",
                "completedDate": "",
                "completedKm": None,
                "cost": None,
                "notes": "",
            },
        ],
        "repairs": [],
        "reminders": [],
        "calculators": {
            "tripDistanceKm": 40,
            "commuteOneWayKm": 12,
        },
    }


def init_db():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS app_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                payload TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            )
            """
        )
        row = conn.execute("SELECT payload FROM app_state WHERE id = 1").fetchone()
        if row is None:
            initial_json = json.dumps(create_initial_data())
            conn.execute(
                "INSERT INTO app_state (id, payload) VALUES (1, ?)",
                (initial_json,),
            )
        conn.commit()


def db_get_data():
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute("SELECT payload FROM app_state WHERE id = 1").fetchone()
        if row is None:
            data = create_initial_data()
            conn.execute(
                "INSERT INTO app_state (id, payload) VALUES (1, ?)",
                (json.dumps(data),),
            )
            conn.commit()
            return data
        return json.loads(row[0])


def db_save_data(data):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "UPDATE app_state SET payload = ?, updated_at = datetime('now') WHERE id = 1",
            (json.dumps(data),),
        )
        conn.commit()


def sanitize_str(val, max_len=160):
    if val is None:
        return ""
    return str(val).strip()[:max_len]


def sanitize_date(val):
    s = sanitize_str(val, 10)
    return s if DATE_RE.match(s) else ""


def sanitize_num(val, fallback=0.0, allow_none=False):
    if val is None or val == "":
        return None if allow_none else fallback
    try:
        n = float(val)
    except (TypeError, ValueError):
        return None if allow_none else fallback
    if not math.isfinite(n) or n < 0:
        return None if allow_none else fallback
    return n


def validate_and_sanitize_state(raw):
    if not isinstance(raw, dict):
        raise ValueError("State payload must be a JSON object.")
    base = create_initial_data()

    raw_bike = raw.get("bike")
    if not isinstance(raw_bike, dict):
        raise ValueError("Missing bike configuration.")

    raw_fills = raw.get("fills")
    raw_odos = raw.get("odometerLogs")
    if not isinstance(raw_fills, list) or not isinstance(raw_odos, list):
        raise ValueError("Missing fills or odometerLogs lists.")

    bike = {
        "purchaseDate": sanitize_date(raw_bike.get("purchaseDate")) or base["bike"]["purchaseDate"],
        "purchasePrice": sanitize_num(raw_bike.get("purchasePrice"), 0),
        "defaultPetrolPrice": sanitize_num(raw_bike.get("defaultPetrolPrice"), base["bike"]["defaultPetrolPrice"]) or base["bike"]["defaultPetrolPrice"],
        "tankCapacityLitres": sanitize_num(raw_bike.get("tankCapacityLitres"), 11.2) or 11.2,
        "reserveLitres": sanitize_num(raw_bike.get("reserveLitres"), 1.8) or 1.8,
        "ecoTargetKmpl": sanitize_num(raw_bike.get("ecoTargetKmpl"), 55) or 55,
        "monthlyBudget": sanitize_num(raw_bike.get("monthlyBudget"), 1500) or 1500,
        "soundEnabled": bool(raw_bike.get("soundEnabled", True)),
        "startedOnReserve": bool(raw_bike.get("startedOnReserve", True)),
    }

    fills = []
    for idx, f in enumerate(raw_fills[:5000]):
        if not isinstance(f, dict):
            continue
        amt = sanitize_num(f.get("amount"), 0)
        price = sanitize_num(f.get("pricePerLitre"), bike["defaultPetrolPrice"]) or bike["defaultPetrolPrice"]
        litres = round(amt / price, 4) if price > 0 else 0
        fills.append({
            "id": sanitize_str(f.get("id") or f"fill-{idx}", 64),
            "date": sanitize_date(f.get("date")),
            "amount": amt,
            "pricePerLitre": price,
            "litres": litres,
            "odometer": sanitize_num(f.get("odometer"), None, allow_none=True),
            "fullTank": bool(f.get("fullTank", False)),
            "note": sanitize_str(f.get("note"), 160),
        })

    odos = []
    for idx, o in enumerate(raw_odos[:5000]):
        if not isinstance(o, dict):
            continue
        km_val = sanitize_num(o.get("km"), 0)
        odos.append({
            "id": sanitize_str(o.get("id") or f"odo-{idx}", 64),
            "date": sanitize_date(o.get("date")),
            "km": km_val,
            "source": sanitize_str(o.get("source") or "manual", 24),
            "note": sanitize_str(o.get("note"), 160),
        })

    # Server-side chronological odometer monotonicity check
    dated_readings = []
    for o in odos:
        if o["date"] and o["km"] is not None:
            dated_readings.append((o["date"], o["km"]))
    for f in fills:
        if f["date"] and f["odometer"] is not None:
            dated_readings.append((f["date"], f["odometer"]))
    dated_readings.sort(key=lambda x: (x[0], x[1]))
    for i in range(1, len(dated_readings)):
        prev_d, prev_k = dated_readings[i - 1]
        cur_d, cur_k = dated_readings[i]
        if cur_d > prev_d and cur_k < prev_k:
            raise ValueError(
                f"Server rejected: odometer {cur_k} km on {cur_d} is lower than earlier {prev_k} km on {prev_d}."
            )

    raw_services = raw.get("services") if isinstance(raw.get("services"), list) else base["services"]
    services = []
    for idx, s in enumerate(raw_services[:100]):
        if not isinstance(s, dict):
            continue
        services.append({
            "id": sanitize_str(s.get("id") or f"srv-{idx}", 64),
            "number": int(sanitize_num(s.get("number"), idx + 1)),
            "label": sanitize_str(s.get("label") or "Service", 80),
            "kmMin": sanitize_num(s.get("kmMin"), 0),
            "kmMax": sanitize_num(s.get("kmMax"), 0),
            "daysMin": sanitize_num(s.get("daysMin"), None, allow_none=True),
            "daysMax": sanitize_num(s.get("daysMax"), None, allow_none=True),
            "dueDateMin": sanitize_date(s.get("dueDateMin")),
            "dueDateMax": sanitize_date(s.get("dueDateMax")),
            "status": "done" if s.get("status") == "done" else "upcoming",
            "completedDate": sanitize_date(s.get("completedDate")),
            "completedKm": sanitize_num(s.get("completedKm"), None, allow_none=True),
            "cost": sanitize_num(s.get("cost"), None, allow_none=True),
            "notes": sanitize_str(s.get("notes"), 160),
        })

    raw_repairs = raw.get("repairs") if isinstance(raw.get("repairs"), list) else []
    repairs = []
    for idx, r in enumerate(raw_repairs[:1000]):
        if not isinstance(r, dict):
            continue
        repairs.append({
            "id": sanitize_str(r.get("id") or f"rep-{idx}", 64),
            "date": sanitize_date(r.get("date")),
            "odometer": sanitize_num(r.get("odometer"), None, allow_none=True),
            "description": sanitize_str(r.get("description") or "Repair", 160),
            "cost": sanitize_num(r.get("cost"), 0),
            "notes": sanitize_str(r.get("notes"), 160),
        })

    raw_calc = raw.get("calculators") if isinstance(raw.get("calculators"), dict) else {}
    calculators = {
        "tripDistanceKm": sanitize_num(raw_calc.get("tripDistanceKm"), 40),
        "commuteOneWayKm": sanitize_num(raw_calc.get("commuteOneWayKm"), 12),
    }

    return {
        "version": 2,
        "bike": bike,
        "fills": fills,
        "odometerLogs": odos,
        "services": services,
        "repairs": repairs,
        "reminders": [],
        "calculators": calculators,
    }


class SecureTrackerHandler(BaseHTTPRequestHandler):
    server_version = "BikeTelemetryHTTP/1.0"
    sys_version = ""

    def send_security_headers(self, is_api=False):
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
            "font-src 'self' https://fonts.gstatic.com; "
            "img-src 'self' data:; "
            "connect-src 'self'; "
            "object-src 'none'; "
            "base-uri 'self'; "
            "form-action 'self'; "
            "frame-ancestors 'none';"
        )
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "geolocation=(), camera=(), microphone=()")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        if is_api:
            self.send_header("Cache-Control", "no-store, max-age=0")
        else:
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")

    def send_json(self, status_code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_security_headers(is_api=True)
        self.end_headers()
        self.wfile.write(body)

    def verify_mutation_security(self):
        origin = self.headers.get("Origin", "")
        if origin and origin not in (f"http://localhost:{PORT}", f"http://127.0.0.1:{PORT}"):
            self.send_json(403, {"error": "Blocked: invalid Origin header."})
            return False
        if self.headers.get("X-Requested-With") != "BikeTelemetry":
            self.send_json(403, {"error": "Blocked: missing X-Requested-With header."})
            return False
        if self.headers.get("X-CSRF-Token") != CSRF_TOKEN:
            self.send_json(403, {"error": "Blocked: invalid or missing CSRF token."})
            return False
        return True

    def read_json_body(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("Invalid Content-Length.")
        if length <= 0 or length > MAX_BODY_BYTES:
            raise ValueError("Payload size out of bounds (max 2 MB).")
        raw_bytes = self.rfile.read(length)
        return json.loads(raw_bytes.decode("utf-8"))

    def do_GET(self):
        parsed = urlparse(self.path)
        req_path = parsed.path

        if req_path == "/api/data":
            data = db_get_data()
            self.send_json(200, {"data": data, "csrfToken": CSRF_TOKEN})
            return

        if req_path == "/api/backup":
            data = db_get_data()
            body = json.dumps({"app": "Bike Telemetry", "data": data}, indent=2).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="bike-tracker-backup.json"')
            self.send_header("Content-Length", str(len(body)))
            self.send_security_headers(is_api=True)
            self.end_headers()
            self.wfile.write(body)
            return

        # Serve static files safely (no path traversal, no .db/.py access)
        if req_path == "/":
            req_path = "/index.html"

        if req_path in BLOCKED_PATHS or "/." in req_path or ".." in req_path:
            self.send_json(403, {"error": "Forbidden"})
            return

        try:
            target = (BASE_DIR / req_path.lstrip("/")).resolve()
            if not target.is_relative_to(BASE_DIR) or not target.is_file():
                self.send_json(404, {"error": "Not found"})
                return
            if target.suffix.lower() not in ALLOWED_STATIC_EXTS:
                self.send_json(403, {"error": "Forbidden file type"})
                return
            if DATA_DIR in target.parents:
                self.send_json(403, {"error": "Forbidden"})
                return

            content = target.read_bytes()
            mime, _ = mimetypes.guess_type(str(target))
            self.send_response(200)
            self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8" if mime and mime.startswith("text/") else (mime or "application/octet-stream"))
            self.send_header("Content-Length", str(len(content)))
            self.send_security_headers(is_api=False)
            self.end_headers()
            self.wfile.write(content)
        except Exception:
            self.send_json(500, {"error": "Internal server error"})

    def do_PUT(self):
        parsed = urlparse(self.path)
        if parsed.path != "/api/data":
            self.send_json(404, {"error": "Not found"})
            return
        if not self.verify_mutation_security():
            return
        try:
            body = self.read_json_body()
            candidate = body.get("data", body) if isinstance(body, dict) else body
            clean = validate_and_sanitize_state(candidate)
            db_save_data(clean)
            self.send_json(200, {"data": clean, "csrfToken": CSRF_TOKEN})
        except ValueError as err:
            self.send_json(400, {"error": str(err)})
        except Exception:
            self.send_json(500, {"error": "Failed to save data."})

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path not in ("/api/reset", "/api/restore"):
            self.send_json(404, {"error": "Not found"})
            return
        if not self.verify_mutation_security():
            return
        try:
            if parsed.path == "/api/reset":
                clean = create_initial_data()
                db_save_data(clean)
                self.send_json(200, {"data": clean, "csrfToken": CSRF_TOKEN})
                return

            if parsed.path == "/api/restore":
                body = self.read_json_body()
                candidate = body.get("data", body) if isinstance(body, dict) else body
                clean = validate_and_sanitize_state(candidate)
                db_save_data(clean)
                self.send_json(200, {"data": clean, "csrfToken": CSRF_TOKEN})
                return
        except ValueError as err:
            self.send_json(400, {"error": str(err)})
        except Exception:
            self.send_json(500, {"error": "Operation failed."})

    def log_message(self, format, *args):
        # Clean concise server log
        sys.stdout.write(f"[API] {self.address_string()} - {format % args}\n")


if __name__ == "__main__":
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), SecureTrackerHandler)
    print(f"Bike Telemetry Server running at http://localhost:{PORT}/ (SQLite: {DB_PATH})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
        server.server_close()
