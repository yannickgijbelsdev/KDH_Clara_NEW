"""Punt 2: geen deploy-endpoint zonder login. De VDC-deploy is volledig verwijderd."""
from helpers import auth


def test_deploy_endpoints_are_gone(client, tokens):
    for path in ("/api/vdc/deploy", "/api/vdc-deploy/start"):
        assert client.post(path).status_code == 404
        assert client.post(path, headers=auth(tokens["network_admin"])).status_code == 404


def test_no_route_mentions_vdc():
    import server
    from helpers import all_routes
    assert not [r.path for r in all_routes(server.app) if "vdc" in getattr(r, "path", "")]
