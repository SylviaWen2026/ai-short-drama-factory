import type React from 'react';
import { useEffect, useState } from 'react';
import type {
  ApiCredentialRecord,
  AppSettings,
  AudioAssetRecord,
  CharacterRecord,
  CharacterCandidateRecord,
  EpisodeRecord,
  GenerationTaskRecord,
  HealthResponse,
  ParsedEpisode,
  ProjectRecord,
  PromptModelName,
  StoryboardRecord,
  VoiceRecord,
  VoiceSettingsRecord,
} from '../api';
import {
  appendScript,
  assetPreviewUrl,
  composeEpisodeTasks,
  deleteStoryboard,
  deleteCharacter,
  deleteStoryboardTaskPair,
  detectCharacterCandidates,
  generateEpisodeTasks,
  generateAudioAsset,
  generateStoryboards,
  getHealth,
  getSettings,
  getVoiceSettings,
  importScript,
  listApiCredentials,
  listAudioAssets,
  listCharacters,
  listEpisodes,
  listProjects,
  listStoryboards,
  listTasks,
  listVoices,
  parseScript,
  refreshTasks,
  rewriteStoryboard,
  saveApiCredential,
  saveAudioAsset,
  saveCharacter,
  saveSettings,
  saveVoice,
  saveVoiceSettings,
  taskOutputUrl,
  updateTaskStatus,
  updateStoryboard,
  uploadAsset,
} from '../api';

type PageId =
  | 'projects'
  | 'settings'
  | 'project-detail'
  | 'episode-workbench'
  | 'storyboard-editor'
  | 'characters'
  | 'tasks';

type CharacterImageKey =
  | 'fullFrontImage'
  | 'fullLeftImage'
  | 'fullRightImage'
  | 'fullBackImage'
  | 'faceFrontImage'
  | 'faceLeftImage'
  | 'faceRightImage';

type StoryboardReferenceImage = {
  path: string;
  mode: 'style' | 'composition';
};

type CharacterCandidate = {
  name: string;
  count: number;
  sources: string[];
  exists: boolean;
  description?: string;
};

const navItems: Array<{ id: PageId; label: string; description: string }> = [
  { id: 'projects', label: '项目', description: '创建和打开短剧项目' },
  { id: 'settings', label: '设置', description: '目录、缓存和模型 API' },
  { id: 'project-detail', label: '项目详情', description: '集数、资产和导出入口' },
  { id: 'episode-workbench', label: '集数工作台', description: '导入文案并识别集数' },
  { id: 'storyboard-editor', label: '分镜编辑', description: '生成、预览、编辑分镜' },
  { id: 'characters', label: '角色与音色', description: '上传参考图和音频样本' },
  { id: 'tasks', label: '任务中心', description: '生成进度、暂停、继续和重试' },
];

const imageSlots: Array<{ key: CharacterImageKey; label: string }> = [
  { key: 'fullFrontImage', label: '全身正面' },
  { key: 'fullLeftImage', label: '全身左侧面' },
  { key: 'fullRightImage', label: '全身右侧面' },
  { key: 'fullBackImage', label: '全身背面' },
  { key: 'faceFrontImage', label: '面部正面特写' },
  { key: 'faceLeftImage', label: '面部左侧脸特写' },
  { key: 'faceRightImage', label: '面部右侧脸特写' },
];

const sampleScript = `第1集 初遇
夜晚，主角第一次发现自己能看见未来的画面。他站在雨中的便利店门口，看见三分钟后的车祸。

第2集 试探
主角开始验证这些画面是否真实，并试图改变一个小事件。`;

const SCRIPT_IMPORT_CHAR_LIMIT = 150000;

type WorkflowTip = {
  title: string;
  body: string;
  actions?: Array<{
    label: string;
    page?: PageId;
  }>;
};

const WORKFLOW_GUIDE_STORAGE_KEY = 'short-drama-workflow-guide-seen-v1';

const startupWorkflowTip: WorkflowTip = {
  title: '从这里开始制作短剧',
  body: [
    '1. 先到“设置”检查 API Key、存储目录和 ffmpeg。',
    '2. 到“集数工作台”粘贴小说或上传 TXT/MD，点击“识别集数”。',
    '3. 确认集数后点击“导入项目”。',
    '4. 到“分镜编辑”生成并检查分镜：满意点“加入本集”或“锁定确认”，不满意填写“重写要求”后点“按要求重写当前分镜”。',
    '5. 到“角色与音色”识别角色、合并误识别角色，并把音色绑定到角色。',
    '6. 到“任务中心”选择视频模型、配乐/环境音，创建整集生成任务，最后等待队列完成合成。',
  ].join('\n'),
  actions: [
    { label: '去设置', page: 'settings' },
    { label: '开始导入文案', page: 'episode-workbench' },
  ],
};

function showWorkflowTip(tip: WorkflowTip) {
  window.dispatchEvent(new CustomEvent<WorkflowTip>('workflow-tip', { detail: tip }));
}

function showStoryboardStatusTip(status: StoryboardRecord['status']) {
  if (status === 'selected' || status === 'confirmed') {
    showWorkflowTip({
      title: '这条分镜已加入合成',
      body:
        '继续检查下一条分镜。所有需要的视频都“加入本集”或“锁定确认”后，进入“角色与音色”绑定角色音色，再到“任务中心”创建整集任务。',
      actions: [
        { label: '去角色与音色', page: 'characters' },
        { label: '继续分镜', page: 'storyboard-editor' },
      ],
    });
    return;
  }

  if (status === 'pending') {
    showWorkflowTip({
      title: '已标记待定',
      body:
        '待定分镜不会进入最终合成。后续满意时改为“加入本集”，不需要时可以点“废弃”或“删除”。',
      actions: [{ label: '继续检查分镜', page: 'storyboard-editor' }],
    });
    return;
  }

  if (status === 'rejected') {
    showWorkflowTip({
      title: '已废弃这条分镜',
      body:
        '废弃分镜不会进入本集成片。请继续检查剩余分镜，确保最终至少有一条“加入本集”或“锁定确认”。',
      actions: [{ label: '继续检查分镜', page: 'storyboard-editor' }],
    });
    return;
  }

  showWorkflowTip({
    title: '草稿已保存',
    body: '草稿不会进入最终合成。满意后点“加入本集”；不满意请填写“重写要求”后重写。',
    actions: [{ label: '继续检查分镜', page: 'storyboard-editor' }],
  });
}

export function App() {
  const [activePage, setActivePage] = useState<PageId>('projects');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [workflowTip, setWorkflowTip] = useState<WorkflowTip | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;

    const check = () => {
      getHealth()
        .then((value) => {
          if (!stopped) {
            setHealth(value);
            setHealthError(null);
          }
        })
        .catch((error: unknown) => {
          if (!stopped) {
            setHealth(null);
            setHealthError(error instanceof Error ? error.message : '无法连接本地服务');
            timer = window.setTimeout(check, 1200);
          }
        });
    };

    check();
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const onWorkflowTip = (event: Event) => {
      setWorkflowTip((event as CustomEvent<WorkflowTip>).detail);
    };

    window.addEventListener('workflow-tip', onWorkflowTip);
    if (!window.localStorage.getItem(WORKFLOW_GUIDE_STORAGE_KEY)) {
      window.setTimeout(() => setWorkflowTip(startupWorkflowTip), 300);
      window.localStorage.setItem(WORKFLOW_GUIDE_STORAGE_KEY, '1');
    }

    return () => window.removeEventListener('workflow-tip', onWorkflowTip);
  }, []);

  const currentPage = navItems.find((item) => item.id === activePage) ?? navItems[0]!;

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand-block">
          <p className="eyebrow">AI 短剧工厂</p>
          <h1>短剧生产工作台</h1>
        </div>
        <nav className="nav-list" aria-label="主导航">
          {navItems.map((item) => (
            <button
              className={item.id === activePage ? 'nav-item active' : 'nav-item'}
              key={item.id}
              onClick={() => setActivePage(item.id)}
              type="button"
            >
              <span>{item.label}</span>
              <small>{item.description}</small>
            </button>
          ))}
        </nav>
        <div className="service-status">
          <span className={health?.ok ? 'status-dot ok' : 'status-dot'} />
          <div>
            <strong>{health?.ok ? '本地服务已连接' : '等待本地服务'}</strong>
            <small>{healthError ?? health?.service ?? 'http://127.0.0.1:48180'}</small>
          </div>
        </div>
      </aside>

      <section className="workspace-panel">
        <header className="page-header">
          <div>
            <p className="eyebrow">本地网页式工具</p>
            <h2>{currentPage.label}</h2>
            <p>{currentPage.description}</p>
          </div>
          <button className="primary-action" onClick={() => setWorkflowTip(startupWorkflowTip)} type="button">
            操作引导
          </button>
        </header>

        {activePage === 'projects' ? <ProjectsPage /> : null}
        {activePage === 'settings' ? <SettingsPage health={health} /> : null}
        {activePage === 'project-detail' ? <ProjectDetailPage /> : null}
        {activePage === 'episode-workbench' ? <EpisodeWorkbenchPage /> : null}
        {activePage === 'storyboard-editor' ? <StoryboardEditorPage /> : null}
        {activePage === 'characters' ? <CharactersPageV2 /> : null}
        {activePage === 'tasks' ? <TasksPage /> : null}
        <WorkflowGuideModal
          tip={workflowTip}
          onClose={() => setWorkflowTip(null)}
          onNavigate={setActivePage}
        />
      </section>
    </main>
  );
}

function WorkflowGuideModal({
  tip,
  onClose,
  onNavigate,
}: {
  tip: WorkflowTip | null;
  onClose: () => void;
  onNavigate: (page: PageId) => void;
}) {
  if (!tip) return null;

  return (
    <div className="guide-backdrop" role="presentation">
      <section
        aria-labelledby="workflow-guide-title"
        aria-modal="true"
        className="guide-dialog"
        role="dialog"
      >
        <div className="guide-heading">
          <div>
            <p className="eyebrow">操作提醒</p>
            <h3 id="workflow-guide-title">{tip.title}</h3>
          </div>
          <button aria-label="关闭操作提醒" className="guide-close" onClick={onClose} type="button">
            ×
          </button>
        </div>
        <p className="guide-body">{tip.body}</p>
        <div className="guide-actions">
          {tip.actions?.map((action) => (
            <button
              className={action.page ? 'primary-action' : ''}
              key={`${action.label}-${action.page ?? 'close'}`}
              onClick={() => {
                if (action.page) onNavigate(action.page);
                onClose();
              }}
              type="button"
            >
              {action.label}
            </button>
          ))}
          <button onClick={onClose} type="button">
            知道了
          </button>
        </div>
      </section>
    </div>
  );
}

function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [message, setMessage] = useState('正在加载项目...');

  useEffect(() => {
    listProjects()
      .then((items) => {
        setProjects(items);
        setMessage(items.length > 0 ? `已找到 ${items.length} 个项目` : '还没有项目');
      })
      .catch((error: unknown) =>
        setMessage(error instanceof Error ? error.message : '项目加载失败'),
      );
  }, []);

  return (
    <div className="content-grid two-columns">
      <section className="section-panel">
        <div className="section-heading">
          <h3>最近项目</h3>
          <span className="muted">{message}</span>
        </div>
        {projects.length === 0 ? (
          <EmptyState title="还没有项目" description="请先进入“集数工作台”导入分集文案。" />
        ) : (
          <div className="table-like">
            {projects.map((project) => (
              <div className="table-row" key={project.id}>
                <span>{project.name}</span>
                <small>{project.updatedAt}</small>
                <button type="button">打开</button>
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="section-panel">
        <h3>验收主流程</h3>
        <ol className="flow-list">
          <li>导入分集文案</li>
          <li>识别并预览集数</li>
          <li>保存成本地项目</li>
          <li>选择集数并生成分镜</li>
          <li>创建整集生成任务并导出文件</li>
        </ol>
      </section>
    </div>
  );
}

function SettingsPage({ health }: { health: HealthResponse | null }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [credentials, setCredentials] = useState<ApiCredentialRecord[]>([]);
  const [message, setMessage] = useState('正在读取设置...');
  const promptProviders = credentials.filter((item) =>
    ['gpt', 'gemini', 'doubao'].includes(item.provider),
  );
  const videoProviders = credentials.filter((item) =>
    ['jimeng-2', 'grok-imagine'].includes(item.provider),
  );
  const voiceProviders = credentials.filter((item) => item.provider === 'voice-clone');

  useEffect(() => {
    Promise.all([getSettings(), listApiCredentials()])
      .then(([nextSettings, nextCredentials]) => {
        setSettings(nextSettings);
        setCredentials(nextCredentials);
        setMessage('设置已载入');
      })
      .catch((error: unknown) =>
        setMessage(error instanceof Error ? error.message : '设置读取失败'),
      );
  }, []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;

    setMessage('正在保存本地设置...');
    try {
      setSettings(await saveSettings(settings));
      setMessage('本地设置已保存');
      showWorkflowTip({
        title: '本地设置已保存',
        body:
          '下一步确认视频、配音和大模型 API 是否可用。设置完成后进入“集数工作台”，粘贴小说或上传 TXT/MD 开始导入。',
        actions: [{ label: '去集数工作台', page: 'episode-workbench' }],
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '设置保存失败');
    }
  }

  async function handleSaveCredential(credential: ApiCredentialRecord) {
    setMessage(`正在保存 ${credential.displayName}...`);
    try {
      const saved = await saveApiCredential(credential);
      setCredentials((current) =>
        current.map((item) =>
          item.provider === saved.provider
            ? saved
            : saved.enabled && isSameProviderGroup(item.provider, saved.provider)
              ? { ...item, enabled: false }
              : item,
        ),
      );
      setMessage(`${saved.displayName} 已保存`);
      showWorkflowTip({
        title: `${saved.displayName} 已保存`,
        body:
          '继续保存其他需要的 API Key。文案和分镜需要大模型；视频生成需要 Grok 或即梦；配音需要 MiniMax / voice-clone。',
        actions: [{ label: '继续设置', page: 'settings' }],
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'API 设置保存失败');
    }
  }

  function updateCredential(provider: string, patch: Partial<ApiCredentialRecord>) {
    setCredentials((current) =>
      current.map((item) => {
        if (item.provider === provider) return { ...item, ...patch };
        if (patch.enabled === true && isSameProviderGroup(item.provider, provider)) {
          return { ...item, enabled: false };
        }
        return item;
      }),
    );
  }

  return (
    <div className="content-stack">
      <section className="section-panel">
        <div className="section-heading">
          <h3>本地运行状态</h3>
          <span className="pill">{health?.databaseInitialized ? '数据库已就绪' : '未连接'}</span>
        </div>
        <dl className="detail-list">
          <DetailItem label="项目根目录" value={health?.projectRoot ?? '-'} />
          <DetailItem label="缓存目录" value={health?.cacheDir ?? '-'} />
          <DetailItem label="数据库" value={health?.databasePath ?? '-'} />
        </dl>
      </section>

      <section className="section-panel">
        <div className="section-heading">
          <h3>基础设置</h3>
          <span className="muted">{message}</span>
        </div>
        <form className="settings-form" onSubmit={handleSubmit}>
          <TextField
            label="工作目录"
            value={settings?.workspaceDir ?? ''}
            onChange={(value) =>
              setSettings((current) => (current ? { ...current, workspaceDir: value } : current))
            }
          />
          <TextField
            label="数据库路径"
            value={settings?.databasePath ?? ''}
            onChange={(value) =>
              setSettings((current) => (current ? { ...current, databasePath: value } : current))
            }
          />
          <TextField
            label="缓存目录"
            value={settings?.cacheDir ?? ''}
            onChange={(value) =>
              setSettings((current) => (current ? { ...current, cacheDir: value } : current))
            }
          />
          <TextField
            label="FFmpeg 路径"
            value={settings?.ffmpegPath ?? ''}
            onChange={(value) =>
              setSettings((current) =>
                current ? { ...current, ffmpegPath: value || null } : current,
              )
            }
          />
          <p className="field-help">
            真实环境建议留空，软件会自动使用安装包内置 FFmpeg。只有你要指定自己的
            ffmpeg.exe 时，才填写完整路径，例如 E:\tools\ffmpeg\bin\ffmpeg.exe。
          </p>
          <button className="primary-action form-action" type="submit">
            保存基础设置
          </button>
        </form>
      </section>

      <section className="section-panel">
        <div className="section-heading">
          <h3>模型 API 设置中心</h3>
          <span className="muted">同一组模型只能启用一个，API Key 由客户自己填写。</span>
        </div>
        <ProviderGroup
          title="分镜/提示词模型"
          items={promptProviders}
          onSave={handleSaveCredential}
          onUpdate={updateCredential}
        />
        <ProviderGroup
          title="视频生成模型"
          items={videoProviders}
          onSave={handleSaveCredential}
          onUpdate={updateCredential}
        />
        <ProviderGroup
          title="语音与音色模型"
          items={voiceProviders}
          onSave={handleSaveCredential}
          onUpdate={updateCredential}
        />
      </section>
    </div>
  );
}

function ProviderGroup({
  title,
  items,
  onSave,
  onUpdate,
}: {
  title: string;
  items: ApiCredentialRecord[];
  onSave: (credential: ApiCredentialRecord) => void;
  onUpdate: (provider: string, patch: Partial<ApiCredentialRecord>) => void;
}) {
  return (
    <div className="provider-group">
      <h4>{title}</h4>
      <div className="provider-card-grid">
        {items.map((credential) => (
          <div className="provider-card" key={credential.provider}>
            <div className="section-heading compact-heading">
              <div>
                <strong>{credential.displayName}</strong>
                <small>{credential.provider}</small>
              </div>
              <label className="switch-label">
                <input
                  checked={credential.enabled}
                  onChange={(event) =>
                    onUpdate(credential.provider, { enabled: event.target.checked })
                  }
                  type="checkbox"
                />
                启用
              </label>
            </div>
            <div className="settings-form">
              <SelectField
                label="接口协议"
                value={credential.protocol}
                onChange={(value) => onUpdate(credential.provider, { protocol: value })}
              >
                <option value="openai-compatible">OpenAI 兼容</option>
                <option value="gemini-native">Gemini 原生</option>
                <option value="generic-video-sync">通用视频同步</option>
                <option value="generic-video-async">通用视频异步</option>
                <option value="yunwu-seedance-video">云雾 Seedance 视频</option>
                <option value="yunwu-jimeng-video">云雾即梦旧接口</option>
                <option value="yunwu-grok-video">云雾 Grok 视频</option>
                <option value="generic-audio">通用音频</option>
                <option value="minimax-voice-clone">MiniMax 声音克隆</option>
              </SelectField>
              <TextField
                label="接口地址 Base URL"
                value={credential.baseUrl}
                onChange={(value) => onUpdate(credential.provider, { baseUrl: value })}
              />
              <TextField
                label="默认模型名"
                value={credential.modelName}
                onChange={(value) => onUpdate(credential.provider, { modelName: value })}
              />
              <TextField
                label="生成接口路径"
                value={credential.createPath}
                onChange={(value) => onUpdate(credential.provider, { createPath: value })}
              />
              <TextField
                label="查询/上传接口路径"
                value={credential.statusPath}
                onChange={(value) => onUpdate(credential.provider, { statusPath: value })}
              />
              <PasswordField
                label="API Key"
                value={credential.apiKey}
                onChange={(value) => onUpdate(credential.provider, { apiKey: value })}
              />
            </div>
            <div className="provider-footer">
              <small>{credential.apiKey ? '已填写 Key' : '未填写 Key'}</small>
              <button className="primary-action" onClick={() => onSave(credential)} type="button">
                保存接口
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function isSameProviderGroup(leftProvider: string, rightProvider: string) {
  return (
    providerGroup(leftProvider) !== '' &&
    providerGroup(leftProvider) === providerGroup(rightProvider)
  );
}

function providerGroup(provider: string) {
  if (['gpt', 'gemini', 'doubao'].includes(provider)) return 'prompt';
  if (['jimeng-2', 'grok-imagine'].includes(provider)) return 'video';
  if (provider === 'voice-clone') return 'voice';
  return '';
}

function getVideoSpec(provider: string) {
  if (provider === 'grok-imagine') {
    return {
      aspectRatios: ['9:16', '16:9', '1:1', '2:3', '3:2'],
      resolutions: ['720p', '1080p'],
      durations: [10],
      note: 'Grok Imagine（云雾统一接口）使用 grok-video-3；比例按 9:16/16:9/1:1/2:3/3:2 发送，size 按 720P/1080P 发送，时长仅用于合成预估。',
    };
  }

  if (provider === 'mock-video') {
    return {
      aspectRatios: ['16:9', '9:16', '1:1'],
      resolutions: ['720p', '1080p'],
      durations: [5, 10],
      note: 'Mock 视频只用于验收流程，不会真实消耗 API。',
    };
  }

  return {
    aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
    resolutions: ['720p', '1080p'],
    durations: [5, 10],
    note: 'Seedance 使用云雾 /volc 内容生成任务接口；参考图会作为 content.image_url 发送。',
  };
}

function ProjectDetailPage() {
  return (
    <div className="content-grid two-columns">
      <section className="section-panel">
        <h3>集数列表</h3>
        <EmptyState
          title="项目详情页待接入"
          description="当前请在“分镜编辑”和“任务中心”里选择项目与集数。"
        />
      </section>
      <section className="section-panel">
        <h3>项目资产</h3>
        <div className="metric-grid">
          <Metric label="角色" value="0" />
          <Metric label="音色" value="0" />
          <Metric label="任务" value="0" />
          <Metric label="导出" value="0" />
        </div>
      </section>
    </div>
  );
}

function EpisodeWorkbenchPage() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [projectName, setProjectName] = useState('Mock 验收项目');
  const [rawText, setRawText] = useState(sampleScript);
  const [episodes, setEpisodes] = useState<ParsedEpisode[]>([]);
  const [mode, setMode] = useState('new');
  const [appendProjectId, setAppendProjectId] = useState('');
  const [selectedEpisodeId, setSelectedEpisodeId] = useState('');
  const [message, setMessage] = useState('粘贴文案后点击“识别集数”。');
  const charCount = rawText.length;
  const overLimit = charCount > SCRIPT_IMPORT_CHAR_LIMIT;
  const selectedEpisode =
    episodes.find((episode) => episode.id === selectedEpisodeId) ?? episodes[0];

  useEffect(() => {
    listProjects().then((items) => {
      setProjects(items);
      setAppendProjectId(items[0]?.id ?? '');
    });
  }, []);

  async function handleParse() {
    if (overLimit) {
      window.alert('当前文案超过 150000 字，建议分段导入后再识别集数。');
      setMessage('文案过长，已阻止识别集数');
      return;
    }

    setMessage('正在识别集数...');
    try {
      const items = await parseScript(rawText);
      setEpisodes(items);
      setSelectedEpisodeId(items[0]?.id ?? '');
      setMessage(`已识别 ${items.length} 集`);
      showWorkflowTip({
        title: '集数已识别，下一步导入项目',
        body:
          '先在下方确认每一集标题和正文是否正确。确认无误后点击“导入项目”；如果分集不对，回到文案里调整章节标题后再次点击“识别集数”。',
        actions: [{ label: '继续导入', page: 'episode-workbench' }],
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '集数识别失败');
    }
  }

  async function handleImport() {
    if (overLimit) {
      window.alert('当前文案超过 150000 字，已阻止导入。建议分段导入。');
      setMessage('文案过长，已阻止导入');
      return;
    }

    if (mode === 'append' && !appendProjectId) {
      setMessage('请选择要追加导入的项目');
      return;
    }

    setMessage(mode === 'append' ? '正在追加导入到当前项目...' : '正在导入项目...');
    try {
      const result =
        mode === 'append'
          ? await appendScript({ projectId: appendProjectId, rawText })
          : await importScript({ projectName, rawText });
      setEpisodes(result.episodes);
      setSelectedEpisodeId(result.episodes[0]?.id ?? '');
      setMessage(
        mode === 'append' ? `已追加到“${result.project.name}”` : `已导入“${result.project.name}”`,
      );
      showWorkflowTip({
        title: '项目已导入，下一步生成分镜',
        body:
          '现在进入“分镜编辑”，选择刚导入的项目和集数。先设置分镜数量、单条时长、风格和视频比例，再点击“生成分镜”。',
        actions: [{ label: '去分镜编辑', page: 'storyboard-editor' }],
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '项目导入失败');
    }
  }

  return (
    <div className="content-stack">
      <section className="section-panel">
        <div className="section-heading">
          <h3>导入分集文案</h3>
          <div className="button-group">
            <label className="file-button">
              上传 TXT/MD
              <input
                accept=".txt,.md,text/plain,text/markdown"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (file) {
                    setRawText(await file.text());
                    setMessage(`已读取文件：${file.name}`);
                  }
                }}
                type="file"
              />
            </label>
            <button onClick={handleParse} type="button">
              识别集数
            </button>
            <button className="primary-action" onClick={handleImport} type="button">
              导入项目
            </button>
          </div>
        </div>
        <div className="control-grid">
          <SelectField label="导入方式" value={mode} onChange={setMode}>
            <option value="new">新建项目导入</option>
            <option value="append">追加到已有项目</option>
          </SelectField>
          {mode === 'append' ? (
            <SelectField label="追加到项目" value={appendProjectId} onChange={setAppendProjectId}>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </SelectField>
          ) : (
            <TextField label="项目名称" value={projectName} onChange={setProjectName} />
          )}
        </div>
        <div className="script-input-wrap">
          <textarea
            className="script-input"
            onChange={(event) => setRawText(event.target.value)}
            value={rawText}
          />
          <span className={overLimit ? 'char-counter over-limit' : 'char-counter'}>
            当前 {charCount.toLocaleString()} 字
          </span>
        </div>
        <p className="muted">{message}</p>
      </section>

      <section className="section-panel">
        <div className="section-heading">
          <h3>已识别集数</h3>
          <select
            onChange={(event) => setSelectedEpisodeId(event.target.value)}
            value={selectedEpisode?.id ?? ''}
          >
            {episodes.length === 0 ? <option value="">暂无集数</option> : null}
            {episodes.map((episode) => (
              <option key={episode.id} value={episode.id}>
                {episode.title}
              </option>
            ))}
          </select>
        </div>
        {selectedEpisode ? (
          <div className="episode-preview">
            <div className="section-heading">
              <h3>{selectedEpisode.title}</h3>
              <span className="pill">第 {selectedEpisode.episodeNumber} 集</span>
            </div>
            <pre>{selectedEpisode.rawText}</pre>
          </div>
        ) : (
          <EmptyState
            title="还没有选择集数"
            description="支持格式：第1集、第一集、第 01 集、EP01、Episode 1。"
          />
        )}
      </section>
    </div>
  );
}

function StoryboardEditorPage() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [episodes, setEpisodes] = useState<EpisodeRecord[]>([]);
  const [storyboards, setStoryboards] = useState<StoryboardRecord[]>([]);
  const [tasks, setTasks] = useState<GenerationTaskRecord[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectedEpisodeId, setSelectedEpisodeId] = useState('');
  const [selectedStoryboardId, setSelectedStoryboardId] = useState('');
  const [promptModel, setPromptModel] = useState<PromptModelName>('mock');
  const [targetCount, setTargetCount] = useState(12);
  const [defaultShotDuration, setDefaultShotDuration] = useState(6);
  const [stylePreset, setStylePreset] = useState('都市复仇短剧，真实电影感');
  const [preserveDialogue, setPreserveDialogue] = useState(true);
  const [storyboardAspectRatio, setStoryboardAspectRatio] = useState('9:16');
  const [rewriteInstruction, setRewriteInstruction] = useState('');
  const [message, setMessage] = useState('请选择项目和集数后生成分镜。');
  const selectedStoryboard =
    storyboards.find((storyboard) => storyboard.id === selectedStoryboardId) ?? storyboards[0];
  const selectedDialogueLines = parseDialogueLines(selectedStoryboard?.dialogue ?? '');
  const selectedDialogueCharacters = getDialogueCharacterOptions(selectedStoryboard);

  useEffect(() => {
    listProjects().then((items) => {
      setProjects(items);
      setSelectedProjectId(items[0]?.id ?? '');
      setMessage(items.length > 0 ? '项目已载入' : '请先导入一个项目');
    });
  }, []);

  useEffect(() => {
    if (!selectedProjectId) return;
    listEpisodes(selectedProjectId).then((items) => {
      setEpisodes(items);
      setSelectedEpisodeId(items[0]?.id ?? '');
    });
  }, [selectedProjectId]);

  useEffect(() => {
    if (!selectedEpisodeId) return;
    Promise.all([listStoryboards(selectedEpisodeId), listTasks()]).then(([items, nextTasks]) => {
      setStoryboards(items);
      setTasks(nextTasks);
      setSelectedStoryboardId(items[0]?.id ?? '');
      setMessage(items.length > 0 ? `已载入 ${items.length} 条分镜` : '当前集数还没有分镜');
    });
  }, [selectedEpisodeId]);

  async function handleGenerate(replaceExisting: boolean) {
    if (!selectedEpisodeId) {
      setMessage('请先选择集数');
      return;
    }

    if (
      replaceExisting &&
      !window.confirm('替换已有分镜会覆盖这一集已经编辑好的分镜内容，确定要重新生成吗？')
    ) {
      setMessage('已取消替换已有分镜');
      return;
    }

    setMessage(replaceExisting ? '正在重新生成分镜...' : '正在生成分镜...');
    try {
      const items = await generateStoryboards({
        episodeId: selectedEpisodeId,
        promptModel,
        replaceExisting,
        targetCount,
        defaultDurationSeconds: defaultShotDuration,
        stylePreset,
        preserveDialogue,
        aspectRatio: storyboardAspectRatio,
      });
      setStoryboards(items);
      setSelectedStoryboardId(items[0]?.id ?? '');
      setMessage(`已生成 ${items.length} 条分镜`);
      showWorkflowTip({
        title: '分镜已生成，先逐条检查',
        body:
          '如果这条分镜满意，点击“加入本集”或“锁定确认”。如果不满意，填写“重写要求”，再点击“按要求重写当前分镜”。暂时拿不准就点“保存为待定”。',
        actions: [{ label: '继续检查分镜', page: 'storyboard-editor' }],
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '分镜生成失败');
    }
  }

  async function handleSave(status: StoryboardRecord['status']) {
    if (!selectedStoryboard) return;
    const saved = await updateStoryboard({ ...selectedStoryboard, status });
    setStoryboards((current) =>
      current.map((storyboard) => (storyboard.id === saved.id ? saved : storyboard)),
    );
    setSelectedStoryboardId(saved.id);
    setMessage(`分镜已保存为：${translateStoryboardStatus(status)}。`);
    showStoryboardStatusTip(status);
  }

  async function handleSetStoryboardStatus(
    storyboard: StoryboardRecord,
    status: StoryboardRecord['status'],
  ) {
    const saved = await updateStoryboard({ ...storyboard, status });
    setStoryboards((current) => current.map((item) => (item.id === saved.id ? saved : item)));
    setSelectedStoryboardId(saved.id);
    setMessage(`分镜 ${saved.sequence} 已标记为：${translateStoryboardStatus(saved.status)}。`);
    showStoryboardStatusTip(saved.status);
  }

  async function handleDeleteStoryboard(storyboard: StoryboardRecord) {
    if (!window.confirm(`确定删除分镜 ${storyboard.sequence}: ${storyboard.title} 吗？`)) return;

    const nextStoryboards = await deleteStoryboard(storyboard.id);
    setStoryboards(nextStoryboards);
    setSelectedStoryboardId(nextStoryboards[0]?.id ?? '');
    setMessage(`已删除分镜 ${storyboard.sequence}。`);
    showWorkflowTip({
      title: '分镜已删除',
      body: '删除后不会进入本集。请继续检查剩余分镜，确保至少有一条“加入本集”或“锁定确认”。',
      actions: [{ label: '继续检查分镜', page: 'storyboard-editor' }],
    });
  }

  async function handleRewriteStoryboard() {
    if (!selectedStoryboard) return;
    if (!rewriteInstruction.trim()) {
      setMessage('请先填写重写要求。');
      return;
    }

    const confirmed = window.confirm(
      `确定要按当前要求重写第 ${selectedStoryboard.sequence} 条分镜吗？\n\n重写会覆盖当前分镜的画面描述、台词、字幕、配音文本和视频提示词。`,
    );

    if (!confirmed) {
      setMessage('已取消重写当前分镜。');
      return;
    }

    setMessage('正在按要求重写当前分镜...');
    try {
      const saved = await rewriteStoryboard({
        storyboardId: selectedStoryboard.id,
        promptModel,
        rewriteInstruction,
      });
      setStoryboards((current) =>
        current.map((storyboard) => (storyboard.id === saved.id ? saved : storyboard)),
      );
      setSelectedStoryboardId(saved.id);
      setRewriteInstruction('');
      setMessage('当前分镜已按要求重写，请检查后保存或加入本集。');
      showWorkflowTip({
        title: '重写完成，请重新判断',
        body:
          '如果新分镜满意，点“加入本集”或“锁定确认”；如果仍不满意，继续补充重写要求再重写。',
        actions: [{ label: '继续检查分镜', page: 'storyboard-editor' }],
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '分镜重写失败');
    }
  }

  function updateSelectedStoryboard(patch: Partial<StoryboardRecord>) {
    if (!selectedStoryboard) return;
    setStoryboards((current) =>
      current.map((storyboard) =>
        storyboard.id === selectedStoryboard.id ? { ...storyboard, ...patch } : storyboard,
      ),
    );
  }

  function updateDialogueLine(
    index: number,
    patch: Partial<{ speaker: string; text: string }>,
  ) {
    const nextLines = ensureDialogueLines(selectedDialogueLines).map((line, lineIndex) =>
      lineIndex === index ? { ...line, ...patch } : line,
    );
    updateSelectedStoryboard({ dialogue: serializeDialogueLines(nextLines) });
  }

  function addDialogueLine() {
    updateSelectedStoryboard({
      dialogue: serializeDialogueLines([
        ...ensureDialogueLines(selectedDialogueLines),
        { speaker: selectedDialogueCharacters[0] ?? '', text: '' },
      ]),
    });
  }

  function removeDialogueLine(index: number) {
    const nextLines = ensureDialogueLines(selectedDialogueLines).filter(
      (_line, lineIndex) => lineIndex !== index,
    );
    updateSelectedStoryboard({ dialogue: serializeDialogueLines(nextLines) });
  }

  function findStoryboardTask(storyboardId: string, type: 'video' | 'voice') {
    return tasks.find(
      (task) =>
        task.episodeId === selectedEpisodeId &&
        task.storyboardId === storyboardId &&
        task.type === type &&
        task.status === 'completed' &&
        task.outputPath,
    );
  }

  async function handleReferenceImageUpload(file: File, mode: StoryboardReferenceImage['mode']) {
    if (!selectedProjectId || !selectedStoryboard) return;
    setMessage('正在上传分镜参考图...');
    const asset = await uploadAsset({
      projectId: selectedProjectId,
      assetType: 'storyboard-reference-images',
      slot: selectedStoryboard.id,
      file,
    });
    updateSelectedStoryboard({
      referenceImage: serializeStoryboardReferenceImages([
        ...parseStoryboardReferenceImages(selectedStoryboard.referenceImage),
        { path: asset.relativePath, mode },
      ]),
    });
    setMessage('分镜参考图已上传，请保存分镜');
    showWorkflowTip({
      title: '参考图已上传',
      body:
        '参考图只会影响后续视频生成提示。请先保存分镜，再决定这条分镜是“加入本集”“待定”还是继续重写。',
      actions: [{ label: '继续编辑分镜', page: 'storyboard-editor' }],
    });
  }

  return (
    <div className="content-stack">
      <section className="section-panel">
        <div className="section-heading">
          <h3>生成分镜</h3>
          <span className="muted">{message}</span>
        </div>
        <div className="control-grid">
          <SelectField label="项目" value={selectedProjectId} onChange={setSelectedProjectId}>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </SelectField>
          <SelectField label="集数" value={selectedEpisodeId} onChange={setSelectedEpisodeId}>
            {episodes.map((episode) => (
              <option key={episode.id} value={episode.id}>
                {episode.title}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="分镜模型"
            value={promptModel}
            onChange={(value) => setPromptModel(value as PromptModelName)}
          >
            <option value="mock">本地 Mock 生成器</option>
            <option value="gpt">GPT</option>
            <option value="gemini">Gemini</option>
            <option value="doubao">豆包</option>
          </SelectField>
          <NumberField label="目标分镜数量" value={targetCount} onChange={setTargetCount} />
          <NumberField
            label="默认单条时长"
            value={defaultShotDuration}
            onChange={setDefaultShotDuration}
          />
          <SelectField
            label="视频比例"
            value={storyboardAspectRatio}
            onChange={setStoryboardAspectRatio}
          >
            <option value="9:16">9:16</option>
            <option value="16:9">16:9</option>
            <option value="1:1">1:1</option>
          </SelectField>
          <TextField label="分镜风格" value={stylePreset} onChange={setStylePreset} />
          <label className="switch-label">
            <input
              checked={preserveDialogue}
              onChange={(event) => setPreserveDialogue(event.target.checked)}
              type="checkbox"
            />
            保留原文台词
          </label>
        </div>
        <div className="button-group form-footer">
          <button className="primary-action" onClick={() => handleGenerate(false)} type="button">
            生成分镜
          </button>
          <button onClick={() => handleGenerate(true)} type="button">
            替换已有分镜
          </button>
        </div>
      </section>

      <section className="section-panel">
        <div className="section-heading">
          <h3>分镜列表</h3>
          <select
            onChange={(event) => setSelectedStoryboardId(event.target.value)}
            value={selectedStoryboard?.id ?? ''}
          >
            {storyboards.map((storyboard) => (
              <option key={storyboard.id} value={storyboard.id}>
                {storyboard.sequence}. {storyboard.title}
              </option>
            ))}
          </select>
        </div>
        <p className="workflow-note">
          状态说明：草稿只保存编辑；待定/暂不合成不会进入生产；加入本集会生成视频和配音并参与合成；已确认表示最终锁定，也会参与合成。
        </p>
        <div className="table-like storyboard-list">
          {storyboards.map((storyboard) => {
            const videoTask = findStoryboardTask(storyboard.id, 'video');
            const voiceTask = findStoryboardTask(storyboard.id, 'voice');

            return (
              <div
                className={
                  storyboard.id === selectedStoryboard?.id ? 'table-row active-row' : 'table-row'
                }
                key={storyboard.id}
              >
                <button onClick={() => setSelectedStoryboardId(storyboard.id)} type="button">
                  #{storyboard.sequence}
                </button>
                <span>
                  <strong>{storyboard.title}</strong>
                  <small>{storyboard.characters || storyboard.scene || 'No characters set'}</small>
                  <StoryboardPreviewStrip videoTask={videoTask} voiceTask={voiceTask} />
                </span>
                <small className={`task-state ${storyboard.status}`}>
                  {translateStoryboardStatus(storyboard.status)}
                </small>
                <div className="button-group">
                  <button
                    onClick={() => handleSetStoryboardStatus(storyboard, 'pending')}
                    type="button"
                  >
                    暂不合成
                  </button>
                  <button
                    onClick={() => handleSetStoryboardStatus(storyboard, 'selected')}
                    type="button"
                  >
                    加入本集
                  </button>
                  <button
                    onClick={() => handleSetStoryboardStatus(storyboard, 'rejected')}
                    type="button"
                  >
                    废弃
                  </button>
                  <button onClick={() => handleDeleteStoryboard(storyboard)} type="button">
                    删除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {selectedStoryboard ? (
          <div className="storyboard-grid">
            <TextField
              label="分镜标题"
              value={selectedStoryboard.title}
              onChange={(value) => updateSelectedStoryboard({ title: value })}
            />
            <NumberField
              label="时长秒数"
              value={selectedStoryboard.durationSeconds}
              onChange={(value) => updateSelectedStoryboard({ durationSeconds: value })}
            />
            <TextAreaField
              label="原文片段"
              value={selectedStoryboard.sourceSegment}
              onChange={(value) => updateSelectedStoryboard({ sourceSegment: value })}
            />
            <TextAreaField
              label="画面描述"
              value={selectedStoryboard.visualDescription}
              onChange={(value) => updateSelectedStoryboard({ visualDescription: value })}
            />
            <TextField
              label="人物"
              value={selectedStoryboard.characters}
              onChange={(value) => updateSelectedStoryboard({ characters: value })}
            />
            <TextField
              label="场景"
              value={selectedStoryboard.scene}
              onChange={(value) => updateSelectedStoryboard({ scene: value })}
            />
            <TextField
              label="镜头语言"
              value={selectedStoryboard.cameraLanguage}
              onChange={(value) => updateSelectedStoryboard({ cameraLanguage: value })}
            />
            <TextField
              label="情绪"
              value={selectedStoryboard.mood}
              onChange={(value) => updateSelectedStoryboard({ mood: value })}
            />
            <TextAreaField
              label="台词"
              helper={
                <div className="dialogue-editor">
                  <div className="field-heading">
                    <strong>角色台词</strong>
                    <small>
                      一个分镜可以添加多个人物台词。每一行会自动汇总到台词原文，供配音和字幕使用。
                    </small>
                  </div>
                  {ensureDialogueLines(selectedDialogueLines).map((line, index) => (
                    <div className="dialogue-line-row" key={`${index}-${line.speaker}`}>
                      <select
                        aria-label={`第 ${index + 1} 句台词角色`}
                        onChange={(event) =>
                          updateDialogueLine(index, { speaker: event.target.value })
                        }
                        value={line.speaker}
                      >
                        <option value="">未指定角色</option>
                        {selectedDialogueCharacters.map((character) => (
                          <option key={character} value={character}>
                            {character}
                          </option>
                        ))}
                      </select>
                      <input
                        aria-label={`第 ${index + 1} 句台词内容`}
                        onChange={(event) => updateDialogueLine(index, { text: event.target.value })}
                        placeholder="输入这名角色的台词"
                        value={line.text}
                      />
                      <button onClick={() => removeDialogueLine(index)} type="button">
                        删除
                      </button>
                    </div>
                  ))}
                  <div className="button-group">
                    <button onClick={addDialogueLine} type="button">
                      添加角色台词
                    </button>
                  </div>
                </div>
              }
              value={selectedStoryboard.dialogue}
              onChange={(value) => updateSelectedStoryboard({ dialogue: value })}
            />
            <TextAreaField
              label="字幕"
              value={selectedStoryboard.subtitle}
              onChange={(value) => updateSelectedStoryboard({ subtitle: value })}
            />
            <TextAreaField
              label="配音文本"
              value={selectedStoryboard.voiceoverText}
              onChange={(value) => updateSelectedStoryboard({ voiceoverText: value })}
            />
            <TextAreaField
              label="视频提示词"
              value={selectedStoryboard.videoPrompt}
              onChange={(value) =>
                updateSelectedStoryboard({
                  videoPrompt: value,
                  promptStatus: selectedStoryboard.videoPromptLocked ? 'locked' : 'edited',
                  needsRegeneration: true,
                })
              }
            />
            <label className="switch-label">
              <input
                checked={selectedStoryboard.videoPromptLocked}
                onChange={(event) =>
                  updateSelectedStoryboard({
                    videoPromptLocked: event.target.checked,
                    promptStatus: event.target.checked ? 'locked' : 'edited',
                  })
                }
                type="checkbox"
              />
              锁定视频提示词，后续重写分镜时不自动覆盖
            </label>
            <TextField
              label="风格"
              value={selectedStoryboard.style}
              onChange={(value) => updateSelectedStoryboard({ style: value })}
            />
            <StoryboardReferenceField
              imagePath={selectedStoryboard.referenceImage}
              onChange={(images) =>
                updateSelectedStoryboard({
                  referenceImage: serializeStoryboardReferenceImages(images),
                })
              }
              onUpload={handleReferenceImageUpload}
            />
            <label className="switch-label">
              <input
                checked={selectedStoryboard.needsRegeneration}
                onChange={(event) =>
                  updateSelectedStoryboard({ needsRegeneration: event.target.checked })
                }
                type="checkbox"
              />
              标记为需要重新生成视频
            </label>
          </div>
        ) : (
          <EmptyState title="暂无分镜" description="请先选择集数并点击“生成分镜”。" />
        )}
        {selectedStoryboard ? (
          <div className="rewrite-panel">
            <div>
              <h4>重写当前分镜</h4>
              <p className="muted">
                对分镜内容、台词、字幕或视频提示词不满意时，先写清楚修改要求，再点击重写。
              </p>
            </div>
            <TextAreaField
              label="重写要求"
              value={rewriteInstruction}
              onChange={setRewriteInstruction}
            />
            <div className="button-group">
              <button onClick={handleRewriteStoryboard} type="button">
                按要求重写当前分镜
              </button>
            </div>
          </div>
        ) : null}
        <div className="button-group form-footer">
          <button onClick={() => handleSave('draft')} type="button">
            保存分镜
          </button>
          <button onClick={() => handleSave('pending')} type="button">
            保存为待定
          </button>
          <button className="primary-action" onClick={() => handleSave('selected')} type="button">
            加入本集
          </button>
          <button className="primary-action" onClick={() => handleSave('confirmed')} type="button">
            锁定确认
          </button>
        </div>
      </section>
    </div>
  );
}

function _CharactersPageLegacy() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [characters, setCharacters] = useState<CharacterRecord[]>([]);
  const [voices, setVoices] = useState<VoiceRecord[]>([]);
  const [projectId, setProjectId] = useState('');
  const [message, setMessage] = useState('请选择项目后维护角色库。');
  const [characterDraft, setCharacterDraft] = useState<CharacterRecord>(createEmptyCharacter(''));
  const [voiceDraft, setVoiceDraft] = useState<VoiceRecord>(createEmptyVoice(''));

  useEffect(() => {
    listProjects().then((items) => {
      setProjects(items);
      setProjectId(items[0]?.id ?? '');
    });
  }, []);

  useEffect(() => {
    if (!projectId) return;
    setCharacterDraft(createEmptyCharacter(projectId));
    setVoiceDraft(createEmptyVoice(projectId));
    Promise.all([listCharacters(projectId), listVoices(projectId)]).then(
      ([nextCharacters, nextVoices]) => {
        setCharacters(nextCharacters);
        setVoices(nextVoices);
        setMessage('角色库和音色库已载入');
      },
    );
  }, [projectId]);

  async function uploadCharacterImage(slot: CharacterImageKey, file: File) {
    if (!projectId) return;
    setMessage('正在上传角色参考图...');
    const asset = await uploadAsset({ projectId, assetType: 'characters', slot, file });
    setCharacterDraft((current) => ({ ...current, [slot]: asset.relativePath }));
    setMessage('角色参考图已上传');
  }

  async function uploadVoice(file: File) {
    if (!projectId) return;
    setMessage('正在上传音频样本...');
    const asset = await uploadAsset({ projectId, assetType: 'voices', slot: 'sample', file });
    setVoiceDraft((current) => ({ ...current, samplePath: asset.relativePath }));
    setMessage('音频样本已上传');
  }

  async function handleSaveCharacter() {
    const saved = await saveCharacter(characterDraft);
    setCharacters((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
    setCharacterDraft(createEmptyCharacter(projectId));
    setMessage('角色已保存');
  }

  async function handleSaveVoice() {
    const saved = await saveVoice(voiceDraft);
    setVoices(await listVoices(projectId));
    setVoiceDraft(createEmptyVoice(projectId));
    setMessage(saved.externalVoiceId ? `音色已保存：${saved.externalVoiceId}` : '音色已保存');
  }

  return (
    <div className="content-stack">
      <section className="section-panel">
        <div className="section-heading">
          <h3>角色库</h3>
          <span className="muted">{message}</span>
        </div>
        <div className="control-grid">
          <SelectField label="项目" value={projectId} onChange={setProjectId}>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="角色名称"
            value={characterDraft.name}
            onChange={(value) => setCharacterDraft((current) => ({ ...current, name: value }))}
          />
          <SelectField
            label="绑定音色"
            value={characterDraft.voiceId ?? ''}
            onChange={(value) => setCharacterDraft((current) => ({ ...current, voiceId: value }))}
          >
            <option value="">暂不绑定</option>
            {voices.map((voice) => (
              <option
                key={voice.id ?? voice.externalVoiceId ?? voice.name}
                value={getVoiceOptionValue(voice)}
              >
                {voice.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="角色类型"
            value={characterDraft.roleType ?? 'supporting'}
            onChange={(value) =>
              setCharacterDraft((current) => ({
                ...current,
                roleType: value as CharacterRecord['roleType'],
              }))
            }
          >
            <option value="lead">主角</option>
            <option value="supporting">配角</option>
            <option value="narrator">旁白</option>
            <option value="extra">路人/群像</option>
          </SelectField>
          <TextField
            label="别名/误写合并"
            value={characterDraft.aliases ?? ''}
            onChange={(value) => setCharacterDraft((current) => ({ ...current, aliases: value }))}
          />
        </div>
        <div className="control-grid">
          <SelectField
            label="绑定音色"
            value={characterDraft.voiceId ?? ''}
            onChange={(value) => setCharacterDraft((current) => ({ ...current, voiceId: value }))}
          >
            <option value="">暂不绑定</option>
            {voices.map((voice) => (
              <option
                key={voice.id ?? voice.externalVoiceId ?? voice.name}
                value={getVoiceOptionValue(voice)}
              >
                {voice.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="角色类型"
            value={characterDraft.roleType ?? 'supporting'}
            onChange={(value) =>
              setCharacterDraft((current) => ({
                ...current,
                roleType: value as CharacterRecord['roleType'],
              }))
            }
          >
            <option value="lead">主角</option>
            <option value="supporting">配角</option>
            <option value="narrator">旁白</option>
            <option value="extra">路人/群像</option>
          </SelectField>
          <TextField
            label="别名/误写合并"
            value={characterDraft.aliases ?? ''}
            onChange={(value) => setCharacterDraft((current) => ({ ...current, aliases: value }))}
          />
        </div>
        <TextAreaField
          label="角色描述"
          value={characterDraft.description}
          onChange={(value) => setCharacterDraft((current) => ({ ...current, description: value }))}
        />
        <div className="asset-slot-grid">
          {imageSlots.map((slot) => (
            <ImageUploadCard
              imagePath={characterDraft[slot.key]}
              key={slot.key}
              label={slot.label}
              onUpload={(file) => uploadCharacterImage(slot.key, file)}
            />
          ))}
        </div>
        <button className="primary-action form-action" onClick={handleSaveCharacter} type="button">
          保存角色
        </button>
      </section>

      <section className="section-panel">
        <div className="section-heading">
          <h3>音色库</h3>
          <span className="muted">上传角色音频样本，用于声音克隆和后续配音固定音色。</span>
        </div>
        <div className="control-grid">
          <TextField
            label="音色名称"
            value={voiceDraft.name}
            onChange={(value) => setVoiceDraft((current) => ({ ...current, name: value }))}
          />
          <SelectField
            label="声音克隆模型"
            value={voiceDraft.provider}
            onChange={(value) => setVoiceDraft((current) => ({ ...current, provider: value }))}
          >
            <option value="mock">本地 Mock</option>
            <option value="voice-clone">声音克隆接口</option>
          </SelectField>
          <TextField
            label="外部 Voice ID"
            value={voiceDraft.externalVoiceId}
            onChange={(value) =>
              setVoiceDraft((current) => ({ ...current, externalVoiceId: value }))
            }
          />
        </div>
        <AudioUploadCard audioPath={voiceDraft.samplePath} onUpload={uploadVoice} />
        <button className="primary-action form-action" onClick={handleSaveVoice} type="button">
          保存音色
        </button>
        <h3 className="subheading">已保存资产</h3>
        <div className="table-like">
          {[...characters.map((item) => item.name), ...voices.map((item) => item.name)].map(
            (name) => (
              <div className="table-row" key={name}>
                <span>{name}</span>
                <small>已就绪</small>
                <small>本地</small>
              </div>
            ),
          )}
        </div>
      </section>
    </div>
  );
}

function createDefaultCharacter(projectId: string): CharacterRecord {
  return {
    projectId,
    name: '主角',
    description: '',
    fullFrontImage: '',
    fullLeftImage: '',
    fullRightImage: '',
    fullBackImage: '',
    faceFrontImage: '',
    faceLeftImage: '',
    faceRightImage: '',
    voiceId: '',
    roleType: 'lead',
    aliases: '',
  };
}

function createDefaultVoice(projectId: string): VoiceRecord {
  return {
    projectId,
    name: '主角音色',
    samplePath: '',
    provider: 'mock',
    externalVoiceId: '',
    status: 'ready',
  };
}

function CharactersPageV2() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [characters, setCharacters] = useState<CharacterRecord[]>([]);
  const [voices, setVoices] = useState<VoiceRecord[]>([]);
  const [projectId, setProjectId] = useState('');
  const [message, setMessage] = useState('请选择项目后维护角色库。');
  const [characterDraft, setCharacterDraft] = useState<CharacterRecord>(createDefaultCharacter(''));
  const [voiceDraft, setVoiceDraft] = useState<VoiceRecord>(createDefaultVoice(''));
  const [roleCandidates, setRoleCandidates] = useState<CharacterCandidate[]>([]);
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettingsRecord>({
    projectId: '',
    narratorVoiceId: '',
    defaultVoiceId: '',
    unboundPolicy: 'default',
  });
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');

  useEffect(() => {
    listProjects().then((items) => {
      setProjects(items);
      setProjectId(items[0]?.id ?? '');
    });
  }, []);

  useEffect(() => {
    if (!projectId) return;
    setCharacterDraft(createDefaultCharacter(projectId));
    setVoiceDraft(createDefaultVoice(projectId));
    setRoleCandidates([]);
    Promise.all([
      listCharacters(projectId),
      listVoices(projectId),
      getVoiceSettings(projectId),
    ]).then(([nextCharacters, nextVoices, nextVoiceSettings]) => {
      setCharacters(nextCharacters);
      setVoices(nextVoices);
      setVoiceSettings(nextVoiceSettings);
      setMessage('角色库和音色库已载入。');
    });
  }, [projectId]);

  async function uploadCharacterImage(slot: CharacterImageKey, file: File) {
    if (!projectId) return;
    setMessage('正在上传角色参考图...');
    const asset = await uploadAsset({ projectId, assetType: 'characters', slot, file });
    setCharacterDraft((current) => ({ ...current, [slot]: asset.relativePath }));
    setMessage('角色参考图已上传。');
    showWorkflowTip({
      title: '角色参考图已上传',
      body: '请继续补齐角色信息并点击“保存角色”。保存后再为重要角色绑定固定音色。',
      actions: [{ label: '继续整理角色', page: 'characters' }],
    });
  }

  async function uploadVoice(file: File) {
    if (!projectId) return;
    setMessage('正在上传音频样本...');
    const asset = await uploadAsset({ projectId, assetType: 'voices', slot: 'sample', file });
    setVoiceDraft((current) => ({ ...current, samplePath: asset.relativePath }));
    setMessage('音频样本已上传。');
    showWorkflowTip({
      title: '音频样本已上传',
      body: '请填写音色名称和模型信息，然后点击“保存音色”。保存后再把音色绑定到角色或设为旁白/默认音色。',
      actions: [{ label: '继续保存音色', page: 'characters' }],
    });
  }

  async function handleSaveCharacter() {
    const saved = await saveCharacter(characterDraft);
    setCharacters((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
    setRoleCandidates((current) =>
      current.map((candidate) =>
        candidate.name === saved.name ? { ...candidate, exists: true } : candidate,
      ),
    );
    setCharacterDraft(createDefaultCharacter(projectId));
    setMessage('角色已保存。');
    showWorkflowTip({
      title: '角色已保存',
      body:
        '下一步可以上传角色参考图，或在音色库中为这个角色绑定声音。重要角色建议固定音色，路人角色可以使用默认音色。',
      actions: [{ label: '继续整理角色', page: 'characters' }],
    });
  }

  async function handleSaveVoice() {
    const saved = await saveVoice(voiceDraft);
    setVoices(await listVoices(projectId));
    setVoiceDraft(createDefaultVoice(projectId));
    setMessage(saved.externalVoiceId ? `音色已保存：${saved.externalVoiceId}` : '音色已保存。');
    showWorkflowTip({
      title: '音色已保存',
      body:
        '下一步在角色列表里选择角色，把这个音色绑定到对应角色；旁白和未绑定角色的默认音色也可以在下方设置。',
      actions: [{ label: '继续绑定音色', page: 'characters' }],
    });
  }

  async function handleSaveVoiceSettings() {
    const saved = await saveVoiceSettings({ ...voiceSettings, projectId });
    setVoiceSettings(saved);
    setMessage('旁白和默认音色设置已保存。');
    showWorkflowTip({
      title: '默认音色已设置',
      body:
        '旁白、默认音色和未绑定角色策略已经保存。下一步到“任务中心”选择视频模型、配乐和环境音，创建整集生成任务。',
      actions: [{ label: '去任务中心', page: 'tasks' }],
    });
  }

  async function handleDeleteCharacter(character: CharacterRecord) {
    if (!character.id || !window.confirm(`确定删除角色“${character.name}”吗？`)) return;
    setCharacters(await deleteCharacter({ projectId, characterId: character.id }));
    setMessage(`已删除角色：${character.name}`);
  }

  async function handleMergeCharacters() {
    const source = characters.find((item) => item.id === mergeSourceId);
    const target = characters.find((item) => item.id === mergeTargetId);
    if (!source?.id || !target?.id || source.id === target.id) {
      setMessage('请选择两个不同角色进行合并。');
      return;
    }

    const saved = await saveCharacter({
      ...target,
      aliases: Array.from(
        new Set(
          [target.aliases, source.name, source.aliases]
            .join('、')
            .split(/[、,，\s]+/)
            .filter(Boolean),
        ),
      ).join('、'),
      description: [target.description, source.description].filter(Boolean).join('\n'),
      voiceId: target.voiceId || source.voiceId,
    });
    const nextCharacters = await deleteCharacter({ projectId, characterId: source.id });
    setCharacters([saved, ...nextCharacters.filter((item) => item.id !== saved.id)]);
    setMergeSourceId('');
    setMergeTargetId('');
    setMessage(`已将“${source.name}”合并到“${target.name}”。`);
    showWorkflowTip({
      title: '角色已合并',
      body: '请确认合并后的角色描述、别名和音色是否正确。确认后继续处理其他候选角色。',
      actions: [{ label: '继续整理角色', page: 'characters' }],
    });
  }

  async function handleDetectCharacters() {
    if (!projectId) {
      setMessage('请先选择项目。');
      return;
    }

    setMessage('正在读取项目分镜并识别出场人物...');
    const episodes = await listEpisodes(projectId);
    if (episodes.length === 0) {
      setRoleCandidates([]);
      setMessage('当前项目还没有集数，请先导入剧本并生成分镜。');
      return;
    }

    let candidates: CharacterCandidate[];
    let usedAi = false;

    try {
      candidates = mergeCharacterCandidateExistence(
        await detectCharacterCandidates(projectId),
        characters,
      );
      usedAi = true;
    } catch {
      const storyboardGroups = await Promise.all(
        episodes.map((episode) => listStoryboards(episode.id)),
      );
      candidates = extractCharacterCandidates(storyboardGroups.flat(), characters);
    }
    setRoleCandidates(candidates);
    const storyboards = { length: candidates.length };
    setMessage(
      candidates.length > 0
        ? `已从 ${storyboards.length} 条分镜中识别到 ${candidates.length} 个候选角色。`
        : '没有识别到候选角色，请先生成分镜或补充分镜的“出场人物”字段。',
    );
    showWorkflowTip({
      title: candidates.length > 0 ? '角色候选已识别' : '没有识别到角色候选',
      body:
        candidates.length > 0
          ? '请删除误识别角色，合并重复角色。主要角色建议设为主角/配角，并绑定固定音色；旁白和未绑定角色可设置默认音色。'
          : '请先确认分镜里有明确的出场人物字段，或手动创建主角/配角，再继续绑定音色。',
      actions: [{ label: '继续整理角色', page: 'characters' }],
    });
  }

  function mergeCharacterCandidateExistence(
    candidates: CharacterCandidateRecord[],
    existingCharacters: CharacterRecord[],
  ): CharacterCandidate[] {
    const existingNames = new Set(
      existingCharacters.map((item) => item.name.trim()).filter(Boolean),
    );

    return candidates.map((candidate) => ({
      ...candidate,
      exists: existingNames.has(candidate.name),
    }));
  }

  async function createCharacterFromCandidate(candidate: CharacterCandidate) {
    const existing = characters.find((item) => item.name === candidate.name);
    if (existing) {
      setCharacterDraft(existing);
      setMessage(`已载入已有角色：${candidate.name}`);
      return;
    }

    const saved = await saveCharacter({
      ...createDefaultCharacter(projectId),
      name: candidate.name,
      description: `从分镜自动识别，出现 ${candidate.count} 次。`,
    });
    setCharacters((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
    setRoleCandidates((current) =>
      current.map((item) => (item.name === candidate.name ? { ...item, exists: true } : item)),
    );
    setCharacterDraft(saved);
    setMessage(`已创建角色：${candidate.name}`);
    showWorkflowTip({
      title: '候选角色已创建',
      body: '请检查角色类型、描述和别名。如果这是重要角色，请在“绑定音色”里选择固定声音。',
      actions: [{ label: '继续整理角色', page: 'characters' }],
    });
  }

  function prepareVoiceForCandidate(candidate: CharacterCandidate) {
    setVoiceDraft((current) => ({
      ...current,
      projectId,
      name: `${candidate.name}音色`,
      provider: current.provider || 'mock',
    }));
    setMessage(`已选择“${candidate.name}”作为音色对象，请上传样本并保存音色。`);
    showWorkflowTip({
      title: '准备为角色创建音色',
      body: '请上传这个角色的音频样本，保存音色后再回到角色表单，把该音色绑定到角色。',
      actions: [{ label: '继续上传音色', page: 'characters' }],
    });
  }

  return (
    <div className="content-stack">
      <section className="section-panel">
        <div className="section-heading">
          <h3>角色库</h3>
          <span className="muted">{message}</span>
        </div>
        <div className="control-grid">
          <SelectField label="项目" value={projectId} onChange={setProjectId}>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="角色名称"
            value={characterDraft.name}
            onChange={(value) => setCharacterDraft((current) => ({ ...current, name: value }))}
          />
          <SelectField
            label="绑定音色"
            value={characterDraft.voiceId ?? ''}
            onChange={(value) => setCharacterDraft((current) => ({ ...current, voiceId: value }))}
          >
            <option value="">未绑定，配音时使用默认音色</option>
            {voices.map((voice) => (
              <option
                key={voice.id ?? voice.externalVoiceId ?? voice.name}
                value={getVoiceOptionValue(voice)}
              >
                {voice.name}
                {voice.externalVoiceId ? ` / ${voice.externalVoiceId}` : ''}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="control-grid">
          <SelectField
            label="角色类型"
            value={characterDraft.roleType ?? 'supporting'}
            onChange={(value) =>
              setCharacterDraft((current) => ({
                ...current,
                roleType: value as CharacterRecord['roleType'],
              }))
            }
          >
            <option value="lead">主角</option>
            <option value="supporting">配角</option>
            <option value="narrator">旁白</option>
            <option value="extra">路人/群像</option>
          </SelectField>
          <TextField
            label="别名/误写合并"
            value={characterDraft.aliases ?? ''}
            onChange={(value) => setCharacterDraft((current) => ({ ...current, aliases: value }))}
          />
          <SelectField label="要合并的角色" value={mergeSourceId} onChange={setMergeSourceId}>
            <option value="">选择来源角色</option>
            {characters.map((character) => (
              <option key={character.id} value={character.id}>
                {character.name}
              </option>
            ))}
          </SelectField>
          <SelectField label="合并到" value={mergeTargetId} onChange={setMergeTargetId}>
            <option value="">选择目标角色</option>
            {characters.map((character) => (
              <option key={character.id} value={character.id}>
                {character.name}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="button-group form-footer">
          <button onClick={handleMergeCharacters} type="button">
            合并角色
          </button>
          {characterDraft.id ? (
            <button onClick={() => handleDeleteCharacter(characterDraft)} type="button">
              删除当前角色
            </button>
          ) : null}
          <button onClick={handleDetectCharacters} type="button">
            从分镜识别角色
          </button>
        </div>
        {roleCandidates.length > 0 ? (
          <div className="table-like">
            {roleCandidates.map((candidate) => (
              <div className="table-row" key={candidate.name}>
                <span>
                  <strong>{candidate.name}</strong>
                  <small>{candidate.sources.join('、')}</small>
                </span>
                <small>{candidate.exists ? '已创建' : `出现 ${candidate.count} 次`}</small>
                <div className="button-group">
                  <button onClick={() => createCharacterFromCandidate(candidate)} type="button">
                    {candidate.exists ? '编辑角色' : '创建角色'}
                  </button>
                  <button onClick={() => prepareVoiceForCandidate(candidate)} type="button">
                    绑定音色
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            compact
            title="暂无候选角色"
            description="点击“从分镜识别角色”后，会根据已生成分镜提取出场人物。"
          />
        )}
        <TextAreaField
          label="角色描述"
          value={characterDraft.description}
          onChange={(value) => setCharacterDraft((current) => ({ ...current, description: value }))}
        />
        <div className="asset-slot-grid">
          {imageSlots.map((slot) => (
            <ImageUploadCard
              imagePath={characterDraft[slot.key]}
              key={slot.key}
              label={slot.label}
              onUpload={(file) => uploadCharacterImage(slot.key, file)}
            />
          ))}
        </div>
        <button className="primary-action form-action" onClick={handleSaveCharacter} type="button">
          保存角色
        </button>
      </section>

      <section className="section-panel">
        <div className="section-heading">
          <h3>音色库</h3>
          <span className="muted">上传角色音频样本，用于声音克隆和后续配音固定音色。</span>
        </div>
        <div className="control-grid">
          <TextField
            label="音色名称"
            value={voiceDraft.name}
            onChange={(value) => setVoiceDraft((current) => ({ ...current, name: value }))}
          />
          <SelectField
            label="声音克隆模型"
            value={voiceDraft.provider}
            onChange={(value) => setVoiceDraft((current) => ({ ...current, provider: value }))}
          >
            <option value="mock">本地 Mock</option>
            <option value="voice-clone">声音克隆接口</option>
          </SelectField>
          <TextField
            label="外部 Voice ID"
            value={voiceDraft.externalVoiceId}
            onChange={(value) =>
              setVoiceDraft((current) => ({ ...current, externalVoiceId: value }))
            }
          />
        </div>
        <AudioUploadCard audioPath={voiceDraft.samplePath} onUpload={uploadVoice} />
        <button className="primary-action form-action" onClick={handleSaveVoice} type="button">
          保存音色
        </button>
        <div className="production-summary">
          <strong>旁白与默认音色</strong>
          <small>未绑定角色会按这里的默认规则生成配音，客户可以明确指定旁白和兜底音色。</small>
          <div className="control-grid">
            <SelectField
              label="旁白音色"
              value={voiceSettings.narratorVoiceId}
              onChange={(value) =>
                setVoiceSettings((current) => ({ ...current, projectId, narratorVoiceId: value }))
              }
            >
              <option value="">未指定</option>
              {voices.map((voice) => (
                <option key={voice.id ?? voice.name} value={getVoiceOptionValue(voice)}>
                  {voice.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="未绑定角色默认音色"
              value={voiceSettings.defaultVoiceId}
              onChange={(value) =>
                setVoiceSettings((current) => ({ ...current, projectId, defaultVoiceId: value }))
              }
            >
              <option value="">系统默认音色</option>
              {voices.map((voice) => (
                <option key={voice.id ?? voice.name} value={getVoiceOptionValue(voice)}>
                  {voice.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="未绑定角色策略"
              value={voiceSettings.unboundPolicy}
              onChange={(value) =>
                setVoiceSettings((current) => ({
                  ...current,
                  projectId,
                  unboundPolicy: value as VoiceSettingsRecord['unboundPolicy'],
                }))
              }
            >
              <option value="default">使用默认音色</option>
              <option value="skip">跳过配音</option>
              <option value="fail">阻止创建任务</option>
            </SelectField>
          </div>
          <button onClick={handleSaveVoiceSettings} type="button">
            保存音色匹配规则
          </button>
        </div>
        <h3 className="subheading">已保存资源</h3>
        <div className="table-like">
          {[...characters.map((item) => item.name), ...voices.map((item) => item.name)].map(
            (name) => (
              <div className="table-row" key={name}>
                <span>{name}</span>
                <small>已就绪</small>
                <small>本地</small>
              </div>
            ),
          )}
        </div>
      </section>
    </div>
  );
}

function TasksPage() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [episodes, setEpisodes] = useState<EpisodeRecord[]>([]);
  const [tasks, setTasks] = useState<GenerationTaskRecord[]>([]);
  const [audioAssets, setAudioAssets] = useState<AudioAssetRecord[]>([]);
  const [selectedAudioAssetIds, setSelectedAudioAssetIds] = useState<string[]>([]);
  const [productionStoryboards, setProductionStoryboards] = useState<StoryboardRecord[]>([]);
  const [audioAssetDraft, setAudioAssetDraft] = useState<AudioAssetRecord>({
    projectId: '',
    name: '背景音乐',
    kind: 'bgm',
    path: '',
    volume: 0.35,
  });
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectedEpisodeId, setSelectedEpisodeId] = useState('');
  const [provider, setProvider] = useState('jimeng-2');
  const [aspectRatio, setAspectRatio] = useState('9:16');
  const [resolution, setResolution] = useState('720p');
  const [durationSeconds, setDurationSeconds] = useState(5);
  const [maxAutoRetries, setMaxAutoRetries] = useState(1);
  const [message, setMessage] = useState('请先生成分镜，再创建整集生成任务。');
  const videoSpec = getVideoSpec(provider);

  useEffect(() => {
    listProjects().then((items) => {
      setProjects(items);
      setSelectedProjectId(items[0]?.id ?? '');
    });
    listTasks().then(setTasks);
  }, []);

  useEffect(() => {
    if (!selectedProjectId) return;
    setAudioAssetDraft((current) => ({ ...current, projectId: selectedProjectId }));
    listAudioAssets(selectedProjectId).then(setAudioAssets);
    listEpisodes(selectedProjectId).then((items) => {
      setEpisodes(items);
      setSelectedEpisodeId(items[0]?.id ?? '');
    });
  }, [selectedProjectId]);

  useEffect(() => {
    const nextSpec = getVideoSpec(provider);
    if (!nextSpec.aspectRatios.includes(aspectRatio))
      setAspectRatio(nextSpec.aspectRatios[0] ?? '9:16');
    if (!nextSpec.resolutions.includes(resolution))
      setResolution(nextSpec.resolutions[0] ?? '720p');
    if (!nextSpec.durations.includes(durationSeconds))
      setDurationSeconds(nextSpec.durations[0] ?? 5);
  }, [provider, aspectRatio, resolution, durationSeconds]);

  useEffect(() => {
    if (!selectedEpisodeId) {
      setProductionStoryboards([]);
      return;
    }

    listStoryboards(selectedEpisodeId).then(setProductionStoryboards);
  }, [selectedEpisodeId]);

  async function handleGenerateTasks() {
    if (!selectedEpisodeId) return;

    const latestStoryboards = await listStoryboards(selectedEpisodeId);
    setProductionStoryboards(latestStoryboards);
    const includedStoryboards = latestStoryboards.filter(isProductionStoryboard);
    const selectedAudioAssets = audioAssets.filter((asset) =>
      selectedAudioAssetIds.includes(asset.id ?? ''),
    );

    if (includedStoryboards.length === 0) {
      setMessage('请先把至少一条分镜标记为“加入本集”或“已确认”，再创建生产任务。');
      return;
    }

    const confirmed = window.confirm(
      [
        '确认创建本集生产任务吗？',
        '',
        `入选分镜：${includedStoryboards.length} 条`,
        `视频模型：${provider}`,
        `画面规格：${aspectRatio} / ${resolution} / ${durationSeconds} 秒`,
        `配音任务：${includedStoryboards.length} 条，由 MiniMax / voice-clone 队列处理`,
        `配乐与环境音：${selectedAudioAssets.length} 个`,
        '',
        '草稿、待定、废弃分镜不会进入本次生产。',
      ].join('\n'),
    );

    if (!confirmed) {
      setMessage('已取消创建生产任务。');
      return;
    }

    setMessage(provider === 'mock-video' ? '正在生成 Mock 视频...' : '正在调用视频生成接口...');
    try {
      setTasks(
        await generateEpisodeTasks({
          episodeId: selectedEpisodeId,
          provider,
          aspectRatio,
          resolution,
          durationSeconds,
          audioAssetIds: selectedAudioAssetIds,
          maxAutoRetries,
        }),
      );
      setMessage('生产任务已创建，视频会按队列逐条生成，配音和合成会在对应产物完成后继续处理。');
      showWorkflowTip({
        title: '生成任务已进入队列',
        body:
          '视频会按队列逐条生成，配音和合成会在素材完成后继续。请留在“任务中心”查看排队、失败重试和最终合成结果。',
        actions: [{ label: '查看任务中心', page: 'tasks' }],
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '视频生成任务创建失败');
    }
  }

  async function handleStatus(taskId: string, status: GenerationTaskRecord['status']) {
    setTasks(await updateTaskStatus({ taskId, status }));
    showWorkflowTip({
      title: status === 'paused' ? '任务已暂停' : '任务状态已更新',
      body:
        status === 'paused'
          ? '暂停后任务不会继续执行。需要恢复时点击“继续”；如果任务已经失败，可以点击“重试”重新排队。'
          : '请继续观察任务队列状态。视频、配音、配乐和合成素材全部完成后，整集合成会进入最终产物阶段。',
      actions: [{ label: '查看任务中心', page: 'tasks' }],
    });
  }

  async function handleRetryTask(task: GenerationTaskRecord) {
    setMessage(`${translateTaskType(task.type)}已重新加入等待队列。`);
    setTasks(await updateTaskStatus({ taskId: task.id, status: 'waiting' }));
    showWorkflowTip({
      title: '任务已重新排队',
      body:
        '请观察状态是否从等待进入运行。若同一供应商连续失败，检查 API Key、模型规格和错误信息，再决定是否切换供应商。',
      actions: [{ label: '查看任务中心', page: 'tasks' }],
    });
  }

  async function handleDeleteStoryboardTasks(task: GenerationTaskRecord) {
    if (!task.storyboardId) return;
    const confirmed = window.confirm(
      '确定删除这一条分镜的视频任务和对应配音任务吗？已生成的视频文件和音频文件也会同步删除。',
    );
    if (!confirmed) return;

    setTasks(
      await deleteStoryboardTaskPair({
        episodeId: task.episodeId ?? undefined,
        storyboardId: task.storyboardId,
      }),
    );
    if (selectedEpisodeId) {
      setProductionStoryboards(await listStoryboards(selectedEpisodeId));
    }
    setMessage('已删除该分镜的视频、配音任务和对应产物。需要使用时请重新创建或重新生成。');
    showWorkflowTip({
      title: '分镜素材已删除',
      body: '删除后不会进入整集合成。请确认剩余视频和配音都完成，再点击“确认保留当前素材并合成整集”。',
      actions: [{ label: '继续检查任务', page: 'tasks' }],
    });
  }

  async function handleComposeEpisode() {
    if (!selectedEpisodeId) return;
    const confirmed = window.confirm(
      '确定保留当前已完成的视频和配音，并使用勾选的配乐/环境音开始整集合成吗？',
    );
    if (!confirmed) return;

    try {
      setTasks(
        await composeEpisodeTasks({
          episodeId: selectedEpisodeId,
          audioAssetIds: selectedAudioAssetIds,
        }),
      );
      setMessage('整集合成任务已创建。合成会使用当前保留的视频、配音和勾选的配乐/环境音。');
      showWorkflowTip({
        title: '整集合成已开始',
        body: '接下来请等待 assembly / ffmpeg 任务完成。若需要替换某条分镜，请先删除或单独重生成，再重新确认合成。',
        actions: [{ label: '查看合成任务', page: 'tasks' }],
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '整集合成任务创建失败');
    }
  }

  async function uploadMixAudio(file: File) {
    if (!selectedProjectId) return;
    setMessage('正在上传音频素材...');
    const asset = await uploadAsset({
      projectId: selectedProjectId,
      assetType: 'mix-audio',
      slot: audioAssetDraft.kind,
      file,
    });
    setAudioAssetDraft((current) => ({ ...current, path: asset.relativePath }));
    setMessage('音频素材已上传，请保存到素材库。');
    showWorkflowTip({
      title: '音频素材已上传',
      body: '请确认素材类型、名称和音量，然后点击“保存音频素材”。保存后它会自动勾选进入本集候选合成。',
      actions: [{ label: '继续配置任务', page: 'tasks' }],
    });
  }

  async function handleSaveAudioAsset() {
    if (!selectedProjectId || !audioAssetDraft.path) return;
    const saved = await saveAudioAsset({ ...audioAssetDraft, projectId: selectedProjectId });
    setAudioAssets((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
    setSelectedAudioAssetIds((current) => [
      ...new Set([...current, saved.id ?? ''].filter(Boolean)),
    ]);
    setAudioAssetDraft({
      projectId: selectedProjectId,
      name: '背景音乐',
      kind: 'bgm',
      path: '',
      volume: 0.35,
    });
    setMessage('音频素材已保存，并加入本次合成。');
    showWorkflowTip({
      title: '音频素材已加入合成候选',
      body: '勾选需要用于本集的 BGM、环境音或音效，再点击“创建整集生成任务”。',
      actions: [{ label: '继续配置任务', page: 'tasks' }],
    });
  }

  async function handleGenerateAudioAsset() {
    if (!selectedProjectId) return;
    setMessage('正在生成基础音频素材...');
    const saved = await generateAudioAsset({
      ...audioAssetDraft,
      projectId: selectedProjectId,
    });
    setAudioAssets((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
    setSelectedAudioAssetIds((current) => [
      ...new Set([...current, saved.id ?? ''].filter(Boolean)),
    ]);
    setAudioAssetDraft({
      projectId: selectedProjectId,
      name: '背景音乐',
      kind: 'bgm',
      path: '',
      volume: 0.35,
    });
    setMessage('已生成基础音频素材，并加入本次合成。');
    showWorkflowTip({
      title: '音频素材已生成',
      body:
        '当前版本会生成可直接合成的基础 BGM、环境音或音效。正式商用时可继续替换为上传素材，或后续接入 AI 音乐/音效模型。',
      actions: [{ label: '继续配置任务', page: 'tasks' }],
    });
  }

  function toggleAudioAsset(assetId: string) {
    setSelectedAudioAssetIds((current) =>
      current.includes(assetId)
        ? current.filter((item) => item !== assetId)
        : [...current, assetId],
    );
  }

  async function updateAudioAssetVolume(asset: AudioAssetRecord, volume: number) {
    const saved = await saveAudioAsset({ ...asset, volume });
    setAudioAssets((current) => current.map((item) => (item.id === saved.id ? saved : item)));
  }

  const includedStoryboards = productionStoryboards.filter(isProductionStoryboard);
  const selectedAudioAssets = audioAssets.filter((asset) =>
    selectedAudioAssetIds.includes(asset.id ?? ''),
  );
  const currentEpisodeTasks = tasks.filter((task) => task.episodeId === selectedEpisodeId);
  const waitingQueue = [...currentEpisodeTasks]
    .filter((task) => task.status === 'waiting')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const keptStoryboardsReady =
    includedStoryboards.length > 0 &&
    includedStoryboards.every((storyboard) => {
      const hasVideo = currentEpisodeTasks.some(
        (task) =>
          task.storyboardId === storyboard.id &&
          task.type === 'video' &&
          task.status === 'completed' &&
          task.outputPath,
      );
      const hasVoice = currentEpisodeTasks.some(
        (task) =>
          task.storyboardId === storyboard.id &&
          task.type === 'voice' &&
          task.status === 'completed' &&
          task.outputPath,
      );
      return hasVideo && hasVoice;
    });
  const completedVideoCount = currentEpisodeTasks.filter(
    (task) => task.type === 'video' && task.status === 'completed',
  ).length;
  const completedVoiceCount = currentEpisodeTasks.filter(
    (task) => task.type === 'voice' && task.status === 'completed',
  ).length;

  return (
    <div className="content-stack">
      <section className="section-panel">
        <div className="section-heading">
          <h3>生成整集</h3>
          <span className="muted">{message}</span>
        </div>
        <div className="control-grid">
          <SelectField label="项目" value={selectedProjectId} onChange={setSelectedProjectId}>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </SelectField>
          <SelectField label="集数" value={selectedEpisodeId} onChange={setSelectedEpisodeId}>
            {episodes.map((episode) => (
              <option key={episode.id} value={episode.id}>
                {episode.title}
              </option>
            ))}
          </SelectField>
          <SelectField label="视频模型" value={provider} onChange={setProvider}>
            <option value="jimeng-2">Seedance 1.5 Pro</option>
            <option value="grok-imagine">Grok Imagine</option>
            <option value="mock-video">Mock 视频</option>
          </SelectField>
          <SelectField label="画面比例" value={aspectRatio} onChange={setAspectRatio}>
            {videoSpec.aspectRatios.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </SelectField>
          <SelectField label="清晰度" value={resolution} onChange={setResolution}>
            {videoSpec.resolutions.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="单条分镜时长"
            value={String(durationSeconds)}
            onChange={(value) => setDurationSeconds(Number(value))}
          >
            {videoSpec.durations.map((item) => (
              <option key={item} value={item}>
                {item} 秒
              </option>
            ))}
          </SelectField>
          <NumberField
            label="失败自动重试次数"
            value={maxAutoRetries}
            onChange={setMaxAutoRetries}
          />
        </div>
        <p className="muted">{videoSpec.note}</p>
        <div className="production-summary">
          <strong>本集生产确认</strong>
          <small>
            只有“加入本集”和“已确认”的分镜会进入视频、配音和整集合成；草稿、待定、废弃会被跳过。
          </small>
          <div className="production-summary-grid">
            <span>
              <strong>{includedStoryboards.length}</strong>
              <small>加入/确认分镜</small>
            </span>
            <span>
              <strong>{provider}</strong>
              <small>视频模型</small>
            </span>
            <span>
              <strong>{aspectRatio}</strong>
              <small>
                {resolution} / {durationSeconds} 秒
              </small>
            </span>
            <span>
              <strong>{selectedAudioAssets.length}</strong>
              <small>配乐与环境音</small>
            </span>
          </div>
        </div>
        <div className="table-like material-plan">
          {includedStoryboards.map((storyboard) => {
            const videoTask = currentEpisodeTasks.find(
              (task) => task.storyboardId === storyboard.id && task.type === 'video',
            );
            const voiceTask = currentEpisodeTasks.find(
              (task) => task.storyboardId === storyboard.id && task.type === 'voice',
            );
            return (
              <div className="table-row material-row" key={storyboard.id}>
                <span>
                  <strong>
                    #{storyboard.sequence} {storyboard.title}
                  </strong>
                  <small>{storyboard.videoPromptLocked ? '提示词已锁定' : '提示词可编辑'}</small>
                </span>
                <small>视频：{videoTask ? translateTaskStatus(videoTask.status) : '未创建'}</small>
                <small>配音：{voiceTask ? translateTaskStatus(voiceTask.status) : '未创建'}</small>
                <small>
                  音频素材：
                  {selectedAudioAssets.length > 0
                    ? selectedAudioAssets.map((asset) => asset.name).join('、')
                    : '未选择'}
                </small>
              </div>
            );
          })}
        </div>
        <div className="button-group form-footer">
          <button className="primary-action" onClick={handleGenerateTasks} type="button">
            创建生产任务
          </button>
        </div>
      </section>

      <section className="section-panel">
        <div className="section-heading">
          <h3>配乐与环境音</h3>
          <span className="muted">保存项目音频素材，并勾选加入本次合成。</span>
        </div>
        <div className="control-grid">
          <TextField
            label="素材名称"
            value={audioAssetDraft.name}
            onChange={(value) => setAudioAssetDraft((current) => ({ ...current, name: value }))}
          />
          <SelectField
            label="素材类型"
            value={audioAssetDraft.kind}
            onChange={(value) =>
              setAudioAssetDraft((current) => ({
                ...current,
                kind: value as AudioAssetRecord['kind'],
              }))
            }
          >
            <option value="bgm">BGM</option>
            <option value="ambience">环境音</option>
            <option value="sfx">音效</option>
          </SelectField>
          <NumberField
            label="音量"
            value={audioAssetDraft.volume}
            onChange={(value) => setAudioAssetDraft((current) => ({ ...current, volume: value }))}
          />
        </div>
        <AudioUploadCard audioPath={audioAssetDraft.path} onUpload={uploadMixAudio} />
        <div className="button-group form-footer">
          <button onClick={handleGenerateAudioAsset} type="button">
            生成基础音频素材
          </button>
          <button className="primary-action" onClick={handleSaveAudioAsset} type="button">
            保存音频素材
          </button>
        </div>
        <div className="table-like">
          {audioAssets.map((asset) => (
            <div className="table-row audio-asset-row" key={asset.id}>
              <label className="switch-label">
                <input
                  checked={selectedAudioAssetIds.includes(asset.id ?? '')}
                  onChange={() => asset.id && toggleAudioAsset(asset.id)}
                  type="checkbox"
                />
                <span>{asset.name}</span>
              </label>
              <small>{translateAudioAssetKind(asset.kind)}</small>
              <NumberField
                label="音量"
                value={asset.volume}
                onChange={(value) => updateAudioAssetVolume(asset, value)}
              />
              <audio controls src={assetPreviewUrl(asset.path)} />
            </div>
          ))}
        </div>
      </section>

      <section className="section-panel">
        <div className="section-heading">
          <h3>人工确认与整集合成</h3>
          <span className="muted">
            先确认每条分镜的视频和配音，再勾选配乐/环境音并手动合成整集。
          </span>
        </div>
        <div className="production-summary-grid">
          <span>入选分镜：{includedStoryboards.length} 条</span>
          <span>已完成视频：{completedVideoCount} 条</span>
          <span>已完成配音：{completedVoiceCount} 条</span>
          <span>已选音频素材：{selectedAudioAssetIds.length} 个</span>
        </div>
        <div className="button-group form-footer">
          <button
            className="primary-action"
            disabled={!keptStoryboardsReady}
            onClick={handleComposeEpisode}
            type="button"
          >
            确认保留当前素材并合成整集
          </button>
          {!keptStoryboardsReady ? (
            <small className="muted">
              需要所有入选分镜的视频和配音都完成后，才能进入整集合成。
            </small>
          ) : null}
        </div>
      </section>

      <section className="section-panel">
        <div className="section-heading">
          <h3>生成任务</h3>
          <div className="button-group">
            <button onClick={() => listTasks().then(setTasks)} type="button">
              刷新列表
            </button>
            <button
              onClick={async () => {
                setMessage('正在刷新真实生成进度...');
                try {
                  setTasks(await refreshTasks());
                  setMessage('真实任务进度已刷新');
                } catch (error) {
                  setMessage(error instanceof Error ? error.message : '真实任务刷新失败');
                }
              }}
              type="button"
            >
              刷新真实进度
            </button>
          </div>
        </div>
        <div className="table-like">
          {tasks.map((task) => {
            const taskInput = parseTaskInput(task.inputJson);
            const queueIndex = waitingQueue.findIndex((item) => item.id === task.id);
            return (
              <div className="table-row task-row" key={task.id}>
                <span>{translateTaskType(task.type)}</span>
                <small className={`task-state ${task.status}`}>
                  {translateTaskStatus(task.status)}
                </small>
                <small>{task.progress}%</small>
                <small>
                  {task.provider}
                  <br />
                  {queueIndex >= 0 ? `排队第 ${queueIndex + 1}` : '不在等待队列'}
                  <br />
                  自动重试 {String(taskInput.retryCount ?? 0)}/
                  {String(taskInput.maxAutoRetries ?? 0)}
                </small>
                <div className="button-group">
                  {task.status === 'waiting' || task.status === 'running' ? (
                    <button onClick={() => handleStatus(task.id, 'paused')} type="button">
                      暂停
                    </button>
                  ) : null}
                  {task.status === 'paused' ? (
                    <button onClick={() => handleStatus(task.id, 'waiting')} type="button">
                      继续排队
                    </button>
                  ) : null}
                  {task.status === 'failed' || task.status === 'retrying' ? (
                    <button onClick={() => handleRetryTask(task)} type="button">
                      重试入队
                    </button>
                  ) : null}
                  {(task.type === 'video' || task.type === 'voice') &&
                  task.status === 'completed' ? (
                    <button onClick={() => handleRetryTask(task)} type="button">
                      单独重新生成
                    </button>
                  ) : null}
                  {task.storyboardId && (task.type === 'video' || task.type === 'voice') ? (
                    <button onClick={() => handleDeleteStoryboardTasks(task)} type="button">
                      删除视频和配音
                    </button>
                  ) : null}
                </div>
                <div className="task-result">
                  <small>{task.outputPath || '暂无产物'}</small>
                  {task.errorMessage ? (
                    <small className="task-error">{task.errorMessage}</small>
                  ) : null}
                </div>
                <TaskOutputPreview task={task} />
              </div>
            );
          })}
          {tasks.length === 0 ? (
            <EmptyState title="还没有任务" description="请先生成分镜，再在这里创建整集生成任务。" />
          ) : null}
        </div>
      </section>
    </div>
  );
}

function StoryboardPreviewStrip({
  videoTask,
  voiceTask,
}: {
  videoTask?: GenerationTaskRecord;
  voiceTask?: GenerationTaskRecord;
}) {
  if (!videoTask && !voiceTask) {
    return <small>暂无预览产物</small>;
  }

  return (
    <div className="preview-strip">
      {videoTask ? (
        <video controls muted preload="metadata" src={taskOutputUrl(videoTask.id)} />
      ) : null}
      {voiceTask ? <audio controls src={taskOutputUrl(voiceTask.id)} /> : null}
    </div>
  );
}

function TaskOutputPreview({ task }: { task: GenerationTaskRecord }) {
  if (task.status !== 'completed' || !task.outputPath) {
    return null;
  }

  if (task.type === 'video' || task.type === 'assembly') {
    return (
      <video className="task-preview" controls preload="metadata" src={taskOutputUrl(task.id)} />
    );
  }

  if (task.type === 'voice') {
    return <audio className="task-preview" controls src={taskOutputUrl(task.id)} />;
  }

  return null;
}

function StoryboardReferenceField({
  imagePath,
  onChange,
  onUpload,
}: {
  imagePath: string;
  onChange: (images: StoryboardReferenceImage[]) => void;
  onUpload: (file: File, mode: StoryboardReferenceImage['mode']) => void;
}) {
  const images = parseStoryboardReferenceImages(imagePath);

  return (
    <div className="storyboard-reference-field">
      <div className="field-heading">
        <strong>参考图</strong>
        <small>这一条分镜在生成视频时要额外参考的风格/构图</small>
      </div>
      {images.length > 0 ? (
        <div className="reference-image-list">
          {images.map((image, index) => (
            <div className="reference-image-item" key={`${image.path}-${index}`}>
              {isPreviewableAssetPath(image.path) ? (
                <img alt={`分镜参考图 ${index + 1}`} src={assetPreviewUrl(image.path)} />
              ) : (
                <div className="asset-placeholder">!</div>
              )}
              <select
                onChange={(event) =>
                  onChange(
                    images.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, mode: event.target.value as StoryboardReferenceImage['mode'] }
                        : item,
                    ),
                  )
                }
                value={image.mode}
              >
                <option value="style">参考风格</option>
                <option value="composition">参考构图</option>
              </select>
              <small>{image.path.split(/[\\/]/).at(-1)}</small>
              <button
                onClick={() => onChange(images.filter((_, itemIndex) => itemIndex !== index))}
                type="button"
              >
                删除
              </button>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState
          title="还没有分镜参考图"
          description="可以上传多张，并分别指定参考风格或参考构图。"
          compact
        />
      )}
      <div className="reference-upload-actions">
        <UploadButton
          label="上传风格参考图"
          accept="image/*"
          onUpload={(file) => onUpload(file, 'style')}
        />
        <UploadButton
          label="上传构图参考图"
          accept="image/*"
          onUpload={(file) => onUpload(file, 'composition')}
        />
      </div>
      <TextField
        label="参考图数据"
        value={serializeStoryboardReferenceImages(images)}
        onChange={(value) => onChange(parseStoryboardReferenceImages(value))}
      />
    </div>
  );
}

function ImageUploadCard({
  imagePath,
  label,
  onUpload,
}: {
  imagePath: string;
  label: string;
  onUpload: (file: File) => void;
}) {
  return (
    <label className={imagePath ? 'asset-upload-card has-preview' : 'asset-upload-card'}>
      {isPreviewableAssetPath(imagePath) ? (
        <img alt={label} src={assetPreviewUrl(imagePath)} />
      ) : (
        <span className="asset-placeholder">+</span>
      )}
      <strong>{label}</strong>
      <small>{imagePath ? imagePath.split(/[\\/]/).at(-1) : '点击上传图片'}</small>
      <input
        accept="image/*"
        onChange={(event) => event.target.files?.[0] && onUpload(event.target.files[0])}
        type="file"
      />
    </label>
  );
}

function AudioUploadCard({
  audioPath,
  onUpload,
}: {
  audioPath: string;
  onUpload: (file: File) => void;
}) {
  return (
    <label className="audio-upload-card">
      <div className="audio-icon">♪</div>
      <div>
        <strong>{audioPath ? '音频样本已上传' : '上传音频样本'}</strong>
        <small>{audioPath ? audioPath.split(/[\\/]/).at(-1) : '支持 wav、mp3、m4a'}</small>
      </div>
      {isPreviewableAssetPath(audioPath) ? (
        <audio controls src={assetPreviewUrl(audioPath)} />
      ) : null}
      <input
        accept="audio/*"
        onChange={(event) => event.target.files?.[0] && onUpload(event.target.files[0])}
        type="file"
      />
    </label>
  );
}

function UploadButton({
  label,
  accept,
  onUpload,
}: {
  label: string;
  accept: string;
  onUpload: (file: File) => void;
}) {
  return (
    <label className="file-button">
      {label}
      <input
        accept={accept}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onUpload(file);
          event.target.value = '';
        }}
        type="file"
      />
    </label>
  );
}

function TextField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label>
      {label}
      <input onChange={(event) => onChange(event.target.value)} value={value} />
    </label>
  );
}

function PasswordField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label>
      {label}
      <input onChange={(event) => onChange(event.target.value)} type="password" value={value} />
    </label>
  );
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label>
      {label}
      <input
        min="1"
        onChange={(event) => onChange(Number(event.target.value))}
        type="number"
        value={value}
      />
    </label>
  );
}

function TextAreaField({
  label,
  helper,
  value,
  onChange,
}: {
  label: string;
  helper?: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label>
      {label}
      {helper}
      <textarea onChange={(event) => onChange(event.target.value)} value={value} />
    </label>
  );
}

function SelectField({
  children,
  label,
  value,
  onChange,
}: {
  children: React.ReactNode;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label>
      {label}
      <select onChange={(event) => onChange(event.target.value)} value={value}>
        {children}
      </select>
    </label>
  );
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function EmptyState({
  title,
  description,
  compact = false,
}: {
  title: string;
  description: string;
  compact?: boolean;
}) {
  return (
    <div className={compact ? 'empty-state compact-empty' : 'empty-state'}>
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  );
}

type DialogueLine = {
  speaker: string;
  text: string;
};

function ensureDialogueLines(lines: DialogueLine[]) {
  return lines.length > 0 ? lines : [{ speaker: '', text: '' }];
}

function parseDialogueLines(value: string): DialogueLine[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const separatorIndex = line.search(/[：:]/);
      if (separatorIndex <= 0) {
        return { speaker: '', text: line };
      }

      return {
        speaker: line.slice(0, separatorIndex).trim(),
        text: line.slice(separatorIndex + 1).trim(),
      };
    });
}

function serializeDialogueLines(lines: DialogueLine[]) {
  return lines
    .map((line) => {
      const text = line.text.trim();
      const speaker = line.speaker.trim();
      if (!text && !speaker) return '';
      return speaker ? `${speaker}：${text}` : text;
    })
    .filter(Boolean)
    .join('\n');
}

function getDialogueCharacterOptions(storyboard?: StoryboardRecord) {
  if (!storyboard) return [];
  const names = [
    ...splitExplicitCharacterNames(storyboard.characters),
    ...parseDialogueLines(storyboard.dialogue).map((line) => line.speaker),
  ]
    .map((name) => name.trim())
    .filter(Boolean);

  return [...new Set(names)];
}

function getVoiceOptionValue(voice: VoiceRecord) {
  return voice.id ?? voice.externalVoiceId ?? voice.name;
}

function extractCharacterCandidates(
  storyboards: StoryboardRecord[],
  existingCharacters: CharacterRecord[],
): CharacterCandidate[] {
  const existingNames = new Set(existingCharacters.map((item) => item.name.trim()).filter(Boolean));
  const counts = new Map<string, { count: number; sources: Set<string> }>();

  const addName = (rawName: string, source: string, weight = 1) => {
    const name = normalizeCandidateName(rawName);
    if (!name || isRejectedCharacterName(name)) return;
    const current = counts.get(name) ?? { count: 0, sources: new Set<string>() };
    current.count += weight;
    current.sources.add(source);
    counts.set(name, current);
  };

  storyboards.forEach((storyboard) => {
    splitExplicitCharacterNames(storyboard.characters).forEach((name) =>
      addName(name, '出场人物', 3),
    );
    collectLikelyChineseNames(storyboard.dialogue).forEach((name) => addName(name, '台词'));
    collectLikelyChineseNames(storyboard.subtitle).forEach((name) => addName(name, '字幕'));
    collectLikelyChineseNames(storyboard.voiceoverText).forEach((name) => addName(name, '配音'));
    collectLikelyChineseNames(storyboard.sourceSegment).forEach((name) => addName(name, '原文'));
  });

  return [...counts.entries()]
    .map(([name, value]) => ({
      name,
      count: value.count,
      sources: [...value.sources],
      exists: existingNames.has(name),
    }))
    .filter((candidate) => candidate.exists || candidate.count >= 2)
    .sort(
      (a, b) =>
        Number(b.exists) - Number(a.exists) || b.count - a.count || a.name.localeCompare(b.name),
    )
    .slice(0, 30);
}

function splitExplicitCharacterNames(value: string) {
  return value
    .split(/[、,，/／|｜;；\s]+|和|与|及/g)
    .map((item) => item.trim())
    .filter(Boolean);
}

function collectLikelyChineseNames(value: string) {
  return value.match(/[\u4e00-\u9fa5]{2,4}/g) ?? [];
}

function normalizeCandidateName(rawName: string) {
  return rawName
    .replace(/[《》“”"':：()（）[\]【】{}]/g, '')
    .replace(/^(?:小|老)(?=[\u4e00-\u9fa5]{1,3}$)/, '')
    .replace(
      /(?:小姐|先生|女士|医生|护士|律师|记者|老师|同学|总监|助理|母亲|妈妈|爸爸|父亲|阿姨|叔叔|总)$/g,
      '',
    )
    .trim();
}

function isRejectedCharacterName(name: string) {
  if (name.length < 2 || name.length > 4) return true;
  if (!/^[\u4e00-\u9fa5]+$/.test(name)) return true;
  return (
    characterNameStopWords.has(name) ||
    [...characterNameStopWords].some((word) => name.includes(word))
  );
}

const characterNameStopWords = new Set([
  '公司',
  '项目',
  '模型',
  '算法',
  '核心',
  '数据',
  '资金',
  '钱包',
  '节点',
  '服务器',
  '系统',
  '终端',
  '权限',
  '证据',
  '文件',
  '报告',
  '屏幕',
  '手机',
  '电话',
  '医院',
  '医生',
  '护士',
  '母亲',
  '妈妈',
  '记者',
  '媒体',
  '全场',
  '台上',
  '台下',
  '今晚',
  '凌晨',
  '安全屋',
  '宴会厅',
  '水晶灯',
  '星链',
  '未来',
  '清界',
  '曜石',
  '资本',
  '灵枢',
  '影河',
  '青河',
  '冷月',
  '方舟',
  '接口',
  '审计',
  '链上',
  '热搜',
  '发布会',
  '会议室',
  '数据中心',
]);

function createEmptyCharacter(projectId: string): CharacterRecord {
  return {
    projectId,
    name: '主角',
    description: '',
    fullFrontImage: '',
    fullLeftImage: '',
    fullRightImage: '',
    fullBackImage: '',
    faceFrontImage: '',
    faceLeftImage: '',
    faceRightImage: '',
    voiceId: '',
    roleType: 'lead',
    aliases: '',
  };
}

function createEmptyVoice(projectId: string): VoiceRecord {
  return {
    projectId,
    name: '主角音色',
    samplePath: '',
    provider: 'mock',
    externalVoiceId: '',
    status: 'ready',
  };
}

function parseStoryboardReferenceImages(value: string): StoryboardReferenceImage[] {
  if (!value.trim()) return [];

  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .map((item) => {
          if (
            !item ||
            typeof item !== 'object' ||
            !('path' in item) ||
            typeof item.path !== 'string'
          )
            return null;
          if (!isPreviewableAssetPath(item.path)) return null;
          return {
            path: item.path,
            mode: 'mode' in item && item.mode === 'composition' ? 'composition' : 'style',
          } satisfies StoryboardReferenceImage;
        })
        .filter((item): item is StoryboardReferenceImage => item !== null);
    }
  } catch {
    return isPreviewableAssetPath(value) ? [{ path: value, mode: 'style' }] : [];
  }

  return isPreviewableAssetPath(value) ? [{ path: value, mode: 'style' }] : [];
}

function serializeStoryboardReferenceImages(images: StoryboardReferenceImage[]) {
  const validImages = images.filter((image) => isPreviewableAssetPath(image.path));
  return validImages.length > 0 ? JSON.stringify(validImages) : '';
}

function isPreviewableAssetPath(value: string) {
  const trimmed = value.trim();
  return (
    trimmed.startsWith('projects/') ||
    trimmed.startsWith('projects\\') ||
    /^https?:\/\//i.test(trimmed)
  );
}

function translateTaskType(type: string) {
  return type === 'video'
    ? '分镜视频'
    : type === 'assembly'
      ? '整集合成'
      : type === 'voice'
        ? '配音'
        : type;
}

function isProductionStoryboard(storyboard: StoryboardRecord) {
  return storyboard.status === 'selected' || storyboard.status === 'confirmed';
}

function parseTaskInput(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function translateTaskStatus(status: GenerationTaskRecord['status']) {
  return {
    waiting: '等待中',
    running: '生成中',
    paused: '已暂停',
    completed: '已完成',
    failed: '失败',
    retrying: '重试中',
  }[status];
}

function translateStoryboardStatus(status: StoryboardRecord['status']) {
  return {
    draft: '草稿',
    pending: '待定',
    selected: '加入本集',
    rejected: '废弃',
    confirmed: '已确认',
  }[status];
}

function translateAudioAssetKind(kind: AudioAssetRecord['kind']) {
  return {
    bgm: 'BGM',
    sfx: '音效',
    ambience: '环境音',
  }[kind];
}
