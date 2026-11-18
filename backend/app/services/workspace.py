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
    return ensure_workspace(db).revision


def bump_revision(db: Session) -> int:
    """在当前事务内递增并返回新 revision。"""
    state = ensure_workspace(db)
    state.revision += 1
    db.flush()
    return state.revision
