# Helper: create/delete a TEST_ draft host article for QR UI testing (iteration 194)
import os, sys, subprocess, requests
from dotenv import load_dotenv
load_dotenv('/app/frontend/.env')
BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
MAIN_SITE = "63154708-3320-444c-932d-aa3642b5090c"
totp = subprocess.check_output(["python3", "/app/backend/scripts/totp_code.py", os.environ.get("TEST_ADMIN_EMAIL", "")]).decode().strip()
r = requests.post(f"{BASE}/api/auth/login", json={"email": os.environ.get("TEST_ADMIN_EMAIL", ""), "password": os.environ.get("TEST_ADMIN_PASSWORD", ""), "totp_code": totp})
print("login", r.status_code)
h = {"Authorization": f"Bearer {r.json()['token']}", "X-Main-Site-ID": MAIN_SITE}
if sys.argv[1] == "create":
    c = requests.post(f"{BASE}/api/content", json={"title": "TEST_QR host 194", "body": "<p>QR host</p>"}, headers=h)
    print(c.status_code, c.json().get("id"))
else:
    d = requests.delete(f"{BASE}/api/content/{sys.argv[2]}", headers=h)
    print("delete", d.status_code)
