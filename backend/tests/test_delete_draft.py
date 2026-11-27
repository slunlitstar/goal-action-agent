"""Draft deletion: no model/network, isolated DB, active plans and budgets protected."""
import uuid

from sqlalchemy import select

from app.db.models import Message, PlanProposal
from app.db.session import SessionLocal
from tests.test_round2_core import API, _active_plan


def draft(client, revision=0):
    r=client.post(f"{API}/goals",json={"base_revision":revision,"title":"待删除测试草稿",
        "description":"六个复习单元","deadline":"2026-11-22","replace_existing_budget":True,
        "available_minutes_by_date":[{"date":"2026-11-17","available_minutes":60}]})
    assert r.status_code==201,r.text
    return r.json()["data"]["goal"]["id"]


def test_delete_draft_preserves_active_goal_budget_and_experience(client):
    active,_=_active_plan(client)
    before=client.get(f"{API}/goals/{active}").json()["data"]
    gid=draft(client,2)
    # Snapshot after draft creation: deletion must never roll back shared budgets.
    before=client.get(f"{API}/goals/{active}").json()["data"]
    r=client.post(f"{API}/goals/{gid}/proposals",json={"base_revision":3,"kind":"initial"})
    pid=r.json()["data"]["id"]
    r=client.post(f"{API}/experiences",json={"base_revision":3,"confirm_save":True,
        "title":"保留的经验","applicability":"测试","goal_id":gid})
    eid=r.json()["data"]["experience"]["id"]
    with SessionLocal() as db:
        db.add(Message(id=str(uuid.uuid4()),goal_id=gid,role="user",content="测试聊天"))
        db.commit()
    key=str(uuid.uuid4())
    body={"base_revision":4,"confirm_delete":True}
    r=client.request("DELETE",f"{API}/goals/{gid}/draft",json=body,headers={"Idempotency-Key":key})
    assert r.status_code==200,r.text
    assert r.json()["meta"]["revision"]==5
    replay=client.request("DELETE",f"{API}/goals/{gid}/draft",json=body,headers={"Idempotency-Key":key})
    assert replay.json()==r.json()
    assert client.get(f"{API}/goals/{gid}").status_code==404
    assert client.get(f"{API}/proposals/{pid}").status_code==404
    assert client.get(f"{API}/goals/{active}").json()["data"]==before
    exp=client.get(f"{API}/experiences/{eid}").json()["data"]["experience"]
    assert exp["goal_id"] is None and exp["title"]=="保留的经验"
    assert not exp["enabled"] and exp["lifecycle_status"]=="inactive"
    with SessionLocal() as db:
        assert db.scalar(select(Message.id).where(Message.goal_id==gid)) is None


def test_delete_requires_confirmation_current_revision_and_idempotency_key(client):
    gid=draft(client)
    for body,status in [({"base_revision":1},422),({"base_revision":1,"confirm_delete":False},422),
                        ({"base_revision":0,"confirm_delete":True},409)]:
        r=client.request("DELETE",f"{API}/goals/{gid}/draft",json=body)
        assert r.status_code==status,r.text
    from fastapi.testclient import TestClient
    from app.main import app
    r=TestClient(app).request("DELETE",f"{API}/goals/{gid}/draft",json={"base_revision":1,"confirm_delete":True})
    assert r.status_code==422
    assert client.get(f"{API}/goals/{gid}").status_code==200


def test_active_goal_cannot_be_deleted_as_draft(client):
    gid,_=_active_plan(client)
    before=client.get(f"{API}/goals/{gid}").json()
    r=client.request("DELETE",f"{API}/goals/{gid}/draft",json={"base_revision":2,"confirm_delete":True})
    assert r.status_code==409
    assert r.json()["error"]["code"]=="DRAFT_DELETE_FORBIDDEN"
    assert client.get(f"{API}/goals/{gid}").json()["data"]==before["data"]
