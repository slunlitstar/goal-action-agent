"""复盘经验闭环测试（任务 #9/#15）。

覆盖定稿不变量：
- 确认保存 const 校验、保存即 confirmed 但 enabled=false、pending_observation；
- 来源归属校验；更正/停用/启用授权与删除；
- 观察回填不自动启用、允许 unknown、不自动核实原因、观察累积；
- 规划仅引用 confirmed && enabled，引用计数去重、重放不重复；
- 导出含 experiences；conversations 保留经验、all 清除经验；
- review 端点返回五字段、不 bump、明确模拟。

无真实网络：PLANNER_PROVIDER=mock，review 走本地确定性替身。
"""
from __future__ import annotations

import uuid

from fastapi.testclient import TestClient

from app.db.models import Experience
from app.db.session import SessionLocal
from app.services import experiences as exp_service
from tests.test_round2_core import API, _create_goal


# ---------------- 辅助 ----------------

def _exp_body(base_revision: int, **overrides) -> dict:
    body = {
        "base_revision": base_revision,
        "confirm_save": True,
        "title": "专注方法",
        "applicability": "学习时容易被手机分心的场景。",
        "source_refs": ["query"],
        "facts": [
            {"statement": "手机通知会打断注意力。", "source_refs": ["query"]}
        ],
    }
    body.update(overrides)
    return body


def _create_experience(client: TestClient, goal_id: str, base: int = 1) -> dict:
    r = client.post(
        f"{API}/experiences",
        json=_exp_body(base, goal_id=goal_id),
    )
    assert r.status_code == 201, r.text
    return r.json()["data"]["experience"]


# ---------------- 确认保存 ----------------

def test_confirm_save_is_confirmed_but_disabled(client: TestClient) -> None:
    goal_id = _create_goal(client)  # revision 1
    exp = _create_experience(client, goal_id, base=1)

    assert exp["lifecycle_status"] == "confirmed"
    assert exp["enabled"] is False
    assert exp["evidence_status"] == "pending_observation"
    assert exp["hypothesis_status"] == "unverified"
    assert exp["reference_count"] == 0

    # 正式写入 bump 到 2
    meta = client.get(f"{API}/experiences").json()["meta"]
    assert meta["revision"] == 2

    # 列表与详情可查
    listing = client.get(f"{API}/experiences").json()["data"]["experiences"]
    assert len(listing) == 1 and listing[0]["id"] == exp["id"]
    detail = client.get(f"{API}/experiences/{exp['id']}").json()["data"]["experience"]
    assert detail["title"] == "专注方法"


def test_confirm_save_must_be_const_true(client: TestClient) -> None:
    _create_goal(client)
    # 显式 false 被 const 拒绝
    r = client.post(f"{API}/experiences", json=_exp_body(1, confirm_save=False))
    assert r.status_code == 422
    # 缺失 confirm_save 同样拒绝
    body = _exp_body(1)
    body.pop("confirm_save")
    r2 = client.post(f"{API}/experiences", json=body)
    assert r2.status_code == 422


def test_unknown_source_goal_rejected(client: TestClient) -> None:
    _create_goal(client)
    r = client.post(
        f"{API}/experiences",
        json=_exp_body(1, goal_id=str(uuid.uuid4())),
    )
    assert r.status_code == 404


def test_get_missing_experience_404(client: TestClient) -> None:
    _create_goal(client)
    r = client.get(f"{API}/experiences/{uuid.uuid4()}")
    assert r.status_code == 404


# ---------------- 更正 / 停用 / 启用 ----------------

def test_inactive_forces_disabled_and_blocks_enable(client: TestClient) -> None:
    goal_id = _create_goal(client)
    exp = _create_experience(client, goal_id, base=1)  # revision 2
    eid = exp["id"]

    # 先启用（confirmed 可启用），revision 3
    r = client.patch(
        f"{API}/experiences/{eid}",
        json={"base_revision": 2, "enabled": True},
    )
    assert r.status_code == 200, r.text
    assert r.json()["data"]["experience"]["enabled"] is True

    # 停用：inactive 强制 enabled=false，revision 4
    r = client.patch(
        f"{API}/experiences/{eid}",
        json={"base_revision": 3, "lifecycle_status": "inactive"},
    )
    assert r.status_code == 200, r.text
    result = r.json()["data"]["experience"]
    assert result["lifecycle_status"] == "inactive"
    assert result["enabled"] is False

    # inactive 下尝试启用被拒
    r = client.patch(
        f"{API}/experiences/{eid}",
        json={"base_revision": 4, "enabled": True},
    )
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "EXPERIENCE_NOT_CONFIRMED"

    # 回到 confirmed 后可再次启用
    r = client.patch(
        f"{API}/experiences/{eid}",
        json={"base_revision": 4, "lifecycle_status": "confirmed"},
    )
    assert r.status_code == 200, r.text
    r = client.patch(
        f"{API}/experiences/{eid}",
        json={"base_revision": 5, "enabled": True},
    )
    assert r.status_code == 200, r.text
    assert r.json()["data"]["experience"]["enabled"] is True


def test_delete_experience(client: TestClient) -> None:
    goal_id = _create_goal(client)
    exp = _create_experience(client, goal_id, base=1)
    r = client.delete(
        f"{API}/experiences/{exp['id']}?base_revision=2"
    )
    assert r.status_code == 200, r.text
    assert client.get(f"{API}/experiences/{exp['id']}").status_code == 404


# ---------------- 观察回填 ----------------

def test_observation_does_not_enable_or_verify(client: TestClient) -> None:
    goal_id = _create_goal(client)
    exp = _create_experience(client, goal_id, base=1)  # revision 2
    eid = exp["id"]

    r = client.post(
        f"{API}/experiences/{eid}/observations",
        json={
            "base_revision": 2,
            "observation": "把手机放远后，今天效率高了一些。",
            "source_refs": ["query"],
            "outcome": "effective",
        },
    )
    assert r.status_code == 201, r.text
    result = r.json()["data"]["experience"]
    # 证据程度更新，但不自动启用、原因仍未核实
    assert result["evidence_status"] == "user_reported_observation"
    assert result["outcome"] == "effective"
    assert result["enabled"] is False
    assert result["hypothesis_status"] == "unverified"
    assert len(result["observations"]) == 1
    assert result["observed_at"] is not None

    # 再补一条 unknown 观察，历史累积不覆盖
    r = client.post(
        f"{API}/experiences/{eid}/observations",
        json={"base_revision": 3, "observation": "后来又看不出明显差别。"},
    )
    assert r.status_code == 201, r.text
    result = r.json()["data"]["experience"]
    assert result["outcome"] == "unknown"
    assert len(result["observations"]) == 2


# ---------------- 规划引用 ----------------

def test_only_confirmed_enabled_is_applicable(client: TestClient) -> None:
    goal_id = _create_goal(client)
    exp = _create_experience(client, goal_id, base=1)  # confirmed, disabled
    eid = exp["id"]

    with SessionLocal() as db:
        # 未启用：不适用
        assert exp_service.get_applicable_experiences(db) == []

    client.patch(
        f"{API}/experiences/{eid}",
        json={"base_revision": 2, "enabled": True},
    )
    with SessionLocal() as db:
        applicable = exp_service.get_applicable_experiences(db)
        assert [a["id"] for a in applicable] == [eid]

    # 停用后再次排除
    client.patch(
        f"{API}/experiences/{eid}",
        json={"base_revision": 3, "lifecycle_status": "inactive"},
    )
    with SessionLocal() as db:
        assert exp_service.get_applicable_experiences(db) == []


def test_reference_count_dedup_and_replay(client: TestClient) -> None:
    goal_id = _create_goal(client)
    exp = _create_experience(client, goal_id, base=1)
    eid = exp["id"]
    client.patch(
        f"{API}/experiences/{eid}",
        json={"base_revision": 2, "enabled": True},
    )

    with SessionLocal() as db:
        # 同次计划内重复 id 去重，只 +1
        exp_service.apply_references_on_accept(db, [eid, eid])
        db.commit()
        assert db.get(Experience, eid).reference_count == 1

        # 无效/不适用引用被拒
        from app.core.errors import AppError
        try:
            exp_service.apply_references_on_accept(db, [str(uuid.uuid4())])
        except AppError as exc:
            assert exc.code == "EXPERIENCE_NOT_APPLICABLE"
        else:
            raise AssertionError("应拒绝无效引用")

        # 下一次计划再次引用，计数 +1
        exp_service.apply_references_on_accept(db, [eid])
        db.commit()

    detail = client.get(f"{API}/experiences/{eid}").json()["data"]["experience"]
    assert detail["reference_count"] == 2


# ---------------- 导出 / 清除 ----------------

def test_export_contains_experiences(client: TestClient) -> None:
    goal_id = _create_goal(client)
    _create_experience(client, goal_id, base=1)
    r = client.get(f"{API}/workspace/export")
    assert r.status_code == 200, r.text
    export = r.json()
    assert len(export["experiences"]) == 1
    assert export["experiences"][0]["title"] == "专注方法"


def test_clear_conversations_keeps_experiences(client: TestClient) -> None:
    goal_id = _create_goal(client)
    exp = _create_experience(client, goal_id, base=1)

    r = client.request(
        "DELETE",
        f"{API}/workspace/data",
        params={"scope": "conversations"},
        json={"base_revision": 2, "confirm_text": "清除"},
    )
    assert r.status_code == 200, r.text
    listing = client.get(f"{API}/experiences").json()["data"]["experiences"]
    assert [e["id"] for e in listing] == [exp["id"]]


def test_clear_all_removes_experiences(client: TestClient) -> None:
    goal_id = _create_goal(client)
    _create_experience(client, goal_id, base=1)

    r = client.request(
        "DELETE",
        f"{API}/workspace/data",
        params={"scope": "all"},
        json={"base_revision": 2, "confirm_text": "清除"},
    )
    assert r.status_code == 200, r.text
    listing = client.get(f"{API}/experiences").json()["data"]["experiences"]
    assert listing == []
    # 导出中也不再含经验
    assert client.get(f"{API}/workspace/export").json()["experiences"] == []


# ---------------- 复盘端点 ----------------

def test_review_endpoint_returns_five_fields_no_bump(client: TestClient) -> None:
    goal_id = _create_goal(client)  # revision 1
    r = client.post(
        f"{API}/goals/{goal_id}/reviews",
        json={"base_revision": 1, "text": "帮我整理一下经验。"},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    data, meta = body["data"], body["meta"]
    # 五字段齐全
    assert set(data) == {
        "reply", "questions", "review",
        "experience_suggestion", "experience_references",
    }
    # 含“整理经验”触发候选
    assert data["experience_suggestion"] is not None
    assert data["experience_suggestion"]["evidence_status"] == "pending_observation"
    # 明确模拟，且不 bump
    assert meta["simulated"] is True
    assert meta["provider"] == "mock"
    assert meta["revision"] == 1
