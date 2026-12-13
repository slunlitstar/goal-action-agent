"""任务编辑和反馈路由。"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.meta import envelope
from app.db.session import get_db
from app.schemas.feedback import FeedbackInput
from app.schemas.task import TaskPatch
from app.services import feedback as feedback_service
from app.services import tasks as task_service

router = APIRouter(tags=["feedback"])


@router.patch("/tasks/{task_id}")
def patch_task(task_id: str, payload: TaskPatch, db: Session = Depends(get_db)) -> dict:
    data, revision = task_service.rename_task(db, task_id, payload)
    return envelope(data, revision=revision, provider="none")


@router.post("/tasks/{task_id}/feedback")
def submit_feedback(
    task_id: str,
    payload: FeedbackInput,
    db: Session = Depends(get_db),
) -> dict:
    data, new_revision = feedback_service.submit_feedback(db, task_id, payload)
    return envelope(data, revision=new_revision, provider="none")
