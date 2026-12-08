"""Shared test settings.

Credentials never live in the repo. The integration tests that talk to a
running Clara read them from the environment:

    TEST_ADMIN_EMAIL, TEST_ADMIN_PASSWORD        System Administrator
    TEST_PRESENTER_PASSWORD                      presenter test account
    TEST_USER_PASSWORD                           demo and personal test accounts

Put them in a local, untracked env file and export it before running pytest.
The tests in tests/security/ need none of this: they run the app in-process.
"""
import os

import pytest


def _require(name):
    value = os.environ.get(name)
    if not value:
        pytest.skip(f"{name} is not set")
    return value


@pytest.fixture
def admin_credentials():
    return {"email": _require("TEST_ADMIN_EMAIL"), "password": _require("TEST_ADMIN_PASSWORD")}


@pytest.fixture
def presenter_password():
    return _require("TEST_PRESENTER_PASSWORD")
