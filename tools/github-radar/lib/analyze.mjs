const groups = [
  ['AI 与智能体', /\b(ai|llm|agent|gpt|inference|model|rag|diffusion|machine.learning)\b|人工智能|大模型/i, '适合探索智能助手、模型应用和自动化工作流。'],
  ['开发者工具', /\b(developer|development|cli|terminal|editor|debug|code|framework|sdk|compiler|programming|devtool)\b/i, '适合检查能否减少开发、调试或工程配置的重复工作。'],
  ['效率与生活', /\b(productivity|notes?|knowledge|calendar|workflow|tasks?|automation|bookmark|personal|desktop|app)\b/i, '适合寻找能用于日常工作和个人信息管理的工具。'],
  ['数据与基础设施', /\b(database|data|sql|analytics|server|cloud|docker|kubernetes|storage|monitor|network|infra)\b/i, '适合数据处理、服务部署和基础设施选型。'],
  ['创意与探索', /\b(game|art|audio|music|video|image|design|creative|3d|render|visual)\b/i, '适合创作、互动体验和尝试新的表达方式。'],
  ['学习与资料', /\b(awesome|learn|tutorial|course|book|collection|resources|guide|education)\b/i, '适合收藏资料、系统学习和寻找实践案例。']
];
// Specific tasks take priority over broad terms like “AI” and “app”. Reuse the
// same finding in report cards, the weekly selection and the project guide.
const purposes = [
  [/(?:distributed|parallel|network) file ?system|分布式文件系统|并行文件系统/i,'让多台机器共享和读写大批文件','维护服务器或训练环境的工程人员','先核对节点、磁盘和网络要求，再用独立的测试目录验证读写','数据与基础设施'],
  [/(?:photos?|pictures?|images?) (?:and (?:video|media)s? )?(?:manager|management|library|organization|backup)|photo gallery|相册管理|照片备份/i,'管理、归档或备份照片和视频','想建立个人相册或管理家庭影像的人','导入几份测试照片的副本，检查检索、备份和原文件导出','效率与生活'],
  [/meeting (?:assistant|transcription|notes?|recorder)|notepad for (?:private )?meetings|会议纪要|会议记录/i,'记录会议内容并整理笔记','需要整理会议要点和待办的人','用自己录制的测试片段核对识别语言、导出格式和数据去向','效率与生活'],
  [/(?:windows|system) (?:task|process) manager|任务管理器|system monitor/i,'查看系统进程和资源占用','想排查电脑卡顿或应用资源占用的人','先用只读视图检查 CPU 与内存占用，并与系统工具对照','效率与生活'],
  [/motion design|motion graphics|video editor|video generator|video editing|动效设计|视频剪辑/i,'制作动效或剪辑视频','需要做演示、动效或产品短片的人','用自己的几秒测试素材检查预览、导出画质和耗时','创意与探索'],
  [/(?:native |web |desktop )?(?:ui|user interface) (?:framework|library|toolkit)|界面框架/i,'构建应用界面和交互组件','正在为应用选择界面框架的开发者','运行最小的窗口示例，检查目标平台、缩放和中文输入','开发者工具'],
  [/(?:agent|gemini|codex|claude|reusable)[- ]skills?\b|skills? for (?:the )?(?:\w+ )?(?:api|agent|codex|claude)|智能体技能/i,'查找和复用智能助手的任务说明与工具','希望把常用工作流程交给智能助手的人','先查看一个技能的说明、脚本和所需权限，再决定是否安装','AI 与智能体'],
  [/\bbest[- ]practices?\b|实战指南|最佳实践/i,'参考已有经验改进自己的工作流程','希望系统学习工具用法的人','对照自己使用的版本，选一项可撤销的做法试验','学习与资料'],
  [/\bplugins? (?:for|catalog|directory|collection)\b|\bplugins?$|插件集合/i,'查找和了解可选插件','希望扩展现有工具的人','先读目标插件的权限、数据范围和卸载方法','开发者工具'],
  [/\b(?:driver assistance|operating system for robotics|robotics framework)\b|机器人框架|辅助驾驶/i,'研究机器人系统或辅助驾驶软件','希望了解相关系统架构的开发人员','只阅读架构文档或使用离线模拟示例，勿直接用于真实设备','开发者工具'],
  [/\b(?:security scanner|vulnerability scanner|cybersecurity)\b|安全评估|安全检测/i,'了解软件或模型的安全评估方式','负责安全审查与风险管理的人员','先阅读授权范围、示例报告与修复建议，核对是否符合自己的需求','开发者工具'],
  [/\btrading (?:agent|bot|assistant)\b|交易助手/i,'研究交易分析工具的工作方式','希望了解数据分析和模拟流程的人','只核对公开样例、数据来源和模拟结果，不连接真实账户','数据与基础设施'],
  [/\btyped api client|api client generator|api 客户端/i,'了解如何在代码中访问已有服务接口','需要接入 API 的开发者','先阅读文档，核对支持的接口规范、使用条款和客户端语言','开发者工具'],
  [/\b(?:spreadsheet|xlsx|excel)\b|电子表格/i,'读取、整理或生成电子表格','经常汇总表格或生成报表的人','用几行虚构数据验证日期、公式和导出后格式','效率与生活'],
  [/\b(?:clipboard manager|clipboard history)\b|剪贴板管理/i,'保存和查找之前复制的内容','经常在多个应用间复制内容的人','先核对存储路径、暂停方式和清理选项，再复制不含敏感信息的样本','效率与生活'],
  [/\b(?:password manager|credential manager)\b|密码管理器/i,'管理登录信息和凭据','希望集中整理登录信息的人','先查阅安全说明和备份恢复文档，仅使用虚构测试数据','效率与生活'],
  [/\bscreenshot (?:tool|app|manager|utility|editor)|screen capture|截图库|截图工具|屏幕截图|^screenshots?$/i,'集中获取或处理屏幕截图','需要记录操作、反馈问题的人','用一张不含敏感数据的截图试一下保存、编辑和导出','效率与生活'],
  [/transcri(?:be|ption)|speech[- ]to[- ]text|语音转文/i,'把语音整理成文字','需要整理录音、字幕和会议记录的人','用十秒自录的测试语音核对识别质量和时间戳','效率与生活'],
  [/web scraping|web scraper|crawl(?:er|ing)|爬虫/i,'从网页提取结构化信息','需要整理公开网页资料的开发者','用自己有权访问的示例页，核对导出的字段','开发者工具'],
  [/ui design|design system|design tool|figma|interface design|设计系统|设计工具/i,'辅助界面设计和组件复用','做产品原型、界面或前端的人','用示例创建一张页面，检查能否导出到现有设计或代码工具','创意与探索'],
  [/code review|coding agent|coding assistant|ai coding|编程助手/i,'辅助阅读、编写或检查代码','需要维护项目的开发者','先让它解释一个公开示例的函数，再人工核对输出和权限','开发者工具'],
  [/\b(?:pdf|ocr)\b|document pars|文档解析/i,'读取文档并提取内容','处理 PDF、票据或扫描件的人','用一页公开样例检查中文、表格和换行是否保留','效率与生活'],
  [/bookmark|read later|knowledge base|note[- ]taking|知识库|笔记/i,'整理资料，便于日后检索','经常积累链接、笔记和参考资料的人','放入几条公开样例，再试搜索、备份和导出','效率与生活'],
  [/large language model|\bllm\b|inference|大模型/i,'使用或部署语言模型','想验证模型在实际任务中表现的人','用一条公开样例比较效果、响应时间和资源占用','AI 与智能体'],
  [/\b(?:ai|llm)[- ]agents?\b|智能体/i,'研究智能助手如何协作完成多步任务','希望验证智能助手能否处理特定任务的人','从不需要账号和本机文件的公开样例开始，先确认工具权限和每一步输出','AI 与智能体'],
  [/automat(?:ion|e)|workflow|自动化/i,'自动处理重复步骤','有固定工作流程的团队或个人','选一个可撤销的任务先试运行，检查失败后能否恢复','效率与生活'],
  [/video|image generat|图片生成|视频/i,'制作或处理视觉素材','内容创作者和设计人员','用自己的测试素材检查尺寸、输出格式和耗时','创意与探索'],
  [/\b(?:database|sql)\b|数据库/i,'管理或查询数据','需要存储和检索数据的开发者','在空测试库中导入示例数据，试一次查询和备份','数据与基础设施'],
  [/\b(?:tutorial|awesome|course|learn)\b|教程|学习/i,'查阅学习资料和示例','想快速入门这一主题的读者','选一个与当前需求相近的最小示例，核对文档的更新日期','学习与资料'],
];

export function projectPurpose(repo,context='') {
  const topicText=Array.isArray(repo.topics)?repo.topics.join(' '):'';
  const sources=[repo.description,repo.name?.split('/')[1]?.replace(/[-_]+/g,' '),topicText,context];
  for(const text of sources){
    if(!text)continue;
    const match=purposes.find(([pattern])=>pattern.test(text));
    if(match){
      const [,task,audience,trial,category]=match;
      return {task,audience,trial,category};
    }
  }
  return null;
}

function interestMatches(text, word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const start = /^[a-z0-9]/i.test(word) ? '(?<![a-z0-9])' : '';
  const end = /[a-z0-9]$/i.test(word) ? '(?![a-z0-9])' : '';
  return new RegExp(start + escaped + end, 'i').test(text);
}
export function uniqueInterests(interests) {
  const words = new Map();
  for (const raw of interests) {
    const word = raw.trim();
    const key = word.toLowerCase();
    if (word && !words.has(key)) words.set(key, word);
  }
  return [...words.values()];
}

export function analyze(repo, interests = []) {
  const text = `${repo.name} ${repo.description||''} ${(repo.topics || []).join(' ')}`;
  const matches = groups.filter(([, re]) => re.test(text));
  const purpose = projectPurpose(repo);
  const [category, , useCase] = purpose ? [purpose.category, null, '可'+purpose.task+'。适合'+purpose.audience+'。'] : matches[0] || ['其他发现', null, '适合打开仓库说明，进一步确认用途与使用门槛。'];
  const interestText = [text,repo.language,purpose?.task,purpose?.audience].filter(Boolean).join(' ');
  const matchedInterests = uniqueInterests(interests).filter(word => interestMatches(interestText, word));
  const momentum = Math.min(25, Math.round(Math.log10(repo.gained + 1) * 7));
  const traction = Math.min(20, Math.round(Math.log10(repo.stars + 1) * 4));
  const growth = Math.min(15, Math.round(repo.gained / Math.max(repo.stars, 1) * 50));
  const relevance = Math.min(20, matchedInterests.length * 10);
  const score = Math.max(0, Math.min(100, 20 + momentum + traction + growth + relevance - (repo.archived ? 30 : 0)));
  const reasons = [`榜单第 ${repo.rank} 名，本周期新增 ${repo.gained.toLocaleString('zh-CN')} Star。`];
  if (matchedInterests.length) reasons.push(`匹配你的兴趣：${matchedInterests.join('、')}。`);
  if (repo.gained / Math.max(repo.stars, 1) >= .1) reasons.push('本周期新增 Star 占比较高，值得留意这一波关注。');
  reasons.push(useCase);
  const cautions = [];
  if(repo.metadataCachedAt)cautions.push(`仓库详情来自缓存（${new Date(repo.metadataCachedAt).toISOString()}），不代表刚刚重新验证。`);
  if (!repo.enriched) cautions.push('未取得仓库详情；活跃度和许可证需自行核实。');
  else { if (repo.archived) cautions.push('仓库已归档，使用前确认维护状态。'); if (repo.license === '未标注' || repo.license === 'NOASSERTION') cautions.push('许可证不明确，使用前查看仓库授权。'); }
  return { ...repo, category, tags: [...new Set([category,...matches.map(x=>x[0])])], useCase,
    task:purpose?.task, trial:purpose?.trial, matchedInterests, score, reasons, cautions };
}
