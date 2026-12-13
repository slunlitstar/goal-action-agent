"""编辑已保存的任务，保留原任务和执行记录。"""

from sqlalchemy.orm import Session

from app.core.errors import NotFoundError
from app.db.models import ChangeRecord, Task
from app.schemas.task import TaskPatch
from app.services import goals, workspace
from app.services.serializers import task_to_dict


def rename_task(db: Session, task_id: str, payload: TaskPatch) -> tuple[dict, int]:
    goals.check_base_revision(db, payload.base_revision)
    task = db.get(Task, task_id)
    if task is None:
        raise NotFoundError("任务不存在。", {"task_id": task_id})

    if task.title == payload.title:
        data = task_to_dict(task)
        db.rollback()
        return data, payload.base_revision

    previous_title = task.title
    task.title = payload.title
    revision = workspace.bump_revision(db)
    db.add(ChangeRecord(
        goal_id=task.goal_id,
        kind="task_edited",
        summary=f"任务已改名：{previous_title} → {task.title}",
        payload={"task_id": task.id, "revision": revision},
    ))
    db.commit()
    return task_to_dict(task), revision
