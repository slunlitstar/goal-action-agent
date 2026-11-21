"""消息服务：聊天历史读取与本轮理解（mock 确定性规则）。

规则（见 03 文档第 6 节、交接文档第 4 节）：
- 聊天不直接修改任务/预算，只返回待确认卡；确认走对应业务接口；
- 聊天不提升 revision；
- 留存开启才把 user/assistant 正文写入 Message；关闭时不持久化正文；
- 无真实模型时用本地确定性规则，明确属于模拟，不伪造平台理解。
"""
from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import NotFoundError, ValidationAppError
from app.core.meta import server_now
from app.db.models import Goal, Message, Task
from app.schemas.message import ChatInput
from app.services.settings import ensure_app_settings
from app.services.serializers import _aware


def _message_to_dict(message: Message) -> dict:
    return {
        "id": message.id,
        "goal_id": message.goal_id,
        "role": message.role,
        "content": message.content,
        "created_at": _aware(message.created_at),
    }


def list_messages(db: Session, goal_id: str) -> dict:
    """读取实际保存的聊天与当前留存开关。"""
    if db.get(Goal, goal_id) is None:
        raise NotFoundError("目标不存在。", {"goal_id": goal_id})
    rows = db.scalars(
        select(Message)
        .where(Message.goal_id == goal_id)
        .order_by(Message.created_at)
    ).all()
    settings_row = ensure_app_settings(db)
    return {
        "messages": [_message_to_dict(r) for r in rows],
        "store_conversation_history": settings_row.store_conversation_history,
    }


def _resolve_task(
    db: Session, goal_id: str, task_id: str | None
) -> Task | None:
    if task_id is None:
        return None
    task = db.get(Task, task_id)
    if task is None or task.goal_id != goal_id:
        raise NotFoundError(
            "聊天引用的任务不存在。", {"task_id": task_id}
        )
    return task


def _understand(text: str, task: Task | None) -> dict:
    """本地确定性理解：返回 ChatTurn 的各字段（不含 history_stored）。"""
    feedback_suggestion = None
    availability_suggestion: list[dict] = []
    clarification = None
    proposal_id = None

    # 反馈类：完成
    if task is not None and any(k in text for k in ("完成", "做完", "搞定", "学完")):
        feedback_suggestion = {
            "task_id": task.id,
            "execution_status": "done",
            "remaining_minutes": 0,
            "spent_minutes": task.estimated_minutes,
            "note": "聊天提取的完成反馈，待确认。",
            "needs_clarification": False,
        }
        reply = f"我理解为「{task.title}」已完成。请确认后我再更新进度。"

    # 反馈类：受阻
    elif task is not None and any(k in text for k in ("卡住", "受阻", "不会", "太难")):
        feedback_suggestion = {
            "task_id": task.id,
            "execution_status": "blocked",
            "remaining_minutes": None,
            "spent_minutes": None,
            "note": "聊天提取的受阻反馈，待确认。",
            "needs_clarification": False,
        }
        reply = f"我理解为「{task.title}」目前受阻。请确认后我再记录。"

    # 预算建议
    elif any(k in text for k in ("时间不够", "预算", "加时间", "没空", "忙")):
        # 建议在明天追加 30 分钟（仅建议，不直接写）
        suggestion_date = server_now().date()
        availability_suggestion = [
            {"date": suggestion_date, "available_minutes": 60}
        ]
        reply = "我可以建议调整明日预算到 60 分钟，请确认后我再更新。"

    # 澄清：信息不足的疑问
    elif task is None and any(k in text for k in ("怎么", "吗", "？", "?")):
        clarification = "为了准确帮你，请告诉我具体指哪一项任务。"
        reply = "我需要先确认一下。"

    else:
        # 普通问答
        reply = "收到。我可以帮你记录进度、调整预算或重新安排计划，告诉我具体要做什么即可。"

    return {
        "reply": reply,
        "clarification": clarification,
        "feedback_suggestion": feedback_suggestion,
        "availability_suggestion": availability_suggestion,
        "proposal_id": proposal_id,
    }


def send_message(
    db: Session, goal_id: str, payload: ChatInput
) -> dict:
    """处理一轮聊天，返回 ChatTurn；按留存开关决定是否持久化正文。"""
    goal = db.get(Goal, goal_id)
    if goal is None:
        raise NotFoundError("目标不存在。", {"goal_id": goal_id})

    task = _resolve_task(db, goal_id, payload.task_id)
    turn = _understand(payload.text, task)

    settings_row = ensure_app_settings(db)
    store = settings_row.store_conversation_history
    turn["history_stored"] = store

    if store:
        # 保存用户消息与助手回复
        user_msg = Message(
            id=str(uuid.uuid4()),
            goal_id=goal_id,
            role="user",
            content=payload.text,
        )
        assistant_msg = Message(
            id=str(uuid.uuid4()),
            goal_id=goal_id,
            role="assistant",
            content=turn["reply"],
        )
        db.add_all([user_msg, assistant_msg])
        db.commit()  # 聊天不提升 revision

    return turn
