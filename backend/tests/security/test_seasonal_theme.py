"""Seasonal themes: Koodh Support switches them on for every site or a few."""
import asyncio

from helpers import SITE_A, SITE_B, auth


def test_only_support_staff_set_it_and_sites_follow(client, tokens, db):
    h = auth(tokens["network_admin"])
    assert client.put("/api/support-staff/theme", json={"theme": "christmas"}, headers=auth(tokens["admin_a"], SITE_A)).status_code == 403
    asyncio.run(db.users.update_one({"id": "net-admin"}, {"$set": {"is_support_staff": True}}))
    assert client.put("/api/support-staff/theme", json={"theme": "halloween"}, headers=h).status_code == 400
    assert client.put("/api/support-staff/theme", json={"theme": "christmas", "site_ids": [SITE_A]}, headers=h).status_code == 200
    assert client.get("/api/announcements/theme", headers=auth(tokens["editor_a"], SITE_A)).json()["theme"] == "christmas"
    assert client.get("/api/announcements/theme", headers=auth(tokens["member_b"], SITE_B)).json()["theme"] is None
    client.put("/api/support-staff/theme", json={"theme": "christmas", "site_ids": []}, headers=h)
    assert client.get("/api/announcements/theme", headers=auth(tokens["member_b"], SITE_B)).json()["theme"] == "christmas"
    client.put("/api/support-staff/theme", json={"theme": None}, headers=h)
    assert client.get("/api/announcements/theme", headers=auth(tokens["member_b"], SITE_B)).json()["theme"] is None
