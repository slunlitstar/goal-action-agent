import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as AntApp, Input, Modal, Spin, Switch } from 'antd';
import { PlusOutlined, DownloadOutlined, DeleteOutlined, LogoutOutlined } from '@ant-design/icons';
import { api, describeError, isApiError, type ModelConfig, type ModelTestStatus } from '../api';
import { useApp } from '../store/AppContext';
import { useResource } from '../lib/useResource';
import { PageHeader, SimulatedBadge } from '../components/widgets';
import { PillTabs } from '../components/PillTabs';
import styles from './SettingsPage.module.css';

const TEST_LABEL: Record<ModelTestStatus, string> = { never: '未测试', passed: '通过', failed: '失败' };

export function SettingsPage() {
  const navigate = useNavigate();
  const { run, revision, refreshSession, poke } = useApp();
  const { message, modal } = AntApp.useApp();

  const settings = useResource(() => api.getSettings(), []);
  const configs = useResource(() => api.listModelConfigs(), []);

  const [configOpen, setConfigOpen] = useState(false);
  const [editing, setEditing] = useState<ModelConfig | null>(null);
  const [cfgName, setCfgName] = useState('');
  const [cfgBaseUrl, setCfgBaseUrl] = useState('');
  const [cfgModel, setCfgModel] = useState('');
  const [cfgKey, setCfgKey] = useState('');
  const [cfgBusy, setCfgBusy] = useState(false);

  function openAdd() {
    setEditing(null);
    setCfgName('');
    setCfgBaseUrl('');
    setCfgModel('');
    setCfgKey('');
    setConfigOpen(true);
  }
  function openEdit(c: ModelConfig) {
    setEditing(c);
    setCfgName(c.name);
    setCfgBaseUrl(c.base_url);
    setCfgModel(c.model);
    setCfgKey('');
    setConfigOpen(true);
  }

  async function saveConfig() {
    setCfgBusy(true);
    try {
      if (editing) {
        await run(api.patchModelConfig(editing.id, { name: cfgName, base_url: cfgBaseUrl, model: cfgModel, api_key: cfgKey || undefined }));
      } else {
        await run(api.createModelConfig({ name: cfgName, base_url: cfgBaseUrl, model: cfgModel, api_key: cfgKey || undefined }));
      }
      message.success('已保存');
      setConfigOpen(false);
      configs.reload();
    } catch (e) {
      message.error(describeError(e, '保存失败,请重试。'));
    } finally {
      setCfgBusy(false);
    }
  }

  async function testConfig(c: ModelConfig) {
    try {
      const res = await run(api.testModelConfig(c.id));
      res.data.status === 'passed' ? message.success(res.data.message) : message.warning(res.data.message);
      configs.reload();
    } catch (e) {
      message.error(describeError(e, '测试失败。'));
    }
  }

  function removeConfig(c: ModelConfig) {
    modal.confirm({
      title: '删除模型配置',
      content: `确定删除「${c.name}」吗?此操作不可撤销。`,
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        // 删除接口返回的是 Settings:用来确认当前服务是否还指向被删的配置。
        const res = await run(api.deleteModelConfig(c.id));
        if (res.data.model_source === 'custom' && !res.data.custom_config_id) {
          await run(api.patchSettings({ model_source: 'agentarts', custom_config_id: null }));
          message.warning('已删除，并切回默认服务。');
        } else {
          message.success('已删除');
        }
        configs.reload();
        settings.reload();
      },
    });
  }

  async function setModelSource(v: string | number) {
    const next = v as 'agentarts' | 'custom';
    if (next === 'agentarts') {
      try {
        await run(api.patchSettings({ model_source: 'agentarts', custom_config_id: null }));
        settings.reload();
      } catch (e) {
        message.error(describeError(e, '保存失败。'));
      }
      return;
    }

    // 切到自定义:必须已有测试通过的配置,并明确告知数据会发往外部服务。
    const list = configs.data ?? [];
    const usable = list.find((c) => c.last_test_status === 'passed') ?? null;
    if (!usable) {
      message.warning(list.length > 0 ? '请先测试通过一个自定义模型,再切换。' : '请先添加一个自定义模型配置。');
      return;
    }

    const confirmed = await new Promise<boolean>((resolve) => {
      modal.confirm({
        title: '切换到自定义服务',
        content: '目标、任务和聊天内容会发送到你配置的外部模型服务，由该服务生成计划。确定切换吗？',
        okText: '继续切换',
        cancelText: '取消',
        onOk: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!confirmed) return;

    try {
      await run(
        api.patchSettings({
          model_source: 'custom',
          custom_config_id: usable.id,
          confirm_external_processing: true,
        }),
      );
      settings.reload();
    } catch (e) {
      message.error(describeError(e, '保存失败。'));
    }
  }

  async function setHistory(v: boolean) {
    try {
      await run(api.patchSettings({ store_conversation_history: v }));
      settings.reload();
    } catch (e) {
      message.error(describeError(e, '保存失败。'));
    }
  }

  async function exportData() {
    try {
      // 导出接口不走 { data, meta } 信封,直接返回 DataExport 顶层对象。
      const exported = await api.exportWorkspace();
      const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `workspace-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      message.success('已导出');
    } catch (e) {
      if (isApiError(e) && e.isUnauthorized) {
        await refreshSession();
        navigate('/unlock', { replace: true });
        return;
      }
      message.error(describeError(e, '导出失败。'));
    }
  }

  function clearData(scope: 'conversations' | 'all') {
    const onlyChat = scope === 'conversations';
    let typed = '';
    modal.confirm({
      title: onlyChat ? '清空聊天记录' : '清空全部数据',
      content: (
        <div style={{ display: 'grid', gap: 8 }}>
          <p style={{ margin: 0 }}>
            {onlyChat
              ? '只删除对话消息，目标、任务和日历保留。请输入「清除」确认。'
              : '将删除所有目标、任务、消息与配置，且不可恢复。请输入「清除」确认。'}
          </p>
          <Input placeholder="清除" onChange={(e) => (typed = e.target.value)} />
        </div>
      ),
      okText: onlyChat ? '清空聊天' : '清空',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        if (typed.trim() !== '清除') {
          message.error('请先输入「清除」两个字。');
          return Promise.reject();
        }
        const res = await run(api.clearWorkspaceData({ base_revision: revision, confirm_text: typed.trim(), scope }));
        message.success(res.data.message);
        poke();
      },
    });
  }

  async function logout() {
    try {
      await run(api.deleteSession());
      await refreshSession();
      navigate('/unlock', { replace: true });
    } catch (e) {
      message.error(describeError(e, '退出失败。'));
    }
  }

  const s = settings.data;

  return (
    <div className="screen">
      <PageHeader
        title="设置"
        sub="模型服务与数据偏好"
        right={s?.default_provider_simulated ? <SimulatedBadge /> : undefined}
      />

      {settings.loading && (
        <div className="center-spin">
          <Spin />
        </div>
      )}

      {!settings.loading && settings.error && (
        <div className="empty-box">
          <p>{settings.error}</p>
        </div>
      )}

      {!settings.loading && s && (
        <>
          <section className={`${styles.card} card`}>
            <h3 className={styles.cardTitle}>模型服务</h3>
            <div className={styles.row}>
              <div className={styles.rowText}>
                <span className="label">默认服务</span>
                <span className="field-hint">
                  {s.default_provider_ready ? '默认服务已就绪' : '默认服务未就绪,当前为模拟模式'}
                </span>
              </div>
              <PillTabs
                ariaLabel="模型服务来源"
                options={[
                  { label: 'AgentArts', value: 'agentarts' },
                  { label: '自定义', value: 'custom' },
                ]}
                value={s.model_source}
                onChange={setModelSource}
              />
            </div>

            <div className={styles.configHead}>
              <span className="label">自定义模型</span>
              <button className={styles.addBtn} onClick={openAdd}>
                <PlusOutlined /> 添加
              </button>
            </div>

            {configs.loading ? (
              <div className="center-spin">
                <Spin />
              </div>
            ) : (configs.data ?? []).length === 0 ? (
              <p className={styles.emptyText}>还没有自定义模型,可添加一个 OpenAI 兼容接口。</p>
            ) : (
              <div className="list-gap">
                {(configs.data ?? []).map((c) => (
                  <div key={c.id} className={styles.configCard}>
                    <div className={styles.configInfo}>
                      <span className={styles.configName}>{c.name}</span>
                      <span className={styles.configMeta}>
                        {c.model} · <span className={`chip ${c.last_test_status === 'passed' ? styles.passChip : c.last_test_status === 'failed' ? styles.failChip : styles.neverChip}`}>
                          {TEST_LABEL[c.last_test_status]}
                        </span>
                      </span>
                    </div>
                    <div className={styles.configBtns}>
                      <button className={styles.linkBtn} onClick={() => testConfig(c)}>
                        测试
                      </button>
                      <button className={styles.linkBtn} onClick={() => openEdit(c)}>
                        编辑
                      </button>
                      <button className={styles.linkBtnDanger} onClick={() => removeConfig(c)}>
                        删除
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className={`${styles.card} card`}>
            <h3 className={styles.cardTitle}>隐私数据</h3>
            <div className={styles.row}>
              <div className={styles.rowText}>
                <span className="label">保存对话记录</span>
                <span className="field-hint">关闭后,聊天内容不会被持久化。</span>
              </div>
              <Switch checked={s.store_conversation_history} onChange={setHistory} />
            </div>
          </section>

          <section className={`${styles.card} card`}>
            <h3 className={styles.cardTitle}>数据</h3>
            <div className="list-gap">
              <button className={styles.rowBtn} onClick={exportData}>
                <DownloadOutlined className={styles.rowIcon} />
                <span>导出工作区数据(JSON)</span>
              </button>
              <button className={`${styles.rowBtn} ${styles.dangerText}`} onClick={() => clearData('conversations')}>
                <DeleteOutlined className={styles.rowIcon} />
                <span>清空聊天记录</span>
              </button>
              <button className={`${styles.rowBtn} ${styles.dangerText}`} onClick={() => clearData('all')}>
                <DeleteOutlined className={styles.rowIcon} />
                <span>清空全部数据</span>
              </button>
            </div>
          </section>

          <button className={`${styles.logout} btn btn-ghost btn-block`} onClick={logout}>
            <LogoutOutlined /> 退出解锁
          </button>
        </>
      )}

      <Modal open={configOpen} onCancel={() => setConfigOpen(false)} title={editing ? '编辑模型' : '添加模型'} footer={null} centered>
        <div className={styles.editForm}>
          <div className="field">
            <label className="label" htmlFor="cfg-name">名称</label>
            <input id="cfg-name" className="input" placeholder="例如:我的网关" value={cfgName} onChange={(e) => setCfgName(e.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="cfg-url">Base URL</label>
            <input id="cfg-url" className="input" placeholder="https://api.example.com/v1" value={cfgBaseUrl} onChange={(e) => setCfgBaseUrl(e.target.value)} inputMode="url" />
          </div>
          <div className="field">
            <label className="label" htmlFor="cfg-model">模型名</label>
            <input id="cfg-model" className="input" placeholder="例如:gpt-4o-mini" value={cfgModel} onChange={(e) => setCfgModel(e.target.value)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="cfg-key">
              API Key{editing ? '(留空保持不变)' : ''}
            </label>
            <input id="cfg-key" className="input" type="password" placeholder="仅保存在后端,前端不落盘" value={cfgKey} onChange={(e) => setCfgKey(e.target.value)} autoComplete="off" />
          </div>
          <button className="btn btn-primary btn-block" disabled={cfgBusy || !cfgName.trim() || !cfgBaseUrl.trim() || !cfgModel.trim()} onClick={saveConfig}>
            {cfgBusy ? '保存中…' : '保存'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
