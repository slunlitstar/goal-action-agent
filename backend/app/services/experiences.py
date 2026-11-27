"""复盘经验服务：确认保存、管理、观察回填、复盘请求与规划引用。

定稿规则（见 经验契约增补提案审阅 + 给B后端修正任务）：
- 确认保存即 lifecycle_status=confirmed，但证据程度 evidence_status 与
  启用资格 enabled 独立；未尝试时 pending_observation、enabled=false；
- 观察回填允许 outcome=unknown，且不自动启用、不自动核实原因；
- 所有“正式经验库写入”（新增/更正/观察/停用/删除）都在事务内 bump
  workspace revision，从而对并发更正提供保护；候选生成/查询不 bump；
- 规划只接收 confirmed && enabled 的经验；接受时去重计数，重放不重复计数；
- 经验不自动修改任务/预算/截止，模型不直接写库。

A4 真实接入在 adapters 层（任务 #14）；本模块的 _mock_review 是明确
标识的本地确定性替身，不进行网络请求，不冒充真实平台。
"""
from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ConflictError, NotFoundError, ValidationAppError
from app.core.meta import server_now
from app.db.models import (
    ChangeRecord,
    Experience,
    FeedbackRecord,
    Goal,
    Task,
)
from app.schemas.experience import (
    ExperienceInput,
    ExperiencePatch,
    ObservationInput,
    ReviewInput,
)
from app.services import goals as goals_service, workspace
from app.services.serializers import _aware


# ---------------- 序列化 ----------------

def experience_to_dict(row: Experience) -> dict:
    """ORM Experience → 对外 dict（嵌套 JSON 原样保留逐项结构）。"""
    return {
        "id": row.id,
        "goal_id": row.goal_id,
        "task_id": row.task_id,
        "feedback_id": row.feedback_id,
        "title": row.title,
        "situation": row.situation,
        "applicability": row.applicability,
        "lesson": row.lesson,
        "limitations": row.limitations,
        "lifecycle_status": row.lifecycle_status,
        "evidence_status": row.evidence_status,
        "outcome": row.outcome,
        "hypothesis_status": row.hypothesis_status,
        "enabled": row.enabled,
        "reference_count": row.reference_count,
        "facts": row.facts,
        "cause_hypotheses": row.cause_hypotheses,
        "trial": row.trial,
        "observations": row.observations,
        "source_refs": row.source_refs,
        "observed_at": _aware(row.observed_at) if row.observed_at else None,
        "created_at": _aware(row.created_at),
        "updated_at": _aware(row.updated_at),
    }


# ---------------- 来源校验 ----------------

def _validate_sources(
    db: Session,
    goal_id: str | None,
    task_id: str | None,
    feedback_id: str | None,
) -> None:
    """核对目标/任务/反馈存在且归属一致；不通过返回 422/404。"""
    goal = None
    if goal_id is not None:
        goal = db.get(Goal, goal_id)
        if goal is None:
            raise NotFoundError("关联目标不存在。", {"goal_id": goal_id})

    if task_id is not None:
        task = db.get(Task, task_id)
        if task is None:
            raise NotFoundError("关联任务不存在。", {"task_id": task_id})
        if goal is not None and task.goal_id != goal.id:
            raise ValidationAppError("任务不属于所选目标，来源归属不一致。")

    if feedback_id is not None:
        feedback = db.get(FeedbackRecord, feedback_id)
        if feedback is None:
            raise NotFoundError("关联反馈不存在。", {"feedback_id": feedback_id})
        if goal is not None and feedback.goal_id != goal.id:
            raise ValidationAppError("反馈不属于所选目标，来源归属不一致。")


# ---------------- 确认保存 ----------------

def create_experience(
    db: Session, payload: ExperienceInput
) -> tuple[dict, int]:
    """确认并保存一条经验，返回 (Experience dict, revision)。"""
    goals_service.check_base_revision(db, payload.base_revision)
    _validate_sources(db, payload.goal_id, payload.task_id, payload.feedback_id)

    row = Experience(
        id=str(uuid.uuid4()),
        goal_id=payload.goal_id,
        task_id=payload.task_id,
        feedback_id=payload.feedback_id,
        title=payload.title,
        situation=payload.situation,
        applicability=payload.applicability,
        lesson=payload.lesson,
        limitations=payload.limitations,
        # 保存即确认；启用资格与证据程度独立，强制未启用、原因未核实
        lifecycle_status="confirmed",
        evidence_status=payload.evidence_status,
        outcome=payload.outcome,
        hypothesis_status="unverified",
        enabled=False,
        reference_count=0,
        facts=[item.model_dump() for item in payload.facts],
        cause_hypotheses=[item.model_dump() for item in payload.cause_hypotheses],
        trial=payload.trial.model_dump() if payload.trial else None,
        observations=[item.model_dump() for item in payload.observations],
        source_refs=list(payload.source_refs),
    )
    db.add(row)

    db.add(
        ChangeRecord(
            goal_id=payload.goal_id,
            kind="experience_saved",
            summary=f"经验已保存：{row.title}",
            payload={"experience_id": row.id, "evidence_status": row.evidence_status},
        )
    )

    new_revision = workspace.bump_revision(db)
    db.commit()
    return experience_to_dict(row), new_revision


# ---------------- 列表 / 详情 ----------------

def list_experiences(
    db: Session,
    lifecycle_status: str | None = None,
    goal_id: str | None = None,
    include_inactive: bool = True,
) -> list[dict]:
    stmt = select(Experience)
    if lifecycle_status is not None:
        stmt = stmt.where(Experience.lifecycle_status == lifecycle_status)
    if goal_id is not None:
        stmt = stmt.where(Experience.goal_id == goal_id)
    rows = db.scalars(stmt.order_by(Experience.created_at)).all()
    result = [experience_to_dict(r) for r in rows]
    if not include_inactive:
        result = [r for r in result if r["lifecycle_status"] != "inactive"]
    return result


def get_experience_detail(db: Session, experience_id: str) -> dict:
    row = db.get(Experience, experience_id)
    if row is None:
        raise NotFoundError("经验不存在。", {"experience_id": experience_id})
    return experience_to_dict(row)


def _get_row(db: Session, experience_id: str) -> Experience:
    row = db.get(Experience, experience_id)
    if row is None:
        raise NotFoundError("经验不存在。", {"experience_id": experience_id})
    return row


# ---------------- 更正 / 停用 / 启用 ----------------

def update_experience(
    db: Session, experience_id: str, payload: ExperiencePatch
) -> tuple[dict, int]:
    """白名单更正；处理启用授权与停用不变量，返回 (dict, revision)。"""
    goals_service.check_base_revision(db, payload.base_revision)
    row = _get_row(db, experience_id)

    data = payload.model_dump(exclude_unset=True)
    data.pop("base_revision", None)
    if any(value is None for key,value in data.items() if key != "trial"):
        raise ValidationAppError("经验字段不能置空为 null；请使用空文本或空列表。")

    # 结合本次变更后的目标生命周期
    target_lifecycle = data.get("lifecycle_status", row.lifecycle_status)
    # 显式请求启用，但目标状态不是 confirmed：明确拒绝，不静默纠正
    if data.get("enabled") is True and target_lifecycle != "confirmed":
        raise ConflictError(
            "EXPERIENCE_NOT_CONFIRMED",
            "仅已确认（confirmed）经验可启用；停用状态请先恢复确认。",
            {"lifecycle_status": target_lifecycle},
        )

    # 嵌套 Pydantic 模型转普通结构
    for key in ("facts", "cause_hypotheses", "observations"):
        if key in data and data[key] is not None:
            data[key] = [
                item.model_dump() if hasattr(item, "model_dump") else item
                for item in data[key]
            ]
    if data.get("trial") is not None and hasattr(data["trial"], "model_dump"):
        data["trial"] = data["trial"].model_dump()

    for key, value in data.items():
        setattr(row, key, value)

    # 兜底不变量：inactive 永远不能 enabled（防御，正常路径已在上面拦截）
    if row.lifecycle_status == "inactive" and row.enabled:
        row.enabled = False

    new_revision = workspace.bump_revision(db)
    db.add(
        ChangeRecord(
            goal_id=row.goal_id,
            kind="experience_updated",
            summary=f"经验已更正：{row.title}",
            payload={"experience_id": row.id, "enabled": row.enabled},
        )
    )
    db.commit()
    return experience_to_dict(row), new_revision


# ---------------- 观察回填 ----------------

def add_observation(
    db: Session, experience_id: str, payload: ObservationInput
) -> tuple[dict, int]:
    """追加观察（不覆盖历史）；不自动启用，保留用户停用/不启用选择。"""
    goals_service.check_base_revision(db, payload.base_revision)
    row = _get_row(db, experience_id)

    entry = {
        "statement": payload.observation,
        "source_refs": list(payload.source_refs) or ["query"],
    }
    # 多次观察累积，不静默覆盖此前相反结果
    row.observations = [*row.observations, entry]
    row.evidence_status = "user_reported_observation"
    row.outcome = payload.outcome
    row.observed_at = server_now()
    # 关键：不自动 enabled；保持当前 enabled 与 lifecycle 选择

    new_revision = workspace.bump_revision(db)
    db.add(
        ChangeRecord(
            goal_id=row.goal_id,
            kind="experience_observed",
            summary=f"经验已补充观察：{row.title}",
            payload={"experience_id": row.id, "outcome": row.outcome},
        )
    )
    db.commit()
    return experience_to_dict(row), new_revision


# ---------------- 删除 ----------------

def delete_experience(
    db: Session, experience_id: str, base_revision: int
) -> tuple[dict, int]:
    goals_service.check_base_revision(db, base_revision)
    row = _get_row(db, experience_id)
    title = row.title
    goal_id = row.goal_id
    db.delete(row)

    new_revision = workspace.bump_revision(db)
    db.add(
        ChangeRecord(
            goal_id=goal_id,
            kind="experience_deleted",
            summary=f"经验已删除：{title}",
            payload={"experience_id": experience_id},
        )
    )
    db.commit()
    return {"ok": True, "message": "经验已删除。"}, new_revision


# ==================== 复盘（Review） ====================

def build_review_context(
    db: Session, goal_id: str, task_id: str | None
) -> dict:
    """从最新数据库构建 A4 复盘 context（goal/tasks/sources/experiences）。"""
    goal = db.get(Goal, goal_id)
    if goal is None:
        raise NotFoundError("目标不存在。", {"goal_id": goal_id})

    today = server_now().date()

    task_stmt = select(Task).where(Task.goal_id == goal_id)
    if task_id is not None:
        task_stmt = task_stmt.where(Task.id == task_id)
    tasks = db.scalars(task_stmt.order_by(Task.created_at)).all()
    if task_id is not None and not tasks:
        raise NotFoundError("复盘引用的任务不存在。", {"task_id": task_id})

    # sources：本目标已确认反馈
    feedback_rows = db.scalars(
        select(FeedbackRecord).where(FeedbackRecord.goal_id == goal_id)
    ).all()
    sources = [
        {
            "id": f.id,
            "kind": "confirmed_fact",
            "task_id": f.task_id,
            "text": (
                f"反馈 {f.execution_status}，剩余 {f.remaining_minutes}，"
                f"实际投入 {f.spent_minutes}。"
            ),
        }
        for f in feedback_rows
    ]

    # experiences：映射为 A4 的 confirmed/active/deleted 布尔形态
    experiences = [_experience_for_context(r) for r in _applicable_rows(db)]

    return {
        "timezone": "Asia/Shanghai",
        "current_date": str(today),
        "workspace_revision": workspace.get_revision(db),
        "goal": {"id": goal.id, "title": goal.title, "deadline": str(goal.deadline)},
        "tasks": [
            {
                "id": t.id,
                "goal_id": t.goal_id,
                "title": t.title,
                "execution_status": t.execution_status,
                "estimated_minutes": t.estimated_minutes,
                "remaining_minutes": t.remaining_minutes,
                "spent_minutes": None,
                "required": t.required,
            }
            for t in tasks
        ],
        "sources": sources,
        "experiences": experiences,
    }


def _experience_for_context(row: Experience) -> dict:
    """后端状态 → A4 context 布尔结构（confirmed/active/deleted）。"""
    return {
        "id": row.id,
        "title": row.title,
        "applicable_when": row.applicability,
        "lesson": row.lesson,
        "limitations": row.limitations,
        "source_refs": row.source_refs,
        "confirmed": row.lifecycle_status == "confirmed",
        "active": row.enabled,
        "deleted": False,
    }


# ---------------- 确定性 mock 复盘（替身） ----------------

def _mock_review(context: dict, text: str) -> dict:
    """本地确定性复盘五字段；明确 simulated，不自动启用/核实。"""
    goal = context["goal"]
    is_save = any(k in text for k in ("经验", "整理", "保存", "形成"))
    is_observed = any(k in text for k in ("试过", "观察", "今天", "这次"))

    facts = [
        {
            "statement": (
                f"任务「{t['title']}」状态 {t['execution_status']}，"
                f"剩余 {t['remaining_minutes']}。"
            ),
            "source_refs": [t["id"]],
        }
        for t in context.get("tasks", [])
    ]

    suggestion = None
    if is_save:
        evidence = "user_reported_observation" if is_observed else "pending_observation"
        suggestion = {
            "title": f"{goal['title']}的改进方法",
            "applicable_when": "与当前情境相似时。",
            "lesson": "待确认后补充方法总结。",
            "limitations": (
                "仅一次自报，不能证明因果或长期有效。"
                if is_observed
                else "尚未尝试，效果待观察。"
            ),
            "evidence_status": evidence,
            "source_refs": ["query"],
        }

    return {
        "reply": "我按当前已确认事实做了复盘，经验需你明确确认后才会保存。",
        "questions": [] if facts else ["请先告诉我具体要复盘哪项任务或反馈。"],
        "review": {
            "facts": facts,
            "cause_hypotheses": [],
            "trial": None,
            "observations": [],
        },
        "experience_suggestion": suggestion,
        "experience_references": [],
    }


def _get_review_adapter():
    """构造 A4 适配器；测试可 monkeypatch 或在适配器注入 MockTransport。"""
    from app.adapters.review import ReviewAdapter

    return ReviewAdapter(get_settings())


async def run_review(
    db: Session, goal_id: str, payload: ReviewInput
) -> tuple[dict, str, bool]:
    """生成复盘结果（不持久化、不 bump），返回 (dict, provider, simulated)。"""
    goals_service.check_base_revision(db, payload.base_revision)
    context = build_review_context(db, goal_id, payload.task_id)

    settings = get_settings()
    from app.services.settings import ensure_app_settings
    custom=ensure_app_settings(db).model_source=="custom"
    if settings.is_mock and not custom:
        # 本地确定性替身，明确模拟
        result = _mock_review(context, payload.text)
        provider, simulated = "mock", True
    else:
        # 真实 A0/A4 链路；凭据缺失由适配器显式失败，不静默回退 mock
        if custom:
            import json
            from app.adapters.factory import get_workspace_planner
            from app.adapters.review import ReviewAdapter
            from app.schemas.experience import ReviewResponse
            adapter=get_workspace_planner(settings,db)
            db.rollback()
            try:
                raw,_=await adapter.chat_completion_text(json.dumps({"instruction":"复盘事实、可能原因、尝试与观察；只给待确认经验候选。",
                    "query":payload.text,"context":context,"schema":ReviewResponse.model_json_schema()},ensure_ascii=False))
                result=ReviewAdapter._parse_answer(raw)
            finally:
                await adapter.aclose()
            db.expire_all()
            goals_service.check_base_revision(db,payload.base_revision)
            _validate_review_references(result,context)
            return result,"custom",False
        adapter = _get_review_adapter()
        db.rollback()
        result = await adapter.run_review(payload.text, context)
        db.expire_all()
        goals_service.check_base_revision(db, payload.base_revision)
        provider, simulated = adapter.provider_name, adapter.simulated

    _validate_review_references(result,context)
    return result, provider, simulated


def _validate_review_references(result, context):
    from app.core.errors import ExternalFailureError
    known={"query",*(s["id"] for s in context["sources"]),*(t["id"] for t in context["tasks"])}
    known.update(e["id"] for e in context["experiences"])
    def check(node):
        if isinstance(node,dict):
            if "source_refs" in node and not set(node["source_refs"])<=known:
                raise ExternalFailureError("复盘引用了未提供的来源，未保存候选。")
            for value in node.values(): check(value)
        elif isinstance(node,list):
            for value in node: check(value)
    check(result)
    active={e["id"] for e in context["experiences"] if e["active"] and e["confirmed"] and not e["deleted"]}
    if any(r["experience_id"] not in active for r in result["experience_references"]):
        raise ExternalFailureError("复盘引用了不可用的经验。")


# ==================== 规划引用 ====================

def _applicable_rows(db: Session) -> list[Experience]:
    """可被规划引用：confirmed && enabled（inactive/未启用排除）。"""
    return db.scalars(
        select(Experience)
        .where(
            Experience.lifecycle_status == "confirmed",
            Experience.enabled.is_(True),
        )
        .order_by(Experience.created_at)
    ).all()


def get_applicable_experiences(db: Session) -> list[dict]:
    """对外返回适用经验（confirmed && enabled），供规划 context。"""
    return [experience_to_dict(r) for r in _applicable_rows(db)]


def apply_references_on_accept(
    db: Session, referenced_ids: list[str]
) -> None:
    """接受计划事务内对去重后的有效引用计数 +1；无效/不适用拒绝。"""
    unique_ids = list(dict.fromkeys(referenced_ids))
    valid = {r.id: r for r in _applicable_rows(db)}
    for ref_id in unique_ids:
        row = valid.get(ref_id)
        if row is None:
            raise ConflictError(
                "EXPERIENCE_NOT_APPLICABLE",
                "引用的经验不存在、已停用或未启用。",
                {"experience_id": ref_id},
            )
        row.reference_count += 1
