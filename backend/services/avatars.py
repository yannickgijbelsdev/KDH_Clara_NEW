"""One answer to "what is this person's photo?".

Uploads are stored on the user as `avatar = {s3_url, file_key, ...}`
(routers/users.py upload_avatar). Some older records and other code paths
carry a flat `avatar_url`. This returns the uploaded photo from whichever is
there, or None when the person has none (the frontend then draws initials).
"""


def avatar_url_of(user) -> "str | None":
    if not user or not isinstance(user, dict):
        return None
    av = user.get("avatar")
    if isinstance(av, dict):
        if av.get("s3_url"):
            return av["s3_url"]
        if av.get("url") and "koodh-avatar" not in str(av["url"]):
            return av["url"]
        if av.get("file_key"):
            return f"/api/uploads/avatars/{av['file_key']}"
    flat = user.get("avatar_url")
    if flat and "koodh-avatar" not in str(flat):
        return flat
    return None


# Fields to fetch from db.users when you need avatar_url_of().
AVATAR_FIELDS = {"avatar": 1, "avatar_url": 1}
