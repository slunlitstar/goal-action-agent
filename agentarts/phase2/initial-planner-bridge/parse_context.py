import json


def main(args: dict) -> dict:
    # Format conversion only. No model, network, file access or business writes.
    raw = args.get("context_json")
    if not isinstance(raw, str) or not raw.strip() or len(raw) > 131072:
        raise ValueError("context_json must be a non-empty JSON string within the size limit")

    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("Duplicate JSON key")
            result[key] = value
        return result

    def reject_constant(value):
        raise ValueError("Non-finite JSON number")

    try:
        context = json.loads(raw, object_pairs_hook=unique_object,
                             parse_constant=reject_constant)
        # Also rejects overflow such as 1e999 without exposing the input.
        json.dumps(context, allow_nan=False)
    except (ValueError, TypeError, RecursionError, OverflowError):
        raise ValueError("context_json is invalid JSON") from None

    if not isinstance(context, dict):
        raise ValueError("context_json must encode the context object itself")
    for name in ("timezone", "current_date"):
        if not isinstance(context.get(name), str) or not context[name].strip():
            raise ValueError("Missing or invalid context date/timezone")
    revision = context.get("workspace_revision")
    if isinstance(revision, bool) or not isinstance(revision, int) or revision < 0:
        raise ValueError("Missing or invalid workspace_revision")
    if not isinstance(context.get("goal"), dict):
        raise ValueError("Missing or invalid goal object")
    if not isinstance(context.get("availability"), list):
        raise ValueError("Missing or invalid availability array")
    # Preserve all supplied fields; backend remains responsible for business validation.
    return {"context": context}
