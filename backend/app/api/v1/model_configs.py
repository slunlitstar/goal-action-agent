"""自定义模型配置路由。"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.meta import envelope
from app.db.session import get_db
from app.schemas.modelconfig import ModelConfigInput, ModelConfigPatch
from app.services import model_configs as mc_service, workspace

router = APIRouter(tags=["models"])


@router.get("/model-configs")
def list_configs(db: Session = Depends(get_db)) -> dict:
    data = {"configs": mc_service.list_configs(db)}
    return envelope(
        data, revision=workspace.get_revision(db), provider="none"
    )


@router.post("/model-configs", status_code=201)
def create_config(
    payload: ModelConfigInput, db: Session = Depends(get_db)
) -> dict:
    data = mc_service.create_config(get_settings(), db, payload)
    return envelope(
        {"config": data},
        revision=workspace.get_revision(db),
        provider="none",
    )


@router.patch("/model-configs/{config_id}")
def update_config(
    config_id: str,
    payload: ModelConfigPatch,
    db: Session = Depends(get_db),
) -> dict:
    data = mc_service.update_config(
        get_settings(), db, config_id, payload
    )
    return envelope(
        {"config": data},
        revision=workspace.get_revision(db),
        provider="none",
    )


@router.delete("/model-configs/{config_id}")
def delete_config(
    config_id: str, db: Session = Depends(get_db)
) -> dict:
    # 删除返回 Settings
    data = mc_service.delete_config(db, config_id)
    return envelope(
        data, revision=workspace.get_revision(db), provider="none"
    )


@router.post("/model-configs/{config_id}/test")
async def test_config(
    config_id: str, db: Session = Depends(get_db)
) -> dict:
    data = await mc_service.test_config(
        get_settings(), db, config_id
    )
    return envelope(
        data,
        revision=workspace.get_revision(db),
        provider="custom",
        simulated=False,
    )
