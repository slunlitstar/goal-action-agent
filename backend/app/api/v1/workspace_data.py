"""工作区数据导出与清除路由。"""
from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.core.meta import envelope
from app.db.session import get_db
from app.schemas.workspace import ClearInput, ClearScope
from app.services import workspace_data as wd_service, workspace

router = APIRouter(tags=["data"])


@router.get("/workspace/export")
def export_workspace(
    response: Response, db: Session = Depends(get_db)
) -> dict:
    # 顶层 DataExport，不套 data 信封；标记为下载
    response.headers["Content-Disposition"] = (
        'attachment; filename="workspace-export.json"'
    )
    return wd_service.export_workspace(db)


@router.delete("/workspace/data")
def clear_workspace(
    payload: ClearInput,
    query_scope: ClearScope = Query(alias="scope"),
    db: Session = Depends(get_db),
) -> dict:
    # query 参数名 scope（Python 用 query_scope 并声明别名）
    data, new_revision = wd_service.clear_workspace(
        db, query_scope, payload.base_revision
    )
    return envelope(data, revision=new_revision, provider="none")
