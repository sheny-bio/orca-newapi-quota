"""Parse cc-switch groups without returning unrelated credentials to the worker."""
import json
import sys
import tomllib

try:
    groups = tomllib.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
except (UnicodeDecodeError, tomllib.TOMLDecodeError):
    sys.exit(65)

sites = []
for name, group in groups.items():
    if not isinstance(group, dict):
        continue
    provider = group.get("TQM_PROVIDER", "")
    if not isinstance(provider, str) or provider.strip().lower() not in ("", "newapi"):
        continue
    if not provider.strip() and not {"TQM_TOKEN", "TQM_USER_ID", "TQM_ACCOUNT_NAME"} & group.keys():
        continue
    fields = {key: value for key, value in group.items() if isinstance(value, str)}
    uid = group.get("TQM_USER_ID")
    sites.append({
        "name": name,
        "label": fields.get("TQM_ACCOUNT_NAME"),
        "base": fields.get("ANTHROPIC_BASE_URL"),
        "uid": uid if type(uid) in (int, str) else None,
        "token": fields.get("TQM_TOKEN"),
    })

json.dump(sites, sys.stdout)
