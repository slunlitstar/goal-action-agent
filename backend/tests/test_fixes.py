"""6 个既有缺陷修复的回归测试（任务 #16）。

对齐队长 2026-11-23 文档“至少验证一次”的场景：
- 聊天：否定完成不判 done、部分完成保留剩余、投入未说保持 null、
  “明天没时间”给明天 0 建议且不写库；
- 容量：其他目标占满时本目标再排被拦、remaining=null 不崩溃且不谎称充足；
- 编号：同名任务按真实编号匹配、伪造编号被拒。

无真实网络：聊天走 mock 规则；容量用 ORM 预置数据 + 服务层/接口复核。
"""
from __future__ import annotations

import uuid
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.adapters.base import InternalPlanCandidate, InternalPlannerTask
from app.adapters.mock import MockAdapter
from app.db.models import AvailabilityDay, Goal, Task
from app.db.session import SessionLocal
from app.schemas.proposal import ProposalGenerate  # noqa: F401
from app.services import proposals as prop_service
from tests.test_round2_core import API, _active_plan


# ---------------- ORM 种子辅助 ----------------

def _u() -> str:
    return str(uuid.uuid4())


def _goal(db, gid, status="active", deadline=date(2026, 11, 22)) -> None:
    db.add(Goal(id=gid, title=f"目标{gid}", description="",
                 deadline=deadline, status=status))


def _budget(db, day, minutes) -> None:
    db.add(AvailabilityDay(id=_u(), day_date=day, available_minutes=minutes))


def _task(db, tid, gid, title, est, rem, status, day) -> None:
    db.add(Task(id=tid, goal_id=gid, title=title, estimated_minutes=est,
                 remaining_minutes=rem, execution_status=status,
                 scheduled_date=day, required=True))


# ================= 缺陷 4：否定/部分/完成 =================

def test_chat_not_done_is_not_marked_done(client: TestClient) -> None:
    goal_id, tasks = _active_plan(client)  # revision 2
    r = client.post(
        f"{API}/goals/{goal_id}/messages",
        json={"base_revision": 2, "text": "还没完成", "task_id": tasks[0]["id"]},
    )
    assert r.status_code == 201, r.text
    data = r.json()["data"]
    # 不得返回 done 反馈卡，而是澄清
    assert data["feedback_suggestion"] is None
    assert data["clarification"] is not None


def test_chat_partial_keeps_remaining(client: TestClient) -> None:
    goal_id, tasks = _active_plan(client)
    r = client.post(
        f"{API}/goals/{goal_id}/messages",
        json={"base_revision": 2, "text": "还剩15分钟", "task_id": tasks[0]["id"]},
    )
    suggestion = r.json()["data"]["feedback_suggestion"]
    assert suggestion["execution_status"] == "partial"
    assert suggestion["remaining_minutes"] == 15


# ================= 缺陷 5：投入不自动填 =================

def test_chat_done_spent_keeps_null(client: TestClient) -> None:
    goal_id, tasks = _active_plan(client)
    r = client.post(
        f"{API}/goals/{goal_id}/messages",
        json={"base_revision": 2, "text": "做完了", "task_id": tasks[0]["id"]},
    )
    suggestion = r.json()["data"]["feedback_suggestion"]
    assert suggestion["execution_status"] == "done"
    assert suggestion["remaining_minutes"] == 0
    assert suggestion["spent_minutes"] is None


def test_chat_done_with_explicit_spent(client: TestClient) -> None:
    goal_id, tasks = _active_plan(client)
    r = client.post(
        f"{API}/goals/{goal_id}/messages",
        json={"base_revision": 2, "text": "做完了，用了45分钟",
              "task_id": tasks[0]["id"]},
    )
    suggestion = r.json()["data"]["feedback_suggestion"]
    assert suggestion["spent_minutes"] == 45


# ================= 缺陷 6：“没空” =================

def test_chat_tomorrow_no_time_zero_suggestion(client: TestClient) -> None:
    goal_id, _tasks = _active_plan(client)
    r = client.post(
        f"{API}/goals/{goal_id}/messages",
        json={"base_revision": 2, "text": "明天没时间"},
    )
    data = r.json()["data"]
    suggestions = data["availability_suggestion"]
    assert len(suggestions) == 1
    # 跨日正确：业务“明天”，且为 0 分钟（不自行补 60）
    from app.services.messages import server_now
    tomorrow = server_now().date() + timedelta(days=1)
    assert suggestions[0]["date"] == str(tomorrow)
    assert suggestions[0]["available_minutes"] == 0


# ================= 缺陷 1：其他目标占用 =================

def test_adjust_blocks_when_other_goal_fills_capacity(client: TestClient) -> None:
    today = date(2026, 11, 16)
    d17 = date(2026, 11, 17)
    with SessionLocal() as db:
        _budget(db, d17, 30)
        _goal(db, "g1")
        _goal(db, "g2")
        _task(db, "t1", "g1", "本目标任务", 15, 15, "partial", today)
        _task(db, "t2", "g2", "其他目标任务", 30, 30, "todo", d17)
        db.commit()

    with SessionLocal() as db:
        g1 = db.get(Goal, "g1")
        _capacity, conflicts = prop_service._adjust_capacity(
            db, g1, {"t1": d17}, today, {d17: 30}
        )
        codes = [c["code"] for c in conflicts]
        # 30（他占）+ 15（本排）= 45 > 30，必须拦住
        assert "DAILY_CAPACITY_EXCEEDED" in codes


# ================= 缺陷 2：remaining=null =================

def test_own_unknown_remaining_flagged_not_zero(client: TestClient) -> None:
    today = date(2026, 11, 16)
    d17 = date(2026, 11, 17)
    with SessionLocal() as db:
        _budget(db, d17, 30)
        _goal(db, "g1")
        _task(db, "t1", "g1", "受阻任务", 30, None, "blocked", d17)
        db.commit()

    with SessionLocal() as db:
        g1 = db.get(Goal, "g1")
        _capacity, conflicts = prop_service._adjust_capacity(
            db, g1, {}, today, {d17: 30}
        )
        assert "WORKLOAD_UNKNOWN" in [c["code"] for c in conflicts]


def test_other_goal_unknown_remaining_not_feasible(client: TestClient) -> None:
    today = date(2026, 11, 16)
    d17 = date(2026, 11, 17)
    with SessionLocal() as db:
        _budget(db, d17, 30)
        _goal(db, "g1")
        _goal(db, "g2")
        _task(db, "t1", "g1", "本目标任务", 15, 15, "partial", today)
        # 其他目标剩余量未知，不能当 0 而声称还能排
        _task(db, "t2", "g2", "其他目标任务", 30, None, "blocked", d17)
        db.commit()

    with SessionLocal() as db:
        g1 = db.get(Goal, "g1")
        _capacity, conflicts = prop_service._adjust_capacity(
            db, g1, {"t1": d17}, today, {d17: 30}
        )
        assert "WORKLOAD_UNKNOWN" in [c["code"] for c in conflicts]


# ================= 缺陷 3：按编号匹配 =================

def test_same_name_tasks_matched_by_id(client: TestClient) -> None:
    d17 = date(2026, 11, 17)
    d18 = date(2026, 11, 18)
    with SessionLocal() as db:
        _budget(db, d17, 60)
        _budget(db, d18, 60)
        _goal(db, "g1")
        # 两条同名、不同编号的任务
        _task(db, "ta", "g1", "同名任务", 15, 15, "partial", d17)
        _task(db, "tb", "g1", "同名任务", 15, 15, "partial", d17)
        db.commit()

    r = client.post(
        f"{API}/goals/g1/proposals",
        json={"base_revision": 0, "kind": "adjust"},
    )
    assert r.status_code == 201, r.text
    changes = r.json()["data"]["changes"]
    # 两条都被保留且按编号对应，没有相互覆盖
    assert sorted(c["task_id"] for c in changes) == ["ta", "tb"]
    for change in changes:
        assert change["after"]["id"] == change["task_id"]


def test_forged_task_id_rejected(client: TestClient, monkeypatch) -> None:
    d17 = date(2026, 11, 17)
    with SessionLocal() as db:
        _budget(db, d17, 60)
        _goal(db, "g1")
        _task(db, "ta", "g1", "真实任务", 15, 15, "partial", d17)
        db.commit()

    forged = InternalPlanCandidate(
        outcome="feasible", summary="x", reasons=[], questions=[],
        tasks=[InternalPlannerTask(
            task_id="forged-id", title="x", estimated_minutes=15,
            scheduled_date=d17, required=True)],
        total_required_minutes=15,
    )

    async def _fake_plan(self, context):
        return forged

    monkeypatch.setattr(MockAdapter, "generate_adjustment_plan", _fake_plan)
    r = client.post(
        f"{API}/goals/g1/proposals",
        json={"base_revision": 0, "kind": "adjust"},
    )
    # 伪造编号在本目标查无此任务：外部失败，不保存草案
    assert r.status_code == 502
    assert r.json()["error"]["code"] == "EXTERNAL_FAILURE"
