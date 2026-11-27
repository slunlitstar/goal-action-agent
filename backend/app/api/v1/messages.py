"""消息路由：GET/POST /goals/{goal_id}/messages。"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.meta import envelope
from app.core.config import get_settings
from app.db.session import get_db
from app.schemas.message import ChatInput
from app.services import messages as messages_service, workspace

router = APIRouter(tags=["chat"])


@router.get("/goals/{goal_id}/messages")
def list_messages(goal_id: str, db: Session = Depends(get_db)) -> dict:
    data = messages_service.list_messages(db, goal_id)
    return envelope(
        data, revision=workspace.get_revision(db), provider="none"
    )


@router.post("/goals/{goal_id}/messages", status_code=201)
async def send_message(
    goal_id: str, payload: ChatInput, db: Session = Depends(get_db)
) -> dict:
    data = await messages_service.send_message(db, goal_id, payload)
    provider=data.pop("_provider")
    simulated=data.pop("_simulated")
    # 聊天不提升 revision；模拟理解
    return envelope(
        data,
        revision=workspace.get_revision(db),
        provider=provider,
        simulated=simulated,
    )
