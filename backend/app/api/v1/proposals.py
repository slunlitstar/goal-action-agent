"""草案相关路由：生成、读取、接受、拒绝。"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.meta import envelope
from app.db.session import get_db
from app.schemas.proposal import (
    AcceptInput,
    ProposalGenerate,
    ProposalPatch,
    RejectInput,
)
from app.services import proposals as proposals_service, workspace

router = APIRouter(tags=["proposals"])


@router.post("/goals/{goal_id}/proposals", status_code=201)
async def generate_proposal(
    goal_id: str,
    payload: ProposalGenerate,
    db: Session = Depends(get_db),
) -> dict:
    data, revision = await proposals_service.generate_proposal(db, goal_id, payload)
    return envelope(
        data,
        revision=revision,
        provider=data["provider"],
        simulated=data["provider"] == "mock",
    )


@router.get("/proposals/{proposal_id}")
def get_proposal(proposal_id: str, db: Session = Depends(get_db)) -> dict:
    data = proposals_service.get_proposal(db, proposal_id)
    return envelope(data, revision=workspace.get_revision(db), provider=data["provider"],
                    simulated=data["provider"] == "mock")


@router.post("/proposals/{proposal_id}/accept")
def accept_proposal(
    proposal_id: str,
    payload: AcceptInput,
    db: Session = Depends(get_db),
) -> dict:
    data, new_revision = proposals_service.accept_proposal(db, proposal_id, payload)
    provider = data["proposal"]["provider"]
    return envelope(data, revision=new_revision, provider=provider, simulated=provider == "mock")


@router.patch("/proposals/{proposal_id}")
def patch_proposal(
    proposal_id: str,
    payload: ProposalPatch,
    db: Session = Depends(get_db),
) -> dict:
    data, revision = proposals_service.patch_proposal(db, proposal_id, payload)
    provider = data["provider"]
    return envelope(
        data,
        revision=revision,
        provider=provider,
        simulated=provider == "mock",
    )


@router.post("/proposals/{proposal_id}/reject")
def reject_proposal(
    proposal_id: str,
    payload: RejectInput,
    db: Session = Depends(get_db),
) -> dict:
    data, revision = proposals_service.reject_proposal(db, proposal_id, payload)
    return envelope(data, revision=revision, provider=data["provider"], simulated=data["provider"] == "mock")
