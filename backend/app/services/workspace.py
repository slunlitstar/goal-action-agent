"""工作区状态服务：维护单行表与全局 revision。

任何业务写在同一事务内使 revision +1；草案生成、拒绝、聊天不提升 revision。
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import WorkspaceState

_SINGLETON_ID = 1


def ensure_workspace(db: Session) -> WorkspaceState:
    """确保单行工作区状态存在，首次访问时初始化为 revision=0。"""
    state = db.scalar(select(WorkspaceState).where(WorkspaceState.id == _SINGLETON_ID)
                      .execution_options(populate_existing=True))
    if state is None:
        state = WorkspaceState(id=_SINGLETON_ID, revision=0)
        db.add(state)
        db.flush()
    return state


def get_revision(db: Session) -> int:
    """只读当前 revision。

    工作区尚未初始化（无单行）时返回 0，不创建行、不 flush，
    避免在 service 已提交之后由 envelope 回读产生游离的未提交写锁。
    单行的真正创建交给写事务内的 bump_revision/ensure_workspace。
    """
    state = db.scalar(
        select(WorkspaceState).where(WorkspaceState.id == _SINGLETON_ID)
    )
    return 0 if state is None else state.revision


def bump_revision(db: Session) -> int:
    """在当前事务内递增并返回新 revision。"""
    state = ensure_workspace(db)
    state.revision += 1
    db.flush()
    return state.revision
