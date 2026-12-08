from helpers import SITE_A, auth


def test_member_reaches_own_site(client, tokens):
    r = client.get("/api/users", headers=auth(tokens["admin_a"], SITE_A))
    assert r.status_code == 200, r.text
