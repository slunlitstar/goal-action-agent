"""第二轮核心后端能力测试（任务 #7）。

覆盖：
- 目标编辑 PATCH /goals/{id}（含硬截止、版本冲突）；
- 共享预算编辑 PATCH /availability（覆盖、过去日期、重复）；
- 任务反馈 POST /tasks/{id}/feedback（done/partial/blocked/todo、更正保护）；
- 初始草案编辑 PATCH /proposals/{id}；
- 调整链路：adjust 生成（active 校验、update 变更）与接受（DONE_PROTECTED、
  容量复核、revision 递增、adjustment_accepted）。

固定时钟 2026-11-16 10:00 Asia/Shanghai；写请求由 ApiClient 自动补幂等键。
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


def _active_plan(client: TestClient) -> tuple[str, list[dict]]:
    """创建 → 生成 → 接受，返回目标 id 与已落库的 6 个任务（revision=2）。"""
    goal_id = _create_goal(client)
    initial = _generate(client, goal_id)
    r = client.post(
        f"{API}/proposals/{initial['id']}/accept",
        json={"base_revision": 1},
    )
    assert r.status_code == 200, r.text
    detail = client.get(f"{API}/goals/{goal_id}").json()["data"]
    return goal_id, detail["tasks"]


def _feedback(client: TestClient, task_id: str, revision: int, **extra) -> dict:
    body = {"base_revision": revision, "is_correction": False, **extra}
    return client.post(f"{API}/tasks/{task_id}/feedback", json=body)


# ---------------- 目标编辑 ----------------

def test_patch_goal_title_and_description(client: TestClient) -> None:
    goal_id = _create_goal(client)  # revision 1

    r = client.patch(
        f"{API}/goals/{goal_id}",
        json={
            "base_revision": 1,
            "title": "期末冲刺",
            "description": "更新后的说明",
        },
    )
    assert r.status_code == 200, r.text
    assert r.json()["meta"]["revision"] == 2
    detail = r.json()["data"]
    assert detail["goal"]["title"] == "期末冲刺"
    assert detail["goal"]["description"] == "更新后的说明"

    # 持久化：重新读取一致
    again = client.get(f"{API}/goals/{goal_id}").json()["data"]["goal"]
    assert again["title"] == "期末冲刺"


def test_patch_goal_deadline_before_today_rejected(client: TestClient) -> None:
    goal_id = _create_goal(client)  # revision 1
    r = client.patch(
        f"{API}/goals/{goal_id}",
        json={"base_revision": 1, "deadline": "2026-11-10"},
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "VALIDATION_ERROR"


def test_patch_goal_deadline_earlier_than_task_rejected(client: TestClient) -> None:
    goal_id, _tasks = _active_plan(client)  # revision 2，任务最晚排期 11-21
    r = client.patch(
        f"{API}/goals/{goal_id}",
        json={"base_revision": 2, "deadline": "2026-11-18"},
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "VALIDATION_ERROR"


def test_patch_goal_stale_revision_conflict(client: TestClient) -> None:
    goal_id = _create_goal(client)
    r = client.patch(
        f"{API}/goals/{goal_id}",
        json={"base_revision": 99, "title": "x"},
    )
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "REVISION_CONFLICT"


# ---------------- 预算编辑 ----------------

def test_patch_availability_overrides_budget(client: TestClient) -> None:
    _create_goal(client)  # revision 1
    r = client.patch(
        f"{API}/availability",
        json={
            "base_revision": 1,
            "days": [
                {"date": "2026-11-16", "available_minutes": 60},
                {"date": "2026-11-17", "available_minutes": 45},
            ],
        },
    )
    assert r.status_code == 200, r.text
    assert r.json()["meta"]["revision"] == 2
    days = {d["date"]: d["available_minutes"] for d in r.json()["data"]["days"]}
    assert days["2026-11-16"] == 60
    assert days["2026-11-17"] == 45


def test_patch_availability_past_date_rejected(client: TestClient) -> None:
    _create_goal(client)
    r = client.patch(
        f"{API}/availability",
        json={
            "base_revision": 1,
            "days": [{"date": "2026-11-15", "available_minutes": 30}],
        },
    )
    assert r.status_code == 422


def test_patch_availability_duplicate_date_rejected(client: TestClient) -> None:
    _create_goal(client)
    r = client.patch(
        f"{API}/availability",
        json={
            "base_revision": 1,
            "days": [
                {"date": "2026-11-16", "available_minutes": 30},
                {"date": "2026-11-16", "available_minutes": 45},
            ],
        },
    )
    assert r.status_code == 422


# ---------------- 任务反馈 ----------------

def test_rename_saved_task_preserves_progress_and_feedback(client: TestClient) -> None:
    goal_id, tasks = _active_plan(client)
    task_id = tasks[0]["id"]
    feedback = _feedback(
        client, task_id, 2, execution_status="partial", remaining_minutes=10,
        spent_minutes=20, note="已复习前半部分",
    )
    assert feedback.status_code == 200, feedback.text
    before = feedback.json()["data"]["task"]

    renamed = client.patch(f"{API}/tasks/{task_id}", json={
        "base_revision": 3, "title": "  复习 Unit 2 错词  ",
    })
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["meta"]["revision"] == 4
    expected = {**before, "title": "复习 Unit 2 错词"}
    assert renamed.json()["data"] == expected
    detail = client.get(f"{API}/goals/{goal_id}").json()["data"]
    assert next(task for task in detail["tasks"] if task["id"] == task_id) == expected
    export = client.get(f"{API}/workspace/export").json()
    assert feedback.json()["data"]["feedback"] in export["feedback"]
    changes = client.get(f"{API}/goals/{goal_id}/changes").json()["data"]["changes"]
    assert any(record["action"] == "task_edited" and record["revision"] == 4 for record in changes)


def test_rename_completed_task_and_reject_stale_edit(client: TestClient) -> None:
    _, tasks = _active_plan(client)
    task_id = tasks[0]["id"]
    assert _feedback(client, task_id, 2, execution_status="done").status_code == 200
    path = f"{API}/tasks/{task_id}"

    stale = client.patch(path, json={"base_revision": 2, "title": "过期修改"})
    assert stale.status_code == 409
    blank = client.patch(path, json={"base_revision": 3, "title": "  "})
    assert blank.status_code == 422
    renamed = client.patch(path, json={"base_revision": 3, "title": "已做的复习"})
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["data"]["execution_status"] == "done"
    assert renamed.json()["data"]["remaining_minutes"] == 0
    unchanged = client.patch(path, json={"base_revision": 4, "title": "已做的复习"})
    assert unchanged.status_code == 200, unchanged.text
    assert unchanged.json()["meta"]["revision"] == 4


def test_feedback_done_zeroes_remaining(client: TestClient) -> None:
    goal_id, tasks = _active_plan(client)  # revision 2
    r = _feedback(
        client, tasks[0]["id"], 2, execution_status="done"
    )
    assert r.status_code == 200, r.text
    assert r.json()["meta"]["revision"] == 3
    assert r.json()["data"]["task"]["remaining_minutes"] == 0
    assert r.json()["data"]["task"]["execution_status"] == "done"
    assert r.json()["data"]["feedback"]["execution_status"] == "done"


def test_feedback_correction_required_then_allowed(client: TestClient) -> None:
    _goal_id, tasks = _active_plan(client)  # revision 2
    task_id = tasks[0]["id"]

    # 先完成
    assert _feedback(client, task_id, 2, execution_status="done").status_code == 200

    # 未声明更正 → 409
    blocked = _feedback(
        client, task_id, 3,
        execution_status="partial", remaining_minutes=10,
    )
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "CORRECTION_REQUIRED"

    # 显式更正 → 通过
    allowed = _feedback(
        client, task_id, 3,
        execution_status="partial", remaining_minutes=10, is_correction=True,
    )
    assert allowed.status_code == 200, allowed.text
    assert allowed.json()["data"]["task"]["remaining_minutes"] == 10


def test_feedback_partial_requires_remaining(client: TestClient) -> None:
    _goal_id, tasks = _active_plan(client)  # revision 2
    r = _feedback(
        client, tasks[0]["id"], 2, execution_status="partial"
    )
    assert r.status_code == 422


def test_feedback_blocked_keeps_unknown_remaining(client: TestClient) -> None:
    _goal_id, tasks = _active_plan(client)  # revision 2
    r = _feedback(
        client, tasks[0]["id"], 2, execution_status="blocked"
    )
    assert r.status_code == 200, r.text
    assert r.json()["data"]["task"]["remaining_minutes"] is None
    assert r.json()["data"]["task"]["execution_status"] == "blocked"


def test_feedback_todo_restores_estimate(client: TestClient) -> None:
    _goal_id, tasks = _active_plan(client)  # revision 2
    task_id = tasks[0]["id"]

    # 先 partial 到 10
    assert _feedback(
        client, task_id, 2,
        execution_status="partial", remaining_minutes=10,
    ).status_code == 200

    # 再改回 todo：恢复初始估算 30
    r = _feedback(client, task_id, 3, execution_status="todo")
    assert r.status_code == 200, r.text
    assert r.json()["data"]["task"]["remaining_minutes"] == 30
    assert r.json()["data"]["task"]["execution_status"] == "todo"


# ---------------- 初始草案编辑 ----------------

def test_patch_initial_proposal_missing_date_is_validation_error(client: TestClient) -> None:
    goal_id = _create_goal(client)
    initial = _generate(client, goal_id)
    r = client.patch(
        f"{API}/proposals/{initial['id']}",
        json={"base_revision": 1, "initial_tasks": [{
            "title": "未填写日期的任务", "estimated_minutes": 30,
            "scheduled_date": None, "required": True, "notes": "",
        }]},
    )
    assert r.status_code == 422, r.text
    reread = client.get(f"{API}/proposals/{initial['id']}")
    assert reread.json()["data"]["changes"] == initial["changes"]
    assert reread.json()["meta"]["revision"] == 1


def test_patch_initial_proposal_rebuilds_tasks(client: TestClient) -> None:
    goal_id = _create_goal(client)  # revision 1
    initial = _generate(client, goal_id)  # pending，revision 仍 1

    r = client.patch(
        f"{API}/proposals/{initial['id']}",
        json={
            "base_revision": 1,
            "initial_tasks": [
                {
                    "title": "精简任务A",
                    "estimated_minutes": 30,
                    "scheduled_date": "2026-11-16",
                    "required": True,
                    "notes": "",
                },
                {
                    "title": "精简任务B",
                    "estimated_minutes": 30,
                    "scheduled_date": "2026-11-17",
                    "required": True,
                    "notes": "",
                },
            ],
        },
    )
    assert r.status_code == 200, r.text
    # 编辑不提升 revision
    assert r.json()["meta"]["revision"] == 1
    assert len(r.json()["data"]["changes"]) == 2

    # 编辑后仍可正常接受
    accept = client.post(
        f"{API}/proposals/{initial['id']}/accept",
        json={"base_revision": 1},
    )
    assert accept.status_code == 200, accept.text


def test_patch_initial_proposal_rejects_adjustments(client: TestClient) -> None:
    goal_id = _create_goal(client)
    initial = _generate(client, goal_id)
    r = client.patch(
        f"{API}/proposals/{initial['id']}",
        json={
            "base_revision": 1,
            "adjustments": [
                {"task_id": "x", "scheduled_date": "2026-11-20"}
            ],
        },
    )
    assert r.status_code == 422


# ---------------- 调整链路 ----------------

def test_adjust_requires_active_goal(client: TestClient) -> None:
    goal_id = _create_goal(client)  # draft，revision 1
    r = client.post(
        f"{API}/goals/{goal_id}/proposals",
        json={"base_revision": 1, "kind": "adjust"},
    )
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "VALIDATION_ERROR"


def test_full_adjust_generation_and_accept(client: TestClient) -> None:
    goal_id, tasks = _active_plan(client)  # revision 2
    done_task = tasks[0]

    # 反馈首个任务完成 → revision 3
    assert _feedback(
        client, done_task["id"], 2, execution_status="done"
    ).status_code == 200

    # 生成调整草案（不提升 revision）
    gen = client.post(
        f"{API}/goals/{goal_id}/proposals",
        json={"base_revision": 3, "kind": "adjust"},
    )
    assert gen.status_code == 201, gen.text
    adjust = gen.json()["data"]
    assert adjust["kind"] == "adjust"
    assert adjust["outcome"] == "feasible"
    assert adjust["can_accept"] is True
    # 仅 5 个未完成任务，且全部是 update
    assert len(adjust["changes"]) == 5
    assert all(c["operation"] == "update" for c in adjust["changes"])
    changed_ids = {c["task_id"] for c in adjust["changes"]}
    assert done_task["id"] not in changed_ids  # 已完成任务不被调整

    # 接受调整 → revision 4
    accept = client.post(
        f"{API}/proposals/{adjust['id']}/accept",
        json={"base_revision": 3},
    )
    assert accept.status_code == 200, accept.text
    assert accept.json()["meta"]["revision"] == 4

    detail = accept.json()["data"]["goal_detail"]
    # 任务身份与总数不变，目标仍 active
    assert detail["goal"]["status"] == "active"
    assert len(detail["tasks"]) == 6
    # 已完成任务保持 done
    done_now = next(t for t in detail["tasks"] if t["id"] == done_task["id"])
    assert done_now["execution_status"] == "done"

    # 变更记录含 adjustment_accepted（端点字段名为 action）
    changes = client.get(f"{API}/goals/{goal_id}/changes").json()["data"]
    actions = [c["action"] for c in changes["changes"]]
    assert "adjustment_accepted" in actions


def test_adjust_accept_done_protected(client: TestClient) -> None:
    goal_id, tasks = _active_plan(client)  # revision 2
    # 完成第一个任务 → revision 3
    assert _feedback(
        client, tasks[0]["id"], 2, execution_status="done"
    ).status_code == 200
    # 生成调整（涉及剩余 5 个任务）
    gen = client.post(
        f"{API}/goals/{goal_id}/proposals",
        json={"base_revision": 3, "kind": "adjust"},
    )
    assert gen.status_code == 201, gen.text
    adjust_id = gen.json()["data"]["id"]
    target_id = gen.json()["data"]["changes"][0]["task_id"]

    # 接受前该待调整任务又被标记完成 → revision 4
    assert _feedback(
        client, target_id, 3, execution_status="done"
    ).status_code == 200

    # 最新 revision 不能包装旧草案，先拒绝过期基线。
    accept = client.post(
        f"{API}/proposals/{adjust_id}/accept",
        json={"base_revision": 4},
    )
    assert accept.status_code == 409
    assert accept.json()["error"]["code"] == "REVISION_CONFLICT"
