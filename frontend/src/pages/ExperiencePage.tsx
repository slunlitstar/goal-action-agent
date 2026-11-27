import { useState } from 'react';
import { App as AntApp, Modal, Select, Spin, Switch } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { api, describeError, monthDay, type Experience, type ExperienceOutcome } from '../api';
import { useApp } from '../store/AppContext';
import { useResource } from '../lib/useResource';
import { PageHeader, SimulatedBadge } from '../components/widgets';
import { PillTabs } from '../components/PillTabs';
import styles from './ExperiencePage.module.css';

const OUTCOMES = {unknown:'暂时看不出效果',effective:'本次有帮助',ineffective:'本次没有帮助',neutral:'没有明显变化'};

export function ExperiencePage() {
  const { run, revision, poke } = useApp();
  const { message, modal } = AntApp.useApp();
  const resource = useResource(() => api.listExperiences(), []);
  const [filter,setFilter] = useState('all');
  const [editing,setEditing] = useState<Experience|null>(null);
  const [base,setBase] = useState(0);
  const [open,setOpen] = useState(false);
  const [title,setTitle] = useState('');
  const [situation,setSituation] = useState('');
  const [applicability,setApplicability] = useState('');
  const [lesson,setLesson] = useState('');
  const [limitations,setLimitations] = useState('');
  const [observation,setObservation] = useState('');
  const [outcome,setOutcome] = useState<ExperienceOutcome>('unknown');
  const [busy,setBusy] = useState(false);

  function show(exp:Experience|null) {
    setEditing(exp);setBase(revision);setTitle(exp?.title??'');
    setSituation(exp?.situation??'');setApplicability(exp?.applicability??'');
    setLesson(exp?.lesson??'');setLimitations(exp?.limitations??'');
    setObservation('');setOutcome('unknown');setOpen(true);
  }
  async function save() {
    if(!title.trim()||!applicability.trim()||!lesson.trim()) {
      message.warning('请填写标题、适用情境和方法。');return;
    }
    setBusy(true);
    try {
      const data={title:title.trim(),situation:situation.trim(),applicability:applicability.trim(),
        lesson:lesson.trim(),limitations:limitations.trim()};
      if(editing) await run(api.patchExperience(editing.id,{...data,base_revision:base}));
      else await run(api.createExperience({...data,base_revision:base,confirm_save:true,
        goal_id:null,task_id:null,facts:[],cause_hypotheses:[],trial:null,observations:[],
        source_refs:['query'],evidence_status:'pending_observation',outcome:'unknown'}));
      message.success('已保存，启用需单独确认');setOpen(false);poke();
    } catch(e) {message.error(describeError(e,'保存失败。'));} finally {setBusy(false);}
  }
  async function toggle(exp:Experience,enabled:boolean) {
    setBusy(true);
    try {
      await run(api.patchExperience(exp.id,{base_revision:revision,enabled,
        lifecycle_status:enabled?'confirmed':'inactive'}));poke();message.success(enabled?'已启用':'已停用');
    } catch(e) {message.error(describeError(e,'操作失败。'));} finally {setBusy(false);}
  }
  function remove(exp:Experience) {
    const at=revision;
    modal.confirm({title:'删除经验',content:'删除后不可恢复，之后的规划不会再参考这条经验。',
      okText:'删除',cancelText:'取消',okButtonProps:{danger:true},onOk:async()=>{
        try {await run(api.deleteExperience(exp.id,at));setOpen(false);poke();message.success('已删除');}
        catch(e){message.error(describeError(e,'删除失败。'));}
      }});
  }
  async function observe() {
    if(!editing||!observation.trim()) return;
    setBusy(true);
    try {
      const res=await run(api.addObservation(editing.id,{base_revision:base,
        observation:observation.trim(),outcome,source_refs:['query']}));
      setEditing(res.data);setBase(res.meta.revision);setObservation('');poke();
      message.success('已补充观察，未自动启用或核实原因');
    } catch(e){message.error(describeError(e,'补充失败。'));}finally{setBusy(false);}
  }
  const list=(resource.data??[]).filter(e=>filter==='all'||e.evidence_status===filter);
  return <div className="screen">
    <PageHeader title="经验" sub="记录方法和实际观察，启用后可供后续规划参考"
      right={api.simulated?<SimulatedBadge/>:undefined}/>
    <div className={styles.toolbar}>
      <PillTabs block ariaLabel="经验筛选" options={[{label:'全部',value:'all'},
        {label:'待观察',value:'pending_observation'},{label:'已有观察',value:'user_reported_observation'}]}
        value={filter} onChange={setFilter}/>
      <button className="btn btn-primary" onClick={()=>show(null)}><PlusOutlined/> 记一条</button>
    </div>
    {resource.loading&&<Spin/>}
    {resource.error&&<p role="alert">{resource.error}<button className="btn" onClick={resource.reload}>重试</button></p>}
    {!resource.loading&&!resource.error&&!list.length&&<p className="empty-box">还没有经验，可去交流页选择复盘，或手动记一条。</p>}
    <div className="list-gap">{list.map(exp=><div className={`${styles.expCard} card`} key={exp.id}>
      <button className="btn btn-ghost" onClick={()=>show(exp)}>{exp.title}</button>
      <p>{exp.evidence_status==='pending_observation'?'待观察':'已有用户报告的观察'} · {exp.enabled?'已启用':'未启用'}</p>
      <p>适用：{exp.applicability}</p><p>{exp.lesson}</p>
      <p className={styles.expMeta}>{exp.limitations} · 更新 {monthDay(exp.updated_at.slice(0,10))}</p>
      <label>用于后续参考 <Switch checked={exp.enabled} disabled={busy}
        onChange={v=>void toggle(exp,v)}/></label>
    </div>)}</div>
    <Modal open={open} onCancel={()=>!busy&&setOpen(false)} title={editing?'经验详情':'记一条经验'} footer={null} centered>
      <div className={styles.form}>
        <label className="field">标题<input className="input" aria-label="经验标题" maxLength={120} value={title} onChange={e=>setTitle(e.target.value)}/></label>
        <label className="field">当时的情境<textarea className="input" value={situation} onChange={e=>setSituation(e.target.value)}/></label>
        <label className="field">什么情况下适用<textarea className="input" aria-label="适用情境" value={applicability} onChange={e=>setApplicability(e.target.value)}/></label>
        <label className="field">方法<textarea className="input" aria-label="经验方法" value={lesson} onChange={e=>setLesson(e.target.value)}/></label>
        <label className="field">效果与限制<textarea className="input" value={limitations} onChange={e=>setLimitations(e.target.value)}/></label>
        {editing&&<>
          <p>事实与用户报告</p>{editing.facts.map((f,i)=><p key={i}>{f.statement}（来源：{f.source_refs.join('、')}）</p>)}
          {editing.cause_hypotheses.map((h,i)=><p key={i}>可能原因（{h.origin==='user_reported'?'用户提出':'模型建议'}）：{h.statement}</p>)}
          {editing.trial&&<p>{editing.trial.decision==='user_decided'?'用户决定':'建议尝试'}：{editing.trial.action}</p>}
          <p>已有观察</p>{editing.observations.map((o,i)=><p key={i}>{o.statement}</p>)}
          <p>来源：{editing.source_refs.join('、')} · 规划引用次数：{editing.reference_count}</p>
          <label>补充一次观察<textarea className="input" aria-label="补充观察" value={observation} onChange={e=>setObservation(e.target.value)}/></label>
          <Select aria-label="本次效果" value={outcome} onChange={setOutcome}
            options={Object.entries(OUTCOMES).map(([value,label])=>({value,label}))}/>
          <button className="btn btn-ghost" disabled={busy||!observation.trim()} onClick={()=>void observe()}>保存本次观察</button>
          <p>一次观察不能证明长期有效，保存观察不会自动启用。</p>
        </>}
        <div className={styles.formBtns}>
          {editing&&<button className="btn btn-ghost" disabled={busy} onClick={()=>remove(editing)}>删除</button>}
          <button className="btn btn-primary" disabled={busy} onClick={()=>void save()}>{busy?'保存中…':'确认保存'}</button>
        </div>
      </div>
    </Modal>
  </div>;
}
