"""A0 business role mapping. Public data is always checked again by services."""
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.adapters.a0 import A0Client, strict_object
from app.adapters.base import InternalPlanCandidate, InternalPlannerTask
from app.core.errors import ExternalFailureError
from app.schemas.common import DayBudget
from app.schemas.feedback import FeedbackSuggestion


class ConversationResult(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    reply: str = Field(min_length=1, max_length=16000)
    clarification: str | None
    feedback_suggestion: FeedbackSuggestion | None
    availability_suggestion: list[DayBudget]


class Assignment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    task_id: str
    scheduled_date: date


class AdjustmentResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    outcome: Literal["feasible", "infeasible", "needs_clarification"]
    summary: str = Field(min_length=1, max_length=2000)
    reasons: list[str]
    questions: list[str]
    assignments: list[Assignment]


async def understand(settings, query, context):
    raw = await A0Client(settings).invoke(query, context,
        {"conversation_entry_v1", "conversation_entry_v1_1", "feedback_interpreter_v1"})
    return parse_understanding(raw,context)


def parse_understanding(raw,context):
    try:
        value = ConversationResult.model_validate(strict_object(raw))
    except ValidationError:
        raise ExternalFailureError("聊天返回的业务结构不合法，未保存建议。") from None
    task = value.feedback_suggestion
    tasks = {t["id"]: t for t in context["tasks"]}
    if task:
        if task.task_id not in tasks:
            raise ExternalFailureError("反馈建议引用了不属于当前目标的任务。")
        if tasks[task.task_id]["execution_status"] == "done":
            # A completed record may only be changed through explicit correction.
            value.feedback_suggestion = None
            value.clarification = "该任务已完成，如需更正请在任务详情中明确确认。"
        elif task.execution_status == "done" and task.remaining_minutes != 0:
            raise ExternalFailureError("完成反馈与剩余时间不一致。")
    dates = [d.date for d in value.availability_suggestion]
    if len(dates) != len(set(dates)) or any(d < date.fromisoformat(context["current_date"]) for d in dates):
        raise ExternalFailureError("时间建议包含重复日期或过期日期。")
    return value.model_dump()


async def adjust(settings, context):
    raw = await A0Client(settings).invoke(
        "请根据已确认保存的最新任务剩余量和共享时间预算，重新安排已有计划的全部未完成任务日期，生成待确认调整候选。",
        context, {"dynamic_adjuster_v1"})
    try:
        value = AdjustmentResult.model_validate(strict_object(raw))
        if value.outcome != "feasible":
            if value.assignments:
                raise ValueError()
            return InternalPlanCandidate(outcome=value.outcome, summary=value.summary,
                reasons=value.reasons, questions=value.questions, tasks=[])
        if value.questions:
            raise ValueError()
        tasks = {t["id"]: t for t in context["tasks"] if t["execution_status"] != "done"}
        ids = [a.task_id for a in value.assignments]
        if len(ids) != len(set(ids)) or set(ids) != set(tasks):
            raise ValueError()
        result = []
        for item in value.assignments:
            task = tasks[item.task_id]
            if task["remaining_minutes"] is None or task["remaining_minutes"] <= 0:
                raise ValueError()
            result.append(InternalPlannerTask(task_id=item.task_id, title=task["title"],
                estimated_minutes=task["remaining_minutes"], scheduled_date=item.scheduled_date,
                required=task.get("required", True), notes=task.get("notes", "")))
        return InternalPlanCandidate(outcome=value.outcome, summary=value.summary,
            reasons=value.reasons, questions=[], tasks=result)
    except (ValidationError, ValueError, KeyError):
        raise ExternalFailureError("调整候选结构、任务编号或剩余量不合法。") from None
