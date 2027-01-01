"""Public synthetic checks. No credentials, AI calls, database writes or mail."""
import json
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

SITE = "https://flowpilot-web-4gb2.onrender.com"
API = "https://flowpilot-api-8w74.onrender.com"


def fetch(url, payload=None):
    data = json.dumps(payload).encode() if payload else None
    request = Request(url, data=data, headers={"Origin": SITE, "Content-Type": "application/json"})
    for attempt in range(2):
        try:
            with urlopen(request, timeout=90) as response:
                if payload and response.headers.get("Access-Control-Allow-Origin") != SITE:
                    raise RuntimeError("Sample API blocked by CORS")
                return response.read()
        except (URLError, TimeoutError):
            if attempt:
                raise
            time.sleep(10)


def check():
    for route in ("/", "/forgot-password"):
        if b'id="root"' not in fetch(SITE + route):
            raise RuntimeError(f"Frontend unavailable at {route}")
    health = json.loads(fetch(API + "/health"))
    if health.get("status") != "healthy" or health.get("recent_failure") is not False:
        raise RuntimeError("Check Render logs for recent API or reset delivery failures")
    plan = json.loads(fetch(API + "/workflows/sample", {
        "title": "Capacity check",
        "tasks": [{"ref": "A", "title": "Prepare release", "estimated_hours": 43}],
        "schedule_settings": {"start_date": "2027-01-04", "deadline": "2027-01-17",
                              "hours_per_day": 2, "team_size": 1, "working_days": list(range(7))},
    }))
    if (plan.get("working_days_required") != 22 or plan.get("fits") is not False
            or plan.get("is_persisted") is not False):
        raise RuntimeError("Unexpected sample schedule")
    print("Public site, recovery page, API and sample schedule passed")


if __name__ == "__main__":
    check()
