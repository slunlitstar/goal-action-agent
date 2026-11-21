"""明确标识的模拟适配器。

在 AgentArts 入站密钥交接前使用：返回确定性候选，不进行任何网络请求。
模拟逻辑同样遵守共享日容量，容量不足时返回 infeasible，不伪造可行结果。
"""
from __future__ import annotations

from datetime import date

from app.adapters.base import InternalPlanCandidate, InternalPlannerTask, PlannerAdapter


class MockAdapter(PlannerAdapter):
    provider_name = "mock"
    simulated = True

    # 模拟固定工作内容：6 个复习单元，每单元 30 分钟
    UNIT_MINUTES = 30
    TOTAL_UNITS = 6

    async def generate_initial_plan(self, context: dict) -> InternalPlanCandidate:
        availability = context.get("availability", [])
        remaining_units = self.TOTAL_UNITS
        tasks: list[InternalPlannerTask] = []
        unit_index = 1

        # 贪心：逐日按“可用 - 已有占用”分配 30 分钟单元
        for day in availability:
            free_minutes = (
                day["available_minutes"] - day["existing_occupancy_minutes"]
            )
            units_today = max(0, free_minutes) // self.UNIT_MINUTES
            for _ in range(units_today):
                if remaining_units <= 0:
                    break
                tasks.append(
                    InternalPlannerTask(
                        title=f"复习单元{unit_index}",
                        estimated_minutes=self.UNIT_MINUTES,
                        scheduled_date=day["date"],
                        required=True,
                        notes="模拟适配器生成，不是真实平台结果。",
                    )
                )
                remaining_units -= 1
                unit_index += 1
            if remaining_units <= 0:
                break

        total_work = self.TOTAL_UNITS * self.UNIT_MINUTES
        if remaining_units == 0:
            return InternalPlanCandidate(
                outcome="feasible",
                summary=f"将{self.TOTAL_UNITS}项{self.UNIT_MINUTES}分钟任务安排在截止前。",
                reasons=[f"总任务{total_work}分钟，逐日不超共享预算。"],
                questions=[],
                tasks=tasks,
                total_required_minutes=total_work,
            )

        # 容量不足：返回不可接受候选，不追问延期/删减，只说明缺口
        deficit = remaining_units * self.UNIT_MINUTES
        return InternalPlanCandidate(
            outcome="infeasible",
            summary="剩余容量不足以安排全部必需任务。",
            reasons=[f"仍缺{deficit}分钟预算，未提出延期或删减。"],
            questions=[],
            tasks=[],
            total_required_minutes=total_work,
        )

    async def generate_adjustment_plan(
        self, context: dict
    ) -> InternalPlanCandidate:
        """确定性调整：把未完成任务按可用容量顺延重排，保持任务身份与总量。"""
        existing_tasks = context.get("tasks", [])
        availability = context.get("availability", [])

        # 每日可再分配的空闲容量（扣除已有占用）
        free_capacity: dict[str, int] = {
            day["date"]: max(
                0,
                day["available_minutes"]
                - day["existing_occupancy_minutes"],
            )
            for day in availability
        }
        ordered_dates = sorted(free_capacity)

        out: list[InternalPlannerTask] = []
        feasible = True
        for task in existing_tasks:
            need = task["remaining_minutes"] or task["estimated_minutes"]
            placed: str | None = None
            # 贪心：取第一个能容纳该任务的日期
            for candidate_date in ordered_dates:
                if free_capacity[candidate_date] >= need:
                    placed = candidate_date
                    free_capacity[candidate_date] -= need
                    break
            if placed is None:
                feasible = False
                fallback = task["scheduled_date"] or (
                    ordered_dates[0] if ordered_dates else str(date.today())
                )
                out.append(
                    InternalPlannerTask(
                        title=task["title"],
                        estimated_minutes=need,
                        scheduled_date=date.fromisoformat(fallback),
                        required=True,
                        notes="模拟调整：未找到可行新日期。",
                    )
                )
            else:
                out.append(
                    InternalPlannerTask(
                        title=task["title"],
                        estimated_minutes=need,
                        scheduled_date=date.fromisoformat(placed),
                        required=True,
                        notes="模拟适配器调整排期，不是真实平台结果。",
                    )
                )

        total = sum(item.estimated_minutes for item in out)
        return InternalPlanCandidate(
            outcome="feasible" if feasible else "infeasible",
            summary=(
                "已按可用容量重新安排未完成任务。"
                if feasible
                else "无法在截止前安排全部未完成任务。"
            ),
            reasons=[f"未完成任务合计 {total} 分钟，仅调整未完成任务日期。"],
            questions=[],
            tasks=out,
            total_required_minutes=total,
        )
