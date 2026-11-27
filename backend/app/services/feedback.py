"""任务反馈服务：保存反馈、更新任务状态，并维护历史与 revision。

关键规则（见 03 规则与第二轮交接）：
- done 剩余归零；partial 必须有明确剩余且 >0；
- blocked/unknown 剩余保持未知（None），spent 不自动推算 remaining；
- 更正已完成任务必须显式 is_correction=true；
- 正式进度只来自用户确认，反馈是业务写，提交后 revision +1。
"""
from __future__ import annotations

import uuid

from sqlalchemy.orm import Session

from app.core.errors import ConflictError, NotFoundError
from app.db.models import ChangeRecord, FeedbackRecord, Task
from app.schemas.feedback import FeedbackInput
from app.services import goals as goals_service, workspace
from app.services.serializers import _aware, task_to_dict


def _record_to_dict(record: FeedbackRecord) -> dict:
    return {
        "id": record.id,
        "task_id": record.task_id,
        "execution_status": record.execution_status,
        "remaining_minutes": record.remaining_minutes,
        "spent_minutes": record.spent_minutes,
        "note": record.note,
        "is_correction": record.is_correction,
        "created_at": _aware(record.created_at),
    }


def submit_feedback(
    db: Session, task_id: str, payload: FeedbackInput
) -> tuple[dict, int]:
    """保存一条任务反馈并更新对应任务，返回 data.feedback 与 data.task。"""
    goals_service.check_base_revision(db, payload.base_revision)

    task = db.get(Task, task_id)
    if task is None:
        raise NotFoundError("任务不存在。", {"task_id": task_id})

    # partial 的剩余量校验已由 FeedbackInput 的 model_validator 完成（422）

    # 已完成任务的任何更改都要求显式更正
    if task.execution_status == "done" and not payload.is_correction:
        raise ConflictError(
            "CORRECTION_REQUIRED",
            "该任务已标记完成，如需更正请显式提交 is_correction=true。",
            {"task_id": task_id},
        )

    status = payload.execution_status
    # 服务端强制剩余量语义，不依赖客户端传入
    if status == "done":
        new_remaining = 0
    elif status == "partial":
        new_remaining = payload.remaining_minutes
    elif status == "todo":
        # 重置为未开始：恢复初始估算
        new_remaining = task.estimated_minutes
    else:  # blocked / unknown：剩余量保持未知
        new_remaining = None

    record = FeedbackRecord(
        id=str(uuid.uuid4()),
        task_id=task.id,
        goal_id=task.goal_id,
        execution_status=status,
        remaining_minutes=new_remaining,
        spent_minutes=payload.spent_minutes,
        note=payload.note,
        is_correction=payload.is_correction,
    )
    db.add(record)

    # 回写任务状态与剩余量（spent 不回写，仅保存在反馈记录）
    task.execution_status = status
    task.remaining_minutes = new_remaining

    db.add(
        ChangeRecord(
            goal_id=task.goal_id,
            kind="feedback_saved",
            summary=f"任务反馈已保存：{task.title}（{status}）",
            payload={"task_id": task.id, "status": status},
        )
    )

    new_revision = workspace.bump_revision(db)
    db.commit()

    return (
        {"feedback": _record_to_dict(record), "task": task_to_dict(task)},
        new_revision,
    )
