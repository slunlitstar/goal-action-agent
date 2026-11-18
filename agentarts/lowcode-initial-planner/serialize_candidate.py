import json


def main(args: dict) -> dict:
    # Platform format conversion only; not a substitute for backend validation.
    names = ("outcome", "summary", "reasons", "questions", "tasks")
    candidate = {name: args[name] for name in names}
    if candidate["outcome"] not in ("feasible", "infeasible", "needs_clarification"):
        raise ValueError("Invalid outcome")
    if not isinstance(candidate["summary"], str):
        raise ValueError("summary must be a string")
    for name in ("reasons", "questions", "tasks"):
        if not isinstance(candidate[name], list):
            raise ValueError(name + " must be an array")
    return {
        "candidate_json": json.dumps(
            candidate, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        )
    }
