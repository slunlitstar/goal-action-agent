import copy
import json
import unittest
from pathlib import Path

from validate_candidate import validate_candidate


class AdjustmentChecks(unittest.TestCase):
    def setUp(self):
        base = Path(__file__).parent / "examples"
        self.context = json.loads((base / "normal.context.json").read_text(encoding="utf-8"))
        self.candidate = json.loads((base / "normal.expected.json").read_text(encoding="utf-8"))

    def test_normal_and_no_mutation(self):
        before = copy.deepcopy(self.context)
        validate_candidate(self.candidate, self.context)
        self.assertEqual(self.context, before)

    def test_done_cannot_be_reopened(self):
        self.candidate["assignments"].append({"task_id": self.context["tasks"][0]["id"],
                                               "scheduled_date": "2026-11-21"})
        with self.assertRaises(ValueError):
            validate_candidate(self.candidate, self.context)

    def test_missing_duplicate_or_foreign_task(self):
        for change in ("missing", "duplicate", "foreign"):
            with self.subTest(change=change):
                candidate = copy.deepcopy(self.candidate)
                if change == "missing":
                    candidate["assignments"].pop()
                elif change == "duplicate":
                    candidate["assignments"].append(candidate["assignments"][0].copy())
                else:
                    candidate["assignments"][0]["task_id"] = "other-goal-task"
                with self.assertRaises(ValueError):
                    validate_candidate(candidate, self.context)

    def test_shared_capacity_and_zero_budget(self):
        for date_value in ("2026-11-20", "2026-11-21", "2026-11-23"):
            with self.subTest(date=date_value):
                candidate = copy.deepcopy(self.candidate)
                candidate["assignments"][1]["scheduled_date"] = date_value
                with self.assertRaises(ValueError):
                    validate_candidate(candidate, self.context)

    def test_date_range_and_missing_day(self):
        for value in ("2026-11-19", "2026-11-24", "2026-11-31", "20261121"):
            with self.subTest(date=value):
                candidate = copy.deepcopy(self.candidate)
                candidate["assignments"][0]["scheduled_date"] = value
                with self.assertRaises(ValueError):
                    validate_candidate(candidate, self.context)
        self.context["availability"] = self.context["availability"][2:]
        with self.assertRaises(ValueError):
            validate_candidate(self.candidate, self.context)

    def test_no_fact_changes_or_splitting(self):
        self.candidate["assignments"][0]["remaining_minutes"] = 5
        with self.assertRaises(ValueError):
            validate_candidate(self.candidate, self.context)

    def test_explicit_scope_and_complete_tasks_required(self):
        for field, value in (("occupancy_scope", "all_goals"), ("occupancy_scope", None),
                             ("tasks_complete", False)):
            with self.subTest(field=field, value=value):
                context = copy.deepcopy(self.context)
                context[field] = value
                with self.assertRaises(ValueError):
                    validate_candidate(self.candidate, context)

    def test_unknown_remaining_boolean_and_blocked(self):
        for value in (None, True, 0):
            with self.subTest(remaining=value):
                context = copy.deepcopy(self.context)
                context["tasks"][1]["remaining_minutes"] = value
                with self.assertRaises(ValueError):
                    validate_candidate(self.candidate, context)
        self.context["tasks"][1]["execution_status"] = "blocked"
        with self.assertRaises(ValueError):
            validate_candidate(self.candidate, self.context)

    def test_unknown_occupancy_and_duplicate_budget(self):
        self.context["availability"][1].pop("existing_occupancy_minutes")
        with self.assertRaises(ValueError):
            validate_candidate(self.candidate, self.context)
        self.context["availability"][1]["existing_occupancy_minutes"] = 15
        self.context["availability"].append(self.context["availability"][1].copy())
        with self.assertRaises(ValueError):
            validate_candidate(self.candidate, self.context)

    def test_wrong_task_ownership(self):
        self.context["tasks"][1]["goal_id"] = "foreign-goal"
        with self.assertRaises(ValueError):
            validate_candidate(self.candidate, self.context)

    def test_nonfeasible_branch_shapes(self):
        for outcome, questions in (("infeasible", []), ("needs_clarification", ["还剩多少时间？"])):
            candidate = {"outcome": outcome, "summary": "待确认", "reasons": [],
                         "questions": questions, "assignments": []}
            validate_candidate(candidate, self.context)
            candidate["assignments"] = self.candidate["assignments"]
            with self.assertRaises(ValueError):
                validate_candidate(candidate, self.context)

    def test_finished_goal_needs_no_assignments(self):
        self.context["tasks"] = [self.context["tasks"][0]]
        self.candidate["assignments"] = []
        validate_candidate(self.candidate, self.context)


if __name__ == "__main__":
    unittest.main()
