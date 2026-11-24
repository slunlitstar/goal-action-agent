"""复盘经验路由：确认保存、列表/详情、更正/停用/启用、观察回填、复盘。

所有正式经验库写入都在服务层事务内 bump revision；review 仅生成候选、
不持久化、不 bump。写接口的幂等由 request_guards 统一处理，review 正文
走进程内短时去重，不进持久缓存。
"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.meta import envelope
from app.db.session import get_db
from app.schemas.experience import (
    ExperienceInput,
    ExperiencePatch,
    ObservationInput,
    ReviewInput,
)
from app.services import experiences as exp_service, workspace

router = APIRouter(tags=["experiences"])


# ---------------- 列表 / 确认保存 ----------------

@router.get("/experiences")
def list_experiences(
    goal_id: str | None = None,
    lifecycle_status: str | None = None,
    include_inactive: bool = True,
    db: Session = Depends(get_db),
) -> dict:
    data = {
        "experiences": exp_service.list_experiences(
            db,
            lifecycle_status=lifecycle_status,
            goal_id=goal_id,
            include_inactive=include_inactive,
        )
    }
    return envelope(data, revision=workspace.get_revision(db), provider="none")


@router.post("/experiences", status_code=201)
def create_experience(
    payload: ExperienceInput, db: Session = Depends(get_db)
) -> dict:
    data, revision = exp_service.create_experience(db, payload)
    return envelope({"experience": data}, revision=revision, provider="none")


# ---------------- 详情 / 更正 / 删除 ----------------

@router.get("/experiences/{experience_id}")
def get_experience(
    experience_id: str, db: Session = Depends(get_db)
) -> dict:
    data = exp_service.get_experience_detail(db, experience_id)
    return envelope(
        {"experience": data},
        revision=workspace.get_revision(db),
        provider="none",
    )


@router.patch("/experiences/{experience_id}")
def update_experience(
    experience_id: str,
    payload: ExperiencePatch,
    db: Session = Depends(get_db),
) -> dict:
    data, revision = exp_service.update_experience(
        db, experience_id, payload
    )
    return envelope({"experience": data}, revision=revision, provider="none")


@router.delete("/experiences/{experience_id}")
def delete_experience(
    experience_id: str,
    base_revision: int,
    db: Session = Depends(get_db),
) -> dict:
    data, revision = exp_service.delete_experience(
        db, experience_id, base_revision
    )
    return envelope(data, revision=revision, provider="none")


# ---------------- 观察回填 ----------------

@router.post("/experiences/{experience_id}/observations", status_code=201)
def add_observation(
    experience_id: str,
    payload: ObservationInput,
    db: Session = Depends(get_db),
) -> dict:
    data, revision = exp_service.add_observation(
        db, experience_id, payload
    )
    return envelope({"experience": data}, revision=revision, provider="none")


# ---------------- 复盘（A4，候选不持久化） ----------------

@router.post("/goals/{goal_id}/reviews", status_code=201)
async def create_review(
    goal_id: str,
    payload: ReviewInput,
    db: Session = Depends(get_db),
) -> dict:
    data, provider, simulated = await exp_service.run_review(
        db, goal_id, payload
    )
    # review 不 bump，revision 取当前值
    return envelope(
        data,
        revision=workspace.get_revision(db),
        provider=provider,
        simulated=simulated,
    )
