"""目标相关路由。"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.meta import envelope
from app.db.session import get_db
from app.schemas.common import AvailabilityPatch
from app.schemas.goal import GoalCreate, GoalPatch, DeleteDraftInput
from app.services import goals as goals_service, workspace

router = APIRouter(tags=["goals"])


@router.delete("/goals/{goal_id}/draft")
def delete_draft(goal_id: str, payload: DeleteDraftInput, db: Session = Depends(get_db)) -> dict:
    data, revision = goals_service.delete_draft(db, goal_id, payload)
    return envelope(data, revision=revision, provider="none")


@router.post("/goals", status_code=201)
def create_goal(payload: GoalCreate, db: Session = Depends(get_db)) -> dict:
    data, new_revision = goals_service.create_goal(db, payload)
    return envelope(data, revision=new_revision, provider="none")


@router.patch("/goals/{goal_id}")
def patch_goal(
    goal_id: str, payload: GoalPatch, db: Session = Depends(get_db)
) -> dict:
    data, new_revision = goals_service.update_goal(db, goal_id, payload)
    return envelope(data, revision=new_revision, provider="none")


@router.patch("/availability")
def patch_availability(
    payload: AvailabilityPatch, db: Session = Depends(get_db)
) -> dict:
    data, new_revision = goals_service.update_availability(db, payload)
    return envelope(data, revision=new_revision, provider="none")


@router.get("/goals")
def list_goals(db: Session = Depends(get_db)) -> dict:
    data = {"goals": goals_service.list_goals(db)}
    return envelope(data, revision=workspace.get_revision(db), provider="none")


@router.get("/goals/{goal_id}")
def get_goal(goal_id: str, db: Session = Depends(get_db)) -> dict:
    data = goals_service.get_goal_detail(db, goal_id)
    return envelope(data, revision=workspace.get_revision(db), provider="none")
