"""首条业务链路端到端测试：创建目标 → 生成草案 → 接受 → 重新读取。

同时覆盖拒绝、容量不足、版本冲突、重复接受等关键负向路径。
日期固定在 2026-11-16 至 2026-11-22，与当前 Asia/Shanghai 日期一致。
"""
from __future__ import annotations

from fastapi.testclient import TestClient

API = "/api/v1"


def _budget(days: int, start: int = 16, minutes: int = 30) -> list[dict]:
    return [
        {"date": f"2026-11-{start + i}", "available_minutes": minutes}
        for i in range(days)
    ]


def _create_goal(client: TestClient, days: int = 7, minutes: int = 30) -> str:
    payload = {
        "base_revision": 0,
        "title": "课程期末复习",
        "description": "六个复习单元。",
        "deadline": "2026-11-22",
        "available_minutes_by_date": _budget(days, minutes=minutes),
        "replace_existing_budget": False,
    }
    r = client.post(f"{API}/goals", json=payload)
    assert r.status_code == 201, r.text
    return r.json()["data"]["goal"]["id"]


def _generate(client: TestClient, goal_id: str, revision: int = 1) -> dict:
    r = client.post(
        f"{API}/goals/{goal_id}/proposals",
        json={"base_revision": revision, "kind": "initial"},
    )
    assert r.status_code == 201, r.text
    return r.json()["data"]


def test_health(client: TestClient) -> None:
    r = client.get(f"{API}/health")
    assert r.status_code == 200
    assert r.json()["data"]["status"] == "ok"


def test_full_initial_flow(client: TestClient) -> None:
    goal_id = _create_goal(client)

    # 草案：模拟模式，6 个 30 分钟任务可行
    proposal = _generate(client, goal_id)
    proposal_id = proposal["id"]
    assert proposal["outcome"] == "feasible"
    assert proposal["can_accept"] is True
    assert len(proposal["changes"]) == 6
    assert proposal["capacity"]["deficit_minutes"] == 0
    assert proposal["provider"] == "mock"

    # 接受
    r = client.post(
        f"{API}/proposals/{proposal_id}/accept",
        json={"base_revision": 1},
    )
    assert r.status_code == 200, r.text
    assert r.json()["meta"]["revision"] == 2

    # 重新读取：目标激活、任务落库、首页/详情同源
    r = client.get(f"{API}/goals/{goal_id}")
    detail = r.json()["data"]
    assert detail["goal"]["status"] == "active"
    assert len(detail["tasks"]) == 6
    assert all(t["execution_status"] == "todo" for t in detail["tasks"])
    assert all(t["remaining_minutes"] == 30 for t in detail["tasks"])


def test_reject_does_not_change_plan(client: TestClient) -> None:
    goal_id = _create_goal(client)
    proposal = _generate(client, goal_id)

    r = client.post(
        f"{API}/proposals/{proposal['id']}/reject", json={}
    )
    assert r.status_code == 200
    assert r.json()["data"]["status"] == "rejected"

    detail = client.get(f"{API}/goals/{goal_id}").json()["data"]
    assert detail["tasks"] == []
    assert detail["goal"]["status"] == "draft"


def test_infeasible_when_capacity_short(client: TestClient) -> None:
    # 仅 2 天 × 30 分钟 = 60 容量，无法容纳 180 分钟工作
    goal_id = _create_goal(client, days=2)
    proposal = _generate(client, goal_id)

    assert proposal["outcome"] == "infeasible"
    assert proposal["can_accept"] is False
    assert proposal["changes"] == []
    assert proposal["capacity"]["deficit_minutes"] > 0

    # 不可接受草案，accept 应被拒绝
    r = client.post(
        f"{API}/proposals/{proposal['id']}/accept",
        json={"base_revision": 1},
    )
    assert r.status_code == 422


def test_revision_conflict(client: TestClient) -> None:
    r = client.post(
        f"{API}/goals",
        json={
            "base_revision": 99,  # 错误版本
            "title": "x",
            "deadline": "2026-11-22",
            "available_minutes_by_date": _budget(1),
            "replace_existing_budget": False,
        },
    )
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "REVISION_CONFLICT"


def test_double_accept_conflict(client: TestClient) -> None:
    goal_id = _create_goal(client)
    proposal = _generate(client, goal_id)
    proposal_id = proposal["id"]

    first = client.post(
        f"{API}/proposals/{proposal_id}/accept",
        json={"base_revision": 1},
    )
    assert first.status_code == 200

    second = client.post(
        f"{API}/proposals/{proposal_id}/accept",
        json={"base_revision": 1},
    )
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "PROPOSAL_NOT_PENDING"
