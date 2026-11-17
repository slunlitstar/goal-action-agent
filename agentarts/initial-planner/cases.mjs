// 固定日期的合成回放案例，不能作为真实用户数据或真实效果证据。
export function getCase(name = 'normal') {
  const descriptions = {
    normal: '复习单元1至单元6，每个单元都要完成指定练习并核对答案。每单元明确需要30分钟，六个单元都必须完成，没有先后依赖。',
    infeasible: '复习单元1至单元10，每个单元都要完成指定练习并核对答案。每单元明确需要30分钟，十个单元都必须完成，没有可删减内容，没有先后依赖。',
    clarification: '准备期末考试，尚未提供考试范围和当前进度。',
  };
  if (!Object.hasOwn(descriptions, name)) throw new Error('案例只能为normal、infeasible或clarification');
  return {
    expected_outcome: {normal: 'feasible', infeasible: 'infeasible', clarification: 'needs_clarification'}[name],
    input: {context: {
      timezone: 'Asia/Shanghai', current_date: '2026-11-16', workspace_revision: 0,
      goal: {title: '课程期末复习', description: descriptions[name], deadline: '2026-11-22'},
      availability: Array.from({length: 7}, (_, i) => ({
        date: `2026-11-${16 + i}`, available_minutes: 30, existing_occupancy_minutes: 0,
      })),
    }},
  };
}
