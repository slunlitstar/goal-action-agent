"""Offline full HTTP/adapter/SSE/DB integration; no credentials or paid calls."""
import asyncio
import io
import json
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from email.message import Message
from pathlib import Path
from urllib.error import HTTPError
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from app.adapters.factory import get_planner
from app.adapters.lowcode import LowcodeAdapter, client_module
from app.core.config import get_settings
from app.core.errors import NotConfiguredError
from app.db.models import AvailabilityDay, Goal, PlanProposal, Task, WorkspaceState
from app.db.session import SessionLocal
from app.services import proposals

API = "/api/v1"
FIXTURES = Path(__file__).resolve().parents[2] / "agentarts/lowcode-initial-planner/examples"


def fixture(name):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def create(client, name="normal"):
    context = fixture(name + ".input.json")["context"]
    res = client.post(API + "/goals", json={
        "base_revision": 0, **context["goal"], "replace_existing_budget": False,
        "available_minutes_by_date": [{"date": d["date"], "available_minutes": d["available_minutes"]}
                                      for d in context["availability"]],
    })
    assert res.status_code == 201, res.text
    goal_id = res.json()["data"]["goal"]["id"]
    # Other-goal unfinished tasks consume shared capacity; done tasks do not.
    with SessionLocal() as db:
        other = Goal(title="已有目标", deadline=date(2026, 11, 18), status="active")
        db.add(other)
        db.flush()
        for d in context["availability"]:
            db.add(Task(goal_id=other.id, title="已有占用", estimated_minutes=30,
                        remaining_minutes=30, execution_status="todo", scheduled_date=date.fromisoformat(d["date"])))
        db.add(Task(goal_id=other.id, title="已完成", estimated_minutes=100,
                    remaining_minutes=0, execution_status="done", scheduled_date=date(2026, 11, 17)))
        db.add(AvailabilityDay(day_date=date(2026, 11, 16), available_minutes=1440))
        db.add(AvailabilityDay(day_date=date(2026, 11, 19), available_minutes=1440))
        db.commit()
    return goal_id


@pytest.fixture
def lowcode(monkeypatch, tmp_path):
    settings = get_settings()
    config = tmp_path / "lowcode.json"
    config.write_text(json.dumps({"auth_type": "api_key", "invoke_url": "https://workflow.example/runtimes/test/invocations",
                                  "api_key": "test-only-fake-key"}), encoding="utf-8")
    monkeypatch.setattr(settings, "planner_provider", "lowcode")
    monkeypatch.setattr(settings, "lowcode_config_file", str(config))
    now = datetime(2026, 11, 17, 10, tzinfo=ZoneInfo("Asia/Shanghai"))
    monkeypatch.setattr(proposals, "server_now", lambda: now)
    module = client_module()
    original = module.LowcodeInitialPlanner
    state = {"calls": [], "branch": "normal", "failure": False, "on_call": None}

    class Response(io.BytesIO):
        status = 200
        headers = Message()
        headers["Content-Type"] = "text/event-stream"

    class Opener:
        def open(self, req, timeout):
            state["calls"].append(json.loads(req.data))
            if state["on_call"]:
                state["on_call"]()
            if state["failure"]:
                if state["failure"] == "timeout":
                    raise TimeoutError("test-only-fake-key")
                raise HTTPError(req.full_url, 500, "test-only-fake-key", {}, None)
            candidate = fixture(state["branch"] + ".api.candidate.json")
            if "candidate" in state:
                candidate = state["candidate"]
            final = {"event": "workflow_finished", "data": {"status": {"code": 1, "desc": "succeeded"},
                     "outputs": {"responseContent": json.dumps(candidate, ensure_ascii=False)}}}
            body = "data: " + json.dumps(final, ensure_ascii=False) + '\n\ndata: {"event":"end","data":{}}\n\n'
            return Response(body.encode())

    monkeypatch.setattr(module, "LowcodeInitialPlanner", lambda config: original(config, opener=Opener()))
    return state


@pytest.mark.parametrize("branch,outcome", [("normal", "feasible"), ("infeasible", "infeasible"),
                                           ("clarification", "needs_clarification")])
def test_three_branches_through_real_adapter(client, lowcode, branch, outcome):
    lowcode["branch"] = branch
    goal_id = create(client, branch)
    key = str(uuid.uuid4())
    response = client.post(f"{API}/goals/{goal_id}/proposals", headers={"Idempotency-Key": key},
                           json={"base_revision": 1, "kind": "initial"})
    assert response.status_code == 201, response.text
    proposal = response.json()["data"]
    assert proposal["outcome"] == outcome
    assert response.json()["meta"]["provider"] == "agentarts"
    assert response.json()["meta"]["simulated"] is False
    assert proposal["capacity"]["available_minutes"] == 90  # excludes past/post-deadline budgets
    context = lowcode["calls"][0]["inputs"]["context"]
    assert len(context["availability"]) == 2
    assert [d["existing_occupancy_minutes"] for d in context["availability"]] == [30, 30]
    assert client.get(f"{API}/goals/{goal_id}").json()["data"]["tasks"] == []
    again = client.post(f"{API}/goals/{goal_id}/proposals", headers={"Idempotency-Key": key},
                        json={"base_revision": 1, "kind": "initial"})
    assert again.json() == response.json()
    assert len(lowcode["calls"]) == 1
    if branch == "normal":
        assert proposal["can_accept"] is True
        assert len(proposal["changes"]) == 3
        accepted = client.post(f"{API}/proposals/{proposal['id']}/accept", json={"base_revision": 1})
        assert accepted.status_code == 200, accepted.text
        reread = client.get(f"{API}/proposals/{proposal['id']}").json()["data"]
        assert reread["status"] == "accepted" and reread["applied_revision"] == 2
        assert len(client.get(f"{API}/goals/{goal_id}").json()["data"]["tasks"]) == 3
        history = client.get(f"{API}/goals/{goal_id}/changes").json()["data"]["changes"]
        assert len(history) == 1 and history[0]["revision"] == 2
        assert history[0]["action"] == "initial_plan_accepted"
        assert len(client.get(API + "/dashboard").json()["data"]["goals"]) == 2
    else:
        assert not proposal["can_accept"] and not proposal["changes"]
        assert proposal["capacity"]["conflicts"][0]["code"] == "WORKLOAD_UNKNOWN"
        for q in fixture(branch + ".api.candidate.json")["questions"]:
            assert any(q in reason for reason in proposal["reasons"])
        assert client.post(f"{API}/proposals/{proposal['id']}/accept", json={"base_revision": 1}).status_code == 422
        rejected = client.post(f"{API}/proposals/{proposal['id']}/reject", json={})
        assert rejected.status_code == 200
        assert client.get(f"{API}/proposals/{proposal['id']}").json()["data"]["status"] == "rejected"


def test_upstream_failure_never_falls_back_or_retries(client, lowcode):
    goal_id = create(client)
    lowcode["failure"] = True
    key = str(uuid.uuid4())
    for _ in range(2):
        res = client.post(f"{API}/goals/{goal_id}/proposals", headers={"Idempotency-Key": key},
                          json={"base_revision": 1, "kind": "initial"})
        assert res.status_code == 502 and "test-only-fake-key" not in res.text
    assert len(lowcode["calls"]) == 1
    with SessionLocal() as db:
        assert db.scalars(select(PlanProposal)).all() == []
        assert db.get(WorkspaceState, 1).revision == 1


def test_change_during_remote_call_does_not_save_stale_proposal(client, lowcode):
    goal_id = create(client)
    def concurrent_write():
        with SessionLocal() as db:
            state = db.get(WorkspaceState, 1)
            state.revision += 1
            db.commit()  # succeeds: generation is not holding a DB write lock
    lowcode["on_call"] = concurrent_write
    res = client.post(f"{API}/goals/{goal_id}/proposals", json={"base_revision": 1, "kind": "initial"})
    assert res.status_code == 409
    with SessionLocal() as db:
        assert db.scalars(select(PlanProposal)).all() == []


def test_expired_dates_rejected_at_accept(client, lowcode, monkeypatch):
    goal_id = create(client)
    proposal = client.post(f"{API}/goals/{goal_id}/proposals", json={"base_revision": 1, "kind": "initial"}).json()["data"]
    monkeypatch.setattr(proposals, "server_now", lambda: datetime(2026, 11, 18, 10, tzinfo=ZoneInfo("Asia/Shanghai")))
    res = client.post(f"{API}/proposals/{proposal['id']}/accept", json={"base_revision": 1})
    assert res.status_code == 409 and res.json()["error"]["code"] == "DATE_OUT_OF_RANGE"
    assert client.get(f"{API}/goals/{goal_id}").json()["data"]["tasks"] == []


@pytest.mark.parametrize("invalid", ["boolean_minutes", "overlong_summary", "overlong_reason"])
def test_invalid_candidate_rejected_before_persistence(client, lowcode, invalid):
    goal_id = create(client)
    lowcode["candidate"] = fixture("normal.api.candidate.json")
    if invalid == "boolean_minutes":
        lowcode["candidate"]["tasks"][0]["estimated_minutes"] = True
    elif invalid == "overlong_summary":
        lowcode["candidate"]["summary"] = "x" * 2001
    else:
        lowcode["candidate"]["reasons"] = ["x" * 1001]
    res = client.post(f"{API}/goals/{goal_id}/proposals", json={"base_revision": 1, "kind": "initial"})
    assert res.status_code == 502
    with SessionLocal() as db:
        assert db.scalars(select(PlanProposal)).all() == []


def test_provider_configuration_is_explicit(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "planner_provider", "typo")
    with pytest.raises(NotConfiguredError):
        get_planner(settings)
    monkeypatch.setattr(settings, "planner_provider", "lowcode")
    monkeypatch.setattr(settings, "lowcode_config_file", "")
    with pytest.raises(NotConfiguredError):
        asyncio.run(get_planner(settings).generate_initial_plan({}))


def test_lowcode_runs_off_event_loop(lowcode, monkeypatch):
    main_thread = threading.get_ident()
    seen = []
    lowcode["on_call"] = lambda: seen.append(threading.get_ident())
    context = fixture("normal.input.json")["context"]
    result = asyncio.run(LowcodeAdapter(get_settings()).generate_initial_plan(context))
    assert result.outcome == "feasible" and seen[0] != main_thread


def test_idempotency_mismatch_does_not_create_second_goal(client):
    key = str(uuid.uuid4())
    body = {"base_revision": 0, "title": "x", "deadline": "2026-11-18",
            "available_minutes_by_date": [{"date": "2026-11-18", "available_minutes": 30}],
            "replace_existing_budget": False}
    first = client.post(API + "/goals", json=body, headers={"Idempotency-Key": key})
    assert first.status_code == 201
    assert client.post(API + "/goals", json=body, headers={"Idempotency-Key": key}).json() == first.json()
    body["title"] = "different"
    res = client.post(API + "/goals", json=body, headers={"Idempotency-Key": key})
    assert res.status_code == 409 and res.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"
    assert len(client.get(API + "/goals").json()["data"]["goals"]) == 1


def test_password_gate_and_logout(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "access_password", "temporary-test-password")
    assert client.get(API + "/session").json()["data"]["authenticated"] is False
    assert client.get(API + "/goals").status_code == 401
    assert client.post(API + "/session", json={"password": "wrong"}).status_code == 401
    login = client.post(API + "/session", json={"password": "temporary-test-password"})
    assert login.status_code == 200 and "HttpOnly" in login.headers["set-cookie"]
    assert client.get(API + "/goals").status_code == 200
    assert client.delete(API + "/session").status_code == 200
    assert client.get(API + "/goals").status_code == 401


def test_production_without_password_is_closed(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "app_env", "production")
    assert client.get(API + "/goals").status_code == 503


def test_cross_origin_mutation_denied(client):
    assert client.post(API + "/session", json={"password": ""}, headers={"Origin": "https://other.example"}).status_code == 403


def test_timeout_is_504_not_a_mock_plan(client, lowcode):
    goal_id = create(client)
    lowcode["failure"] = "timeout"
    res = client.post(f"{API}/goals/{goal_id}/proposals", json={"base_revision": 1, "kind": "initial"})
    assert res.status_code == 504 and "test-only-fake-key" not in res.text
    assert len(lowcode["calls"]) == 1


def test_accept_rechecks_capacity_even_without_revision_change(client, lowcode):
    goal_id = create(client)
    prop = client.post(f"{API}/goals/{goal_id}/proposals", json={"base_revision": 1, "kind": "initial"}).json()["data"]
    with SessionLocal() as db:
        day = db.scalar(select(AvailabilityDay).where(AvailabilityDay.day_date == date(2026, 11, 17)))
        day.available_minutes = 30
        db.commit()
    res = client.post(f"{API}/proposals/{prop['id']}/accept", json={"base_revision": 1})
    assert res.status_code == 409 and res.json()["error"]["code"] == "CAPACITY_CONFLICT"
    assert client.get(f"{API}/goals/{goal_id}").json()["data"]["tasks"] == []


def test_same_key_in_flight_calls_model_once(client, lowcode):
    goal_id = create(client)
    entered, release = threading.Event(), threading.Event()
    def wait_for_release():
        entered.set()
        assert release.wait(10)
    lowcode["on_call"] = wait_for_release
    key = str(uuid.uuid4())
    def request():
        return client.post(f"{API}/goals/{goal_id}/proposals", headers={"Idempotency-Key": key},
                           json={"base_revision": 1, "kind": "initial"})
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(request)
        try:
            assert entered.wait(10)
            second = request()
            assert second.status_code == 409 and second.json()["error"]["code"] == "REQUEST_IN_PROGRESS"
        finally:
            release.set()
        assert first.result(timeout=10).status_code == 201
    assert len(lowcode["calls"]) == 1


def test_duplicate_budget_dates_are_422_not_database_error(client):
    res = client.post(API + "/goals", json={"base_revision": 0, "title": "x", "deadline": "2026-11-18",
        "available_minutes_by_date": [{"date": "2026-11-18", "available_minutes": 30}] * 2,
        "replace_existing_budget": False})
    assert res.status_code == 422
    assert client.get(API + "/goals").json()["data"]["goals"] == []


def test_passwordless_development_rejects_nonlocal_host(client):
    assert client.get(API + "/goals", headers={"Host": "untrusted.example"}).status_code == 401
