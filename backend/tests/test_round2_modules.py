"""第二轮模块测试（任务 #8）：设置、日历、消息、自定义模型、导出与清除。

无真实网络：
- monkeypatch model_configs.resolve_ips 返回固定公网 IP；
- monkeypatch build_custom_adapter 返回挂 httpx.MockTransport 的 adapter。
固定时钟 2026-11-16 10:00。
"""
from __future__ import annotations

import httpx
import pytest

from app.adapters.custom import CustomChatAdapter
from app.services import model_configs as mc_service
from tests.test_round2_core import (
    API,
    _active_plan,
    _create_goal,
    _feedback,
)


# ---------------- 测试夹具：网络替身 ----------------

_PUBLIC_IP = "203.0.113.10"


def _mock_transport() -> httpx.MockTransport:
    def _handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"choices": [{"message": {"content": "OK"}}]}
        )

    return httpx.MockTransport(_handler)


def _fake_adapter() -> CustomChatAdapter:
    return CustomChatAdapter(
        base_url="https://api.example.com/v1",
        model="gpt-x",
        api_key="plain-secret",
        verified_ips=[_PUBLIC_IP],
        transport=_mock_transport(),
    )


@pytest.fixture(autouse=True)
def _fake_network(monkeypatch):
    monkeypatch.setattr(
        mc_service, "resolve_ips", lambda host: [_PUBLIC_IP]
    )
    monkeypatch.setattr(
        mc_service,
        "build_custom_adapter",
        lambda cfg, db, config: _fake_adapter(),
    )


def _make_config(client, **overrides) -> str:
    body = {
        "name": "我的自定义模型",
        "base_url": "https://api.example.com/v1",
        "model": "gpt-x",
        "api_key": "sk-secret-1234",
    }
    body.update(overrides)
    r = client.post(f"{API}/model-configs", json=body)
    assert r.status_code == 201, r.text
    return r.json()["data"]["config"]["id"]


# ---------------- 设置 ----------------

def test_settings_get_default(client) -> None:
    r = client.get(f"{API}/settings")
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    assert data["model_source"] == "agentarts"
    assert data["default_provider_ready"] is True
    assert data["default_provider_simulated"] is True
    assert data["timezone"] == "Asia/Shanghai"
    assert data["workspace_mode"] == "single_demo_workspace"


def test_settings_patch_history_no_revision_bump(client) -> None:
    _create_goal(client)  # revision 1
    r = client.patch(
        f"{API}/settings",
        json={"store_conversation_history": False},
    )
    assert r.status_code == 200, r.text
    assert r.json()["meta"]["revision"] == 1  # 不提升
    assert (
        client.get(f"{API}/settings").json()["data"][
            "store_conversation_history"
        ]
        is False
    )


def test_settings_custom_requires_confirmation(client) -> None:
    r = client.patch(
        f"{API}/settings", json={"model_source": "custom"}
    )
    assert r.status_code == 422


def test_settings_custom_without_config(client) -> None:
    r = client.patch(
        f"{API}/settings",
        json={
            "model_source": "custom",
            "confirm_external_processing": True,
        },
    )
    assert r.status_code == 422


def test_settings_custom_not_ready(client) -> None:
    config_id = _make_config(client)  # never
    r = client.patch(
        f"{API}/settings",
        json={
            "model_source": "custom",
            "confirm_external_processing": True,
            "custom_config_id": config_id,
        },
    )
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "CUSTOM_NOT_READY"


# ---------------- 日历 ----------------

def test_calendar_active_plan(client) -> None:
    _goal_id, tasks = _active_plan(client)  # revision 2
    r = client.get(
        f"{API}/calendar",
        params={"from": "2026-11-16", "to": "2026-11-22"},
    )
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    assert len(data["days"]) == 7
    first = data["days"][0]
    assert first["workspace_planned_remaining_minutes"] == 30
    assert first["available_minutes"] == 30
    assert first["has_capacity_conflict"] is False
    assert len(first["tasks"]) == 1
    # 最后一天无任务
    assert data["days"][-1]["tasks"] == []
    assert data["unscheduled_tasks"] == []


def test_calendar_range_too_long(client) -> None:
    r = client.get(
        f"{API}/calendar",
        params={"from": "2026-11-16", "to": "2027-02-01"},
    )
    assert r.status_code == 422


def test_calendar_from_after_to(client) -> None:
    r = client.get(
        f"{API}/calendar",
        params={"from": "2026-11-20", "to": "2026-11-16"},
    )
    assert r.status_code == 422


def test_calendar_goal_filter_keeps_shared_capacity(client) -> None:
    _active_plan(client)
    # 用不存在的目标过滤：任务不显示，但共享占用仍在
    r = client.get(
        f"{API}/calendar",
        params={
            "from": "2026-11-16",
            "to": "2026-11-22",
            "goal_id": "00000000-0000-0000-0000-000000000000",
        },
    )
    data = r.json()["data"]
    assert all(day["tasks"] == [] for day in data["days"])
    assert data["days"][0]["workspace_planned_remaining_minutes"] == 30


# ---------------- 消息 ----------------

def test_message_normal_and_history(client) -> None:
    goal_id = _create_goal(client)
    r = client.post(
        f"{API}/goals/{goal_id}/messages",
        json={"base_revision": 1, "text": "你好"},
    )
    assert r.status_code == 201, r.text
    assert r.json()["data"]["history_stored"] is True

    history = client.get(f"{API}/goals/{goal_id}/messages").json()["data"]
    assert len(history["messages"]) == 2  # user + assistant


def test_message_done_suggestion_not_written(client) -> None:
    goal_id, tasks = _active_plan(client)
    r = client.post(
        f"{API}/goals/{goal_id}/messages",
        json={
            "base_revision": 2,
            "text": "我完成了",
            "task_id": tasks[0]["id"],
        },
    )
    suggestion = r.json()["data"]["feedback_suggestion"]
    assert suggestion is not None
    assert suggestion["execution_status"] == "done"
    # 聊天不直接写事实：任务仍 todo、剩余 30
    detail = client.get(f"{API}/goals/{goal_id}").json()["data"]
    assert detail["tasks"][0]["execution_status"] == "todo"
    assert detail["tasks"][0]["remaining_minutes"] == 30


def test_message_history_disabled(client) -> None:
    goal_id = _create_goal(client)
    client.patch(
        f"{API}/settings",
        json={"store_conversation_history": False},
    )
    r = client.post(
        f"{API}/goals/{goal_id}/messages",
        json={"base_revision": 1, "text": "悄悄说"},
    )
    assert r.json()["data"]["history_stored"] is False
    history = client.get(f"{API}/goals/{goal_id}/messages").json()["data"]
    assert history["messages"] == []


def test_message_duplicate_key_rejected(client) -> None:
    goal_id = _create_goal(client)
    headers = {"Idempotency-Key": "12345678-1234-1234-1234-123456789012"}
    first = client.post(
        f"{API}/goals/{goal_id}/messages",
        json={"base_revision": 1, "text": "第一条"},
        headers=headers,
    )
    assert first.status_code == 201
    second = client.post(
        f"{API}/goals/{goal_id}/messages",
        json={"base_revision": 1, "text": "第一条"},
        headers=headers,  # 同一 key
    )
    assert second.status_code == 409


# ---------------- 自定义模型配置 ----------------

@pytest.mark.parametrize(
    "base_url",
    [
        "http://api.example.com/v1",        # 非 HTTPS
        "https://api.example.com/",          # 无版本前缀
        "https://localhost/v1",              # 本地主机
        "https://192.168.1.1/v1",            # 私网 IP
        "https://api.example.com/v1?x=1",    # 带 query
    ],
)
def test_model_config_url_rejections(client, base_url) -> None:
    r = client.post(
        f"{API}/model-configs",
        json={
            "name": "x",
            "base_url": base_url,
            "model": "m",
            "api_key": "sk-1234",
        },
    )
    assert r.status_code == 422


def test_model_config_create_and_list_masked(client) -> None:
    config_id = _make_config(client)
    r = client.get(f"{API}/model-configs")
    configs = r.json()["data"]["configs"]
    assert len(configs) == 1
    config = configs[0]
    assert config["id"] == config_id
    assert config["last_test_status"] == "never"
    assert config["has_api_key"] is True
    # 无明文 Key 字段，且 hint 不含完整 Key
    assert "api_key" not in config
    assert "sk-secret-1234" not in config["key_hint"]


def test_model_config_test_passes(client) -> None:
    config_id = _make_config(client)
    r = client.post(
        f"{API}/model-configs/{config_id}/test",
        json={"confirm_test_call": True},
    )
    assert r.status_code == 200, r.text
    assert r.json()["data"]["status"] == "passed"
    config = client.get(f"{API}/model-configs").json()["data"]["configs"][0]
    assert config["last_test_status"] == "passed"


def test_model_config_update_invalidates(client) -> None:
    config_id = _make_config(client)
    client.post(
        f"{API}/model-configs/{config_id}/test",
        json={"confirm_test_call": True},
    )
    r = client.patch(
        f"{API}/model-configs/{config_id}",
        json={"base_url": "https://api.another.com/v1"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["data"]["config"]["last_test_status"] == "never"


def test_model_config_empty_key_rejected(client) -> None:
    config_id = _make_config(client)
    r = client.patch(
        f"{API}/model-configs/{config_id}", json={"api_key": ""}
    )
    assert r.status_code == 422


def test_enabled_config_update_resets_to_default(client) -> None:
    config_id = _make_config(client)
    client.post(
        f"{API}/model-configs/{config_id}/test",
        json={"confirm_test_call": True},
    )
    # 启用
    enabled = client.patch(
        f"{API}/settings",
        json={
            "model_source": "custom",
            "confirm_external_processing": True,
            "custom_config_id": config_id,
        },
    )
    assert enabled.status_code == 200
    # 改模型使失效
    client.patch(
        f"{API}/model-configs/{config_id}", json={"model": "gpt-y"}
    )
    settings = client.get(f"{API}/settings").json()["data"]
    assert settings["model_source"] == "agentarts"


def test_delete_enabled_config_returns_settings(client) -> None:
    config_id = _make_config(client)
    client.post(
        f"{API}/model-configs/{config_id}/test",
        json={"confirm_test_call": True},
    )
    client.patch(
        f"{API}/settings",
        json={
            "model_source": "custom",
            "confirm_external_processing": True,
            "custom_config_id": config_id,
        },
    )
    r = client.delete(f"{API}/model-configs/{config_id}")
    assert r.status_code == 200, r.text
    assert r.json()["data"]["model_source"] == "agentarts"
    assert client.get(f"{API}/model-configs").json()["data"]["configs"] == []


# ---------------- 导出与清除 ----------------

def test_export_structure_without_secrets(client) -> None:
    goal_id, _tasks = _active_plan(client)
    client.post(
        f"{API}/goals/{goal_id}/messages",
        json={"base_revision": 2, "text": "hi"},
    )
    r = client.get(f"{API}/workspace/export")
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["schema_version"] == "1.1.0"
    assert data["timezone"] == "Asia/Shanghai"
    assert len(data["goals"]) == 1
    assert len(data["tasks"]) == 6
    assert len(data["messages"]) == 2
    assert "preferences" in data
    # 不含密钥/配置表
    assert "model_configs" not in data
    text = r.text
    assert "sk-secret" not in text


def test_clear_conversations_keeps_business(client) -> None:
    goal_id, _tasks = _active_plan(client)  # revision 2
    client.post(
        f"{API}/goals/{goal_id}/messages",
        json={"base_revision": 2, "text": "hi"},
    )
    r = client.request(
        "DELETE",
        f"{API}/workspace/data",
        params={"scope": "conversations"},
        json={"base_revision": 2, "confirm_text": "清除"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["meta"]["revision"] == 2  # 不提升
    history = client.get(f"{API}/goals/{goal_id}/messages").json()["data"]
    assert history["messages"] == []
    # 业务保留
    assert (
        len(client.get(f"{API}/goals/{goal_id}").json()["data"]["tasks"])
        == 6
    )


def test_clear_all_resets_and_bumps(client) -> None:
    goal_id, _tasks = _active_plan(client)  # revision 2
    r = client.request(
        "DELETE",
        f"{API}/workspace/data",
        params={"scope": "all"},
        json={"base_revision": 2, "confirm_text": "清除"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["meta"]["revision"] == 3  # 单调递增
    assert client.get(f"{API}/goals").json()["data"]["goals"] == []
    settings = client.get(f"{API}/settings").json()["data"]
    assert settings["model_source"] == "agentarts"
    assert settings["store_conversation_history"] is True
