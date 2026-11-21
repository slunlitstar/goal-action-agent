"""工作区设置路由：GET/PATCH /settings。"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.meta import envelope
from app.db.session import get_db
from app.schemas.settings import SettingsPatch
from app.services import settings as settings_service, workspace

router = APIRouter(tags=["settings"])


@router.get("/settings")
def get_settings_detail(db: Session = Depends(get_db)) -> dict:
    data = settings_service.get_settings_detail(get_settings(), db)
    return envelope(
        data, revision=workspace.get_revision(db), provider="none"
    )


@router.patch("/settings")
def patch_settings(
    payload: SettingsPatch, db: Session = Depends(get_db)
) -> dict:
    data = settings_service.update_settings(get_settings(), db, payload)
    # 设置不提升 revision，回读当前值
    return envelope(
        data, revision=workspace.get_revision(db), provider="none"
    )
