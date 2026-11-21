"""日历路由：GET /calendar。"""
from __future__ import annotations

from datetime import date as date_type

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.meta import envelope
from app.db.session import get_db
from app.services import calendar as calendar_service, workspace

router = APIRouter(tags=["calendar"])


@router.get("/calendar")
def get_calendar(
    # query 参数名 from 是 Python 关键字，用 from_ 并声明别名
    from_: date_type = Query(alias="from"),
    to: date_type = Query(),
    goal_id: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> dict:
    data = calendar_service.get_calendar(db, from_, to, goal_id)
    return envelope(
        data, revision=workspace.get_revision(db), provider="none"
    )
