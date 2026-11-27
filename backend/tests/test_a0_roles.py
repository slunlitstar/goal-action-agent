"""Published protocol + HTTP/DB integration, with isolated transports (no paid calls)."""
import asyncio
import json
from datetime import date
from pathlib import Path

import httpx
import pytest

from app.adapters.a0 import A0Client
from app.core.config import get_settings
from app.core.errors import ExternalFailureError, TimeoutAppError
from tests.test_round2_core import API, _active_plan


def frame(event, data=None):
    return "data: " + json.dumps({"event":event,"data":data}) + "\n\n"


def configured(monkeypatch):
    cfg = get_settings()
    monkeypatch.setattr(cfg,"a0_invoke_url","https://test.huaweicloud-agentarts.com/runtimes/test/invocations")
    monkeypatch.setattr(cfg,"a0_api_key","test-only")
    return cfg


@pytest.mark.parametrize("suffix", ["", frame("task_end"), frame("end")])
def test_truncated_stream_never_succeeds(monkeypatch,suffix):
    cfg=configured(monkeypatch)
    body=frame("workflow_end",{"workflow_name":"feedback_interpreter_v1","answer":"{}"})+suffix
    transport=httpx.MockTransport(lambda req:httpx.Response(200,text=body,headers={"content-type":"text/event-stream"}))
    with pytest.raises(ExternalFailureError):
        asyncio.run(A0Client(cfg,transport).invoke("q",{}, {"feedback_interpreter_v1"}))


def test_real_observed_frame_shape_and_request(monkeypatch):
    cfg=configured(monkeypatch)
    final={"reply":"hello","clarification":None,"feedback_suggestion":None,"availability_suggestion":[]}
    body=frame("task_start",{"executionId":"exec1"})
    body+=frame("message",{"text":"must not be treated as final"})
    body+=frame("workflow_end",{"workflow_name":"conversation_entry_v1","answer":json.dumps(final)})
    body+=frame("task_terminated",{"execution_id":"exec1"})+frame("task_end",{"executionId":"exec1"})+frame("end")
    count=[]
    def handle(req):
        count.append(1)
        assert json.loads(req.content)=={"inputs":{"query":"hello","context_json":"{}"}}
        return httpx.Response(200,text=body,headers={"content-type":"text/event-stream"})
    result=asyncio.run(A0Client(cfg,httpx.MockTransport(handle)).invoke("hello",{}, {"conversation_entry_v1"}))
    assert json.loads(result)==final and count==[1]


def test_wrong_workflow_and_late_error_fail(monkeypatch):
    cfg=configured(monkeypatch)
    for name,suffix in [("other",frame("end")),("feedback_interpreter_v1",frame("error"))]:
        body=frame("workflow_end",{"workflow_name":name,"answer":"{}"})+frame("task_end")+suffix
        transport=httpx.MockTransport(lambda req:httpx.Response(200,text=body,headers={"content-type":"text/event-stream"}))
        with pytest.raises(ExternalFailureError):
            asyncio.run(A0Client(cfg,transport).invoke("q",{}, {"feedback_interpreter_v1"}))


def test_real_roles_http_save_adjust_review_refresh(client,monkeypatch):
    goal_id,tasks=_active_plan(client)
    cfg=configured(monkeypatch)
    monkeypatch.setattr(cfg,"planner_provider","lowcode")
    calls=[]
    async def invoke(self,query,context,expected=None):
        calls.append(expected)
        if "feedback_interpreter_v1" in expected:
            return json.dumps({"reply":"待确认","clarification":None,
                "feedback_suggestion":{"task_id":tasks[0]["id"],"execution_status":"partial",
                "remaining_minutes":15,"spent_minutes":None,"note":"还有15分钟","needs_clarification":False},
                "availability_suggestion":[]})
        if "dynamic_adjuster_v1" in expected:
            assert context["tasks_complete"] and context["goal"]["id"]==goal_id
            assert all(t["goal_id"]==goal_id for t in context["tasks"])
            return json.dumps({"outcome":"feasible","summary":"候选","reasons":[],"questions":[],
                "assignments":[{"task_id":t["id"],"scheduled_date":t["scheduled_date"]}
                               for t in context["tasks"] if t["execution_status"]!="done"]})
        return json.dumps({"reply":"复盘候选","questions":[],
            "review":{"facts":[],"cause_hypotheses":[],"trial":None,"observations":[]},
            "experience_suggestion":{"title":"手机放远","applicable_when":"复习时",
                "lesson":"把手机放远","limitations":"尚未尝试","evidence_status":"pending_observation","source_refs":["query"]},
            "experience_references":[]})
    monkeypatch.setattr(A0Client,"invoke",invoke)
    r=client.post(f"{API}/goals/{goal_id}/messages",json={"base_revision":2,"text":"还剩15分钟"})
    assert r.status_code==201,r.text
    assert r.json()["meta"]["provider"]=="agentarts" and not r.json()["meta"]["simulated"]
    s=r.json()["data"]["feedback_suggestion"]
    r=client.post(f"{API}/tasks/{s['task_id']}/feedback",json={"base_revision":2,
        **{k:s[k] for k in ("execution_status","remaining_minutes","spent_minutes","note")},"is_correction":False})
    assert r.status_code==200,r.text
    r=client.post(f"{API}/goals/{goal_id}/proposals",json={"base_revision":3,"kind":"adjust"})
    assert r.status_code==201,r.text
    p=r.json()["data"]
    assert p["can_accept"]
    r=client.post(f"{API}/proposals/{p['id']}/accept",json={"base_revision":3})
    assert r.status_code==200,r.text
    assert client.get(f"{API}/goals/{goal_id}").json()["data"]["tasks"][0]["remaining_minutes"]==15
    r=client.post(f"{API}/goals/{goal_id}/reviews",json={"base_revision":4,"text":"下次手机放远，整理为经验"})
    assert r.status_code==201,r.text
    candidate=r.json()["data"]["experience_suggestion"]
    r=client.post(f"{API}/experiences",json={"base_revision":4,"confirm_save":True,
        "title":candidate["title"],"applicability":candidate["applicable_when"],
        "lesson":candidate["lesson"],"limitations":candidate["limitations"],"goal_id":goal_id})
    assert r.status_code==201,r.text
    eid=r.json()["data"]["experience"]["id"]
    detail=client.get(f"{API}/experiences/{eid}").json()["data"]["experience"]
    assert detail["title"]=="手机放远" and not detail["enabled"]


def test_nonfeasible_adjustment_is_displayable_not_server_error(client,monkeypatch):
    goal_id,_=_active_plan(client)
    cfg=configured(monkeypatch)
    monkeypatch.setattr(cfg,"planner_provider","lowcode")
    async def invoke(*args,**kwargs):
        return json.dumps({"outcome":"needs_clarification","summary":"剩余量待确认",
            "reasons":[],"questions":["还剩几分钟？"],"assignments":[]})
    monkeypatch.setattr(A0Client,"invoke",invoke)
    r=client.post(f"{API}/goals/{goal_id}/proposals",json={"base_revision":2,"kind":"adjust"})
    assert r.status_code==201,r.text
    assert not r.json()["data"]["can_accept"]
    assert "待补充" in r.json()["data"]["reasons"][0]


def test_experience_reference_only_when_model_marks_use_and_user_accepts(client,monkeypatch):
    from app.adapters.mock import MockAdapter
    goal_id,_=_active_plan(client)
    r=client.post(f"{API}/experiences",json={"base_revision":2,"confirm_save":True,
        "title":"复习时手机放远","applicability":"课程复习时","lesson":"把手机放远",
        "goal_id":goal_id})
    eid=r.json()["data"]["experience"]["id"]
    assert client.patch(f"{API}/experiences/{eid}",json={"base_revision":3,"enabled":True}).status_code==200
    original=MockAdapter.generate_adjustment_plan
    async def generate(self,context):
        assert context["experiences"][0]["id"]==eid
        candidate=await original(self,context)
        candidate.reasons.append(f"[经验ID={eid}] 本次复习参考把手机放远的方法。")
        return candidate
    monkeypatch.setattr(MockAdapter,"generate_adjustment_plan",generate)
    r=client.post(f"{API}/goals/{goal_id}/proposals",json={"base_revision":4,"kind":"adjust"})
    assert r.status_code==201,r.text
    proposal=r.json()["data"]
    assert proposal["experience_references"][0]["experience_id"]==eid
    assert client.get(f"{API}/experiences/{eid}").json()["data"]["experience"]["reference_count"]==0
    r=client.post(f"{API}/proposals/{proposal['id']}/accept",json={"base_revision":4})
    assert r.status_code==200,r.text
    assert client.get(f"{API}/experiences/{eid}").json()["data"]["experience"]["reference_count"]==1


def test_observed_sources_must_exist(client,monkeypatch):
    goal_id,_=_active_plan(client)
    cfg=configured(monkeypatch)
    monkeypatch.setattr(cfg,"planner_provider","lowcode")
    async def invoke(*args,**kwargs):
        return json.dumps({"reply":"r","questions":[],"review":{
            "facts":[{"statement":"伪造事实","source_refs":["missing-source"]}],
            "cause_hypotheses":[],"trial":None,"observations":[]},
            "experience_suggestion":None,"experience_references":[]})
    monkeypatch.setattr(A0Client,"invoke",invoke)
    r=client.post(f"{API}/goals/{goal_id}/reviews",json={"base_revision":2,"text":"复盘"})
    assert r.status_code==502
