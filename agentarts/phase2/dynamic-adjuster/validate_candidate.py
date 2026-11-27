"""Offline/internal A3 candidate checks; no transport or persistence."""
from datetime import date


def validate_candidate(candidate, context):
    def require(condition, message):
        if not condition:
            raise ValueError(message)

    def integer(value):
        return isinstance(value, int) and not isinstance(value, bool)

    def day(value):
        require(isinstance(value, str), "date must be a string")
        try:
            parsed = date.fromisoformat(value)
        except ValueError:
            raise ValueError("invalid date") from None
        require(parsed.isoformat() == value, "date must use YYYY-MM-DD")
        return parsed

    require(isinstance(candidate, dict) and set(candidate) == {
        "outcome", "summary", "reasons", "questions", "assignments"
    }, "invalid candidate fields")
    outcome = candidate["outcome"]
    require(outcome in ("feasible", "infeasible", "needs_clarification"), "invalid outcome")
    require(isinstance(candidate["summary"], str) and 0 < len(candidate["summary"].strip()) <= 2000,
            "invalid summary")
    for field in ("reasons", "questions"):
        require(isinstance(candidate[field], list), "expected string array")
        for value in candidate[field]:
            require(isinstance(value, str) and 0 < len(value.strip()) <= 1000, "invalid explanation")
    require(isinstance(candidate["assignments"], list), "invalid assignments")
    if outcome != "feasible":
        require(not candidate["assignments"], "non-feasible candidate must not schedule")
        require(bool(candidate["questions"]) == (outcome == "needs_clarification"),
                "invalid questions for outcome")
        # Does not prove semantic completeness or the impossibility of all schedules.
        return candidate
    require(not candidate["questions"], "feasible must not ask questions")
    require(context.get("tasks_complete") is True and
            context.get("occupancy_scope") == "other_goals_only", "unclear task/occupancy scope")
    require(integer(context.get("workspace_revision")) and context["workspace_revision"] >= 0,
            "invalid revision")
    today = day(context["current_date"])
    deadline = day(context["goal"]["deadline"])
    require(today <= deadline, "deadline has passed")
    tasks = {}
    for task in context["tasks"]:
        require(isinstance(task.get("id"), str) and task["id"] and task["id"] not in tasks,
                "missing or duplicate task id")
        require(task.get("goal_id") == context["goal"]["id"], "wrong goal ownership")
        remaining = task.get("remaining_minutes")
        require(integer(remaining) and 0 <= remaining <= 1440, "unknown or invalid remaining")
        status = task.get("execution_status")
        require(status in ("done", "todo", "partial", "unknown"), "blocked/invalid status needs review")
        require((status == "done") == (remaining == 0), "inconsistent completion state")
        tasks[task["id"]] = task
    budgets = {}
    for row in context["availability"]:
        date_value = day(row["date"])
        require(date_value not in budgets, "duplicate budget date")
        budget, occupied = row.get("available_minutes"), row.get("existing_occupancy_minutes")
        require(integer(budget) and 0 <= budget <= 1440 and integer(occupied) and occupied >= 0,
                "invalid or unknown budget/occupancy")
        if today <= date_value <= deadline:
            budgets[date_value] = max(0, budget - occupied)
    unfinished = {key for key, task in tasks.items() if task["execution_status"] != "done"}
    assigned, loads = set(), {}
    for assignment in candidate["assignments"]:
        require(isinstance(assignment, dict) and set(assignment) == {"task_id", "scheduled_date"},
                "only task id and scheduled date may be returned")
        task_id = assignment["task_id"]
        require(isinstance(task_id, str) and task_id in unfinished and task_id not in assigned,
                "unknown, completed or duplicate task")
        date_value = day(assignment["scheduled_date"])
        require(today <= date_value <= deadline, "assignment outside allowed dates")
        loads[date_value] = loads.get(date_value, 0) + tasks[task_id]["remaining_minutes"]
        require(loads[date_value] <= budgets.get(date_value, 0), "daily capacity exceeded")
        assigned.add(task_id)
    require(assigned == unfinished, "unfinished task coverage mismatch")
    return candidate
