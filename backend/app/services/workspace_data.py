"""工作区数据导出与清除服务。

规则（见 03 文档第 8 节）：
- 导出为顶层 DataExport（不套 data 信封），排除密钥/会话/环境信息；
- scope=conversations 仅删 Message 与聊天短时去重，不提升 revision；
- scope=all 清空全部业务表与加密 Key、重置设置、清旧业务幂等载荷，
  保留 WorkspaceState 并使 revision 单调递增。
"""
from __future__ import annotations

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core import request_guards
from app.core.meta import server_now
from app.db.models import (
    AppSettings,
    AvailabilityDay,
    ChangeRecord,
    Experience,
    FeedbackRecord,
    Goal,
    IdempotencyRecord,
    Message,
    ModelConfig,
    PlanProposal,
    Task,
)
from app.schemas.workspace import ClearScope
from app.services.experiences import experience_to_dict
from app.services.feedback import _record_to_dict
from app.services.messages import _message_to_dict
from app.services.serializers import (
    _aware,
    availability_to_dict,
    goal_to_dict,
    task_to_dict,
)
from app.services.settings import ensure_app_settings
from app.services import workspace


def _change_to_dict(record: ChangeRecord) -> dict:
    return {
        "id": record.id,
        "goal_id": record.goal_id,
        "action": record.kind,
        "summary": record.summary,
        "revision": record.payload.get("revision", 0),
        "created_at": _aware(record.created_at),
    }


def export_workspace(db: Session) -> dict:
    """组装顶层 DataExport。"""
    app_settings = ensure_app_settings(db)

    goal_rows = db.scalars(select(Goal)).all()
    task_rows = db.scalars(select(Task)).all()
    availability_rows = db.scalars(select(AvailabilityDay)).all()
    feedback_rows = db.scalars(select(FeedbackRecord)).all()
    proposal_rows = db.scalars(select(PlanProposal)).all()
    change_rows = db.scalars(select(ChangeRecord)).all()
    message_rows = db.scalars(select(Message)).all()
    experience_rows = db.scalars(select(Experience)).all()

    return {
        "schema_version": "1.0.0",
        "exported_at": server_now(),
        "timezone": "Asia/Shanghai",
        "goals": [goal_to_dict(g) for g in goal_rows],
        "tasks": [task_to_dict(t) for t in task_rows],
        "availability": [availability_to_dict(a) for a in availability_rows],
        "feedback": [_record_to_dict(f) for f in feedback_rows],
        "proposals": [p.payload for p in proposal_rows],
        # 仅导出目标级变更（goal_id 非空），全局 budget/settings 记录不进该结构
        "changes": [
            _change_to_dict(c) for c in change_rows if c.goal_id is not None
        ],
        "messages": [_message_to_dict(m) for m in message_rows],
        # 经验独立导出，不含任何密钥；含停用项以便完整迁移
        "experiences": [experience_to_dict(e) for e in experience_rows],
        "preferences": {
            "model_source": app_settings.model_source,
            "store_conversation_history": app_settings.store_conversation_history,
        },
    }


def clear_conversations(db: Session) -> None:
    """清除聊天：删 Message、清短时去重，不提升 revision。

    经验独立于对话留存，scope=conversations 不删除 experiences。
    """
    db.execute(delete(Message))
    request_guards._short_locks.clear()
    db.commit()


def clear_all(db: Session) -> int:
    """清空全部业务数据，重置设置，返回新 revision（单调递增）。"""
    # 先删依赖方，满足 SQLite 外键约束
    # Experience 引用 goal/task/feedback，最先删除
    db.execute(delete(Experience))
    db.execute(delete(FeedbackRecord))
    db.execute(delete(Message))
    db.execute(delete(PlanProposal))
    db.execute(delete(ChangeRecord))
    db.execute(delete(Task))
    db.execute(delete(Goal))
    db.execute(delete(AvailabilityDay))
    db.execute(delete(ModelConfig))

    # 重置单行设置（保留 id=1）
    app_settings = ensure_app_settings(db)
    app_settings.model_source = "agentarts"
    app_settings.custom_config_id = None
    app_settings.store_conversation_history = True

    # 清旧业务幂等载荷，保留本次 in-flight 预约（response_payload 为 None）
    db.execute(
        delete(IdempotencyRecord).where(
            IdempotencyRecord.response_payload.is_not(None)
        )
    )
    request_guards._short_locks.clear()

    # revision 单调递增，不重置
    new_revision = workspace.bump_revision(db)
    db.commit()
    return new_revision


def clear_workspace(
    db: Session, scope: ClearScope, base_revision: int
) -> tuple[dict, int]:
    """按 scope 清除，返回 (Ack, revision)。"""
    # 版本核对（幂等检查已由中间件先完成）
    from app.services.goals import check_base_revision

    check_base_revision(db, base_revision)

    if scope == "conversations":
        clear_conversations(db)
        message = "已清除聊天记录。"
    else:
        new_revision = clear_all(db)
        message = "已清除全部工作区数据。"

    return (
        {"ok": True, "message": message},
        workspace.get_revision(db),
    )
