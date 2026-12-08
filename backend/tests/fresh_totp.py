# Helper for UI tests: wait until a TOTP step newer than users.totp_last_step is current, then print the code.
import os, sys, time
import pyotp
from pymongo import MongoClient

env = dict(l.strip().split("=", 1) for l in open("/app/backend/.env") if "=" in l)
db = MongoClient(env["MONGO_URL"].strip('"'))[env["DB_NAME"].strip('"')]
email = sys.argv[1]
for _ in range(75):
    u = db.users.find_one({"email": email}, {"totp_last_step": 1, "totp_secret": 1})
    if int(time.time()) // 30 > u.get("totp_last_step", -1) and time.time() % 30 < 24:
        print(pyotp.TOTP(u["totp_secret"]).now())
        sys.exit(0)
    time.sleep(1)
sys.exit(1)
