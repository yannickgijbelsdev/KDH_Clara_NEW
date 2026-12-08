# Helper: create/delete TEST_ host articles + one TEST_ tracking record for QR UI testing (iteration 197)
import os, sys, json, subprocess, requests
from dotenv import load_dotenv
load_dotenv('/app/frontend/.env')
BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
MAIN_SITE = "63154708-3320-444c-932d-aa3642b5090c"
totp = subprocess.check_output(["python3", "/app/backend/scripts/totp_code.py", os.environ.get("TEST_ADMIN_EMAIL", "")]).decode().strip()
r = requests.post(f"{BASE}/api/auth/login", json={"email": os.environ.get("TEST_ADMIN_EMAIL", ""), "password": os.environ.get("TEST_ADMIN_PASSWORD", ""), "totp_code": totp})
print("login", r.status_code)
h = {"Authorization": f"Bearer {r.json()['token']}", "X-Main-Site-ID": MAIN_SITE}
if sys.argv[1] == "create":
    a = requests.post(f"{BASE}/api/content", json={"title": "TEST_QR197 host A", "body": "<p>A</p>"}, headers=h).json()["id"]
    b = requests.post(f"{BASE}/api/content", json={"title": "TEST_QR197 host B", "body": "<p>B</p>"}, headers=h).json()["id"]
    q = requests.post(f"{BASE}/api/qr-codes", json={"destination_type": "url", "target_url": "https://example.com/test-qr197-a",
                      "fallback_url": "", "label": "TEST_QR197", "content_id": a, "tracking_enabled": True}, headers=h)
    print(json.dumps({"a": a, "b": b, "qr": q.json()}))
else:
    for cid in sys.argv[2:]:
        print("delete", cid, requests.delete(f"{BASE}/api/content/{cid}", headers=h).status_code)
