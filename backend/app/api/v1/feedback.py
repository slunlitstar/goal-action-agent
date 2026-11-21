"""任务反馈路由。"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.meta import envelope
from app.db.session import get_db
from app.schemas.feedback import FeedbackInput
from app.services import feedback as feedback_service

router = APIRouter(tags=["feedback"])


@router.post("/tasks/{task_id}/feedback")
def submit_feedback(
    task_id: str,
    payload: FeedbackInput,
    db: Session = Depends(get_db),
) -> dict:
    data, new_revision = feedback_service.submit_feedback(db, task_id, payload)
    return envelope(data, revision=new_revision, provider="none")
