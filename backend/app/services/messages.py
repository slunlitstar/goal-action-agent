"""消息服务：聊天历史读取与本轮理解（mock 确定性规则）。

规则（见 03 文档第 6 节、交接文档第 4 节）：
- 聊天不直接修改任务/预算，只返回待确认卡；确认走对应业务接口；
- 聊天不提升 revision；
- 留存开启才把 user/assistant 正文写入 Message；关闭时不持久化正文；
- 无真实模型时用本地确定性规则，明确属于模拟，不伪造平台理解。
"""
from __future__ import annotations

import re
import uuid
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import NotFoundError, ValidationAppError, NotConfiguredError
from app.core.config import get_settings
from app.core.meta import server_now
from app.db.models import Goal, Message, Task
from app.schemas.message import ChatInput
from app.services.settings import ensure_app_settings
from app.services.serializers import _aware

# 否定词（不含“不”，避免“不会”这类受阻词被误判为否定）
_NEGATION_WORDS = ("没", "未", "别", "尚未")
_DONE_WORDS = ("完成", "做完", "搞定", "学完")
_BLOCK_WORDS = ("卡住", "受阻", "不会", "太难")
# “还剩15分钟 / 剩15分钟”
_REMAINING_RE = re.compile(r"剩\s*(\d+)\s*分钟?")
# “用了45分钟 / 花了30分钟 / 投入40分钟”
_SPENT_RE = re.compile(r"(?:用了|花了|投入|用了我|花了我)\s*(\d+)\s*分钟")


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


def _is_negated(text: str) -> bool:
    return any(word in text for word in _NEGATION_WORDS)


def _extract_int(pattern: re.Pattern, text: str) -> int | None:
    match = pattern.search(text)
    return int(match.group(1)) if match else None


def _resolve_date_word(text: str):
    """按业务当前日期解析“今天/明天”；未说明日期返回 None。"""
    today = server_now().date()
    if "明天" in text:
        return today + timedelta(days=1)
    if "今天" in text:
        return today
    return None


def _understand(text: str, task: Task | None) -> dict:
    """本地确定性理解：返回 ChatTurn 的各字段（不含 history_stored）。"""
    feedback_suggestion = None
    availability_suggestion: list[dict] = []
    clarification = None
    proposal_id = None
    negated = _is_negated(text)

    if task is not None:
        # 显式剩余量与实际投入；未提及则保持未知，不互相推算
        remaining = _extract_int(_REMAINING_RE, text)
        spent = _extract_int(_SPENT_RE, text)
        has_done_word = any(w in text for w in _DONE_WORDS)
        has_block_word = any(w in text for w in _BLOCK_WORDS)

        if has_block_word and not negated:
            # 受阻：剩余与投入都未知
            feedback_suggestion = {
                "task_id": task.id,
                "execution_status": "blocked",
                "remaining_minutes": None,
                "spent_minutes": spent,
                "note": "聊天提取的受阻反馈，待确认。",
                "needs_clarification": False,
            }
            reply = f"我理解为「{task.title}」目前受阻。请确认后我再记录。"

        elif remaining is not None and remaining > 0:
            # 明确部分完成：保留具体剩余量，不判 done
            feedback_suggestion = {
                "task_id": task.id,
                "execution_status": "partial",
                "remaining_minutes": remaining,
                "spent_minutes": spent,
                "note": "聊天提取的部分进度，待确认。",
                "needs_clarification": False,
            }
            reply = (
                f"我理解为「{task.title}」还剩 {remaining} 分钟。"
                "请确认后我再更新进度。"
            )

        elif has_done_word and not negated:
            # 明确完成：剩余归零；投入未说则保持 None，不拿估时顶替
            feedback_suggestion = {
                "task_id": task.id,
                "execution_status": "done",
                "remaining_minutes": 0,
                "spent_minutes": spent,
                "note": "聊天提取的完成反馈，待确认。",
                "needs_clarification": False,
            }
            reply = f"我理解为「{task.title}」已完成。请确认后我再更新进度。"

        elif has_done_word and negated:
            # “还没完成/没做完”：明确不是 done，澄清剩余量，不伪造状态
            clarification = (
                "你说还没完成，请告诉我还剩多少分钟，我再给你准确记录。"
            )
            reply = clarification

        else:
            clarification = "我没太理解，你是想记录完成、部分进度，还是遇到困难？"
            reply = clarification

    elif any(w in text for w in ("没时间", "没空")):
        # “没空/没时间”：只在用户明确的日期给 0 分钟建议，不自行补 60
        target_date = _resolve_date_word(text)
        if target_date is None:
            clarification = "你说没时间，请告诉我是今天还是明天，我再给预算建议。"
            reply = clarification
        else:
            availability_suggestion = [
                {"date": target_date, "available_minutes": 0}
            ]
            reply = (
                f"我会建议把 {target_date} 的可用时间调整为 0 分钟，"
                "请确认后我再更新。"
            )

    elif any(w in text for w in ("加时间", "增加", "预算")):
        # 没有明确日期与数字，不擅自补时，先澄清
        clarification = "请告诉我想把哪一天调整为多少分钟，我再给建议。"
        reply = clarification

    elif any(w in text for w in ("怎么", "吗", "？", "?")):
        clarification = "为了准确帮你，请告诉我具体指哪一项任务。"
        reply = "我需要先确认一下。"

    else:
        reply = "收到。我可以帮你记录进度、调整预算或重新安排计划，告诉我具体要做什么即可。"

    return {
        "reply": reply,
        "clarification": clarification,
        "feedback_suggestion": feedback_suggestion,
        "availability_suggestion": availability_suggestion,
        "proposal_id": proposal_id,
    }


async def send_message(
    db: Session, goal_id: str, payload: ChatInput
) -> dict:
    """处理一轮聊天，返回 ChatTurn；按留存开关决定是否持久化正文。"""
    goal = db.get(Goal, goal_id)
    if goal is None:
        raise NotFoundError("目标不存在。", {"goal_id": goal_id})

    from app.services import goals as goals_service, workspace
    goals_service.check_base_revision(db, payload.base_revision)
    task = _resolve_task(db, goal_id, payload.task_id)
    cfg = get_settings()
    preferences = ensure_app_settings(db)
    custom = preferences.model_source == "custom"
    if cfg.is_mock and not custom:
        turn = _understand(payload.text, task)
    else:
        from app.adapters.roles import understand
        from app.services.experiences import build_review_context
        from app.services.proposals import _build_adjust_context
        context = _build_adjust_context(db, goal, server_now().date())
        context["selected_task_id"] = payload.task_id
        context.update({k: v for k, v in build_review_context(db, goal_id, None).items()
                        if k in ("sources", "experiences")})
        if preferences.store_conversation_history:
            rows = db.scalars(select(Message).where(Message.goal_id == goal_id)
                .order_by(Message.created_at.desc()).limit(12)).all()
            context["conversation_history"] = [{"role": r.role, "content": r.content}
                                                for r in reversed(rows)]
        if custom:
            import json
            from app.adapters.factory import get_workspace_planner
            from app.adapters.roles import ConversationResult, parse_understanding
            adapter=get_workspace_planner(cfg,db)
            db.rollback()
            try:
                raw,_=await adapter.chat_completion_text(json.dumps({
                    "instruction":"理解聊天与进度；只生成待确认建议，不保存、不虚构实际投入或原因。",
                    "query":payload.text,"context":context,"schema":ConversationResult.model_json_schema()},ensure_ascii=False))
                turn=parse_understanding(raw,context)
            finally:
                await adapter.aclose()
        else:
            db.rollback()
            turn = await understand(cfg, payload.text, context)
        db.expire_all()
        goals_service.check_base_revision(db, payload.base_revision)
        turn["proposal_id"] = None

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

    turn["_provider"]="custom" if custom else ("mock" if cfg.is_mock else "agentarts")
    turn["_simulated"]=cfg.is_mock and not custom
    return turn
