"""Read views needed by the initial-plan UI; all use the same database."""
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.factory import get_planner
from app.core.config import get_settings
from app.core.errors import AppError, NotFoundError
from app.core.meta import envelope, server_now
from app.db.models import ChangeRecord, Goal, PlanProposal, Task
from app.db.session import get_db
from app.services import goals, workspace
from app.services.serializers import _aware, proposal_summary_to_dict, task_to_dict

router = APIRouter(tags=["workspace"])


@router.get("/dashboard")
def dashboard(db: Session = Depends(get_db)):
    settings = get_settings()
    ready = False
    try:
        get_planner(settings)
        if settings.planner_provider == "lowcode":
            from app.adapters.lowcode import client_module
            module = client_module()
            try:
                module.LowcodeConfig.from_file(settings.lowcode_config_file)
                ready = True  # configuration valid, not a billable connectivity probe
            except module.LowcodeError:
                pass
        else:
            ready = settings.is_mock or bool(settings.agentarts_endpoint and settings.agentarts_api_key)
    except (AppError, ValueError, OSError):
        pass
    today = server_now().date()
    tasks = db.scalars(select(Task).where(Task.scheduled_date == today).order_by(Task.created_at)).all()
    pending = db.scalars(select(PlanProposal).where(PlanProposal.status == "pending")).all()
    return envelope({
        "today": today,
        "today_tasks": [task_to_dict(t) for t in tasks],
        "goals": goals.list_goals(db),
        "pending_proposals": [proposal_summary_to_dict(p) for p in pending],
        "default_provider_ready": ready,
        "default_provider_simulated": settings.is_mock,
    }, revision=workspace.get_revision(db), provider="none")


@router.get("/goals/{goal_id}/changes")
def changes(goal_id: str, db: Session = Depends(get_db)):
    if db.get(Goal, goal_id) is None:
        raise NotFoundError("目标不存在。")
    records = db.scalars(select(ChangeRecord).where(ChangeRecord.goal_id == goal_id)
                         .order_by(ChangeRecord.created_at.desc())).all()
    return envelope({"changes": [{
        "id": r.id, "goal_id": r.goal_id,
        "action": "initial_plan_accepted" if r.kind == "initial_accepted" else r.kind,
        "summary": r.summary, "revision": r.payload.get("revision", 0),
        "created_at": _aware(r.created_at),
    } for r in records]}, revision=workspace.get_revision(db), provider="none")
