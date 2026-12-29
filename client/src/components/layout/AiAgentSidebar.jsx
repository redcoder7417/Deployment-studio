import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Bot,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Send,
  Settings,
  Trash2,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { isCancelledError } from '../../services/api';
import aiService from '../../services/aiService';
import { getRouteMeta } from '../../utils/navigation';
import FormattedAiMessage from '../common/FormattedAiMessage';

const QUICK_PROMPTS = [
  { label: 'Connected orgs', prompt: 'List all connected Salesforce organizations and their status.' },
  { label: 'Latest failures', prompt: 'Check the latest deployment or validation failures and explain what went wrong.' },
  { label: 'Package & risks', prompt: 'Summarize my active package draft, saved packages, and latest dependency or risk findings.' },
  { label: 'Metadata summary', prompt: 'Summarize all cached metadata inventory counts across my connected orgs.' },
];

export default function AiAgentSidebar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const {
    organizations,
    deployments,
    packageDraft,
    aiAgentOpen,
    setAiAgentOpen,
    toggleAiAgent,
    aiAgentRequest,
    runTrackedOperation,
  } = useAppContext();

  const executeTracked = runTrackedOperation || (async (_meta, task) => task({}));

  const routeMeta = getRouteMeta(pathname);
  const connectedCount = useMemo(
    () => organizations.filter((o) => o.connectionStatus === 'Connected').length,
    [organizations]
  );

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [lastLlmMeta, setLastLlmMeta] = useState(null);

  const messagesEndRef = useRef(null);
  const handledRequestIdRef = useRef(null);

  useEffect(() => {
    if (aiAgentOpen && messagesEndRef.current?.scrollIntoView) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, aiAgentOpen, loading]);

  const sendQuestion = async (questionText, explicitJobId = null) => {
    const clean = String(questionText || '').trim();
    if (!clean || loading) return;

    const userMsg = {
      id: `u-${Date.now()}-${Math.random()}`,
      role: 'user',
      content: clean,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setErrorMessage('');
    setLoading(true);

    try {
      const payload = {
        question: clean,
        messages: nextHistory.slice(-10).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        activeTab: pathname,
        activePageTitle: routeMeta.pageTitle,
        packageDraft,
        jobId: explicitJobId || null,
      };
      const res = await executeTracked(
        {
          title: 'Deploy Studio AI Agent',
          stage: 'Inspecting workspace context and generating response...',
        },
        () => aiService.askAgent(payload)
      );

      const data = res.data || {};
      if (data.llm) {
        setLastLlmMeta(data.llm);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}-${Math.random()}`,
          role: 'assistant',
          content: data.answer || 'No response received.',
          exploredSummary: data.exploredSummary || null,
          llm: data.llm || null,
        },
      ]);
    } catch (err) {
      if (isCancelledError(err)) {
        setErrorMessage('AI Agent request terminated by user.');
      } else {
        setErrorMessage(err.message || 'AI Agent could not process your request.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (
      aiAgentRequest &&
      aiAgentRequest.id &&
      aiAgentRequest.id !== handledRequestIdRef.current
    ) {
      handledRequestIdRef.current = aiAgentRequest.id;
      sendQuestion(
        aiAgentRequest.question ||
          `Diagnose deployment job ${aiAgentRequest.jobId || ''} and suggest fixes.`,
        aiAgentRequest.jobId || null
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiAgentRequest]);

  if (!aiAgentOpen) {
    return (
      <aside
        aria-label="Collapsed AI Agent sidebar"
        className="hidden w-11 shrink-0 flex-col items-center justify-between border-l border-[#C3C6D7]/60 bg-white/75 py-3 backdrop-blur-xl lg:flex"
      >
        <button
          type="button"
          onClick={() => setAiAgentOpen(true)}
          aria-label="Expand AI Agent sidebar"
          title="Open Workspace AI Agent"
          className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#004AC6] text-white shadow-md shadow-[#2563EB]/30 hover:bg-[#2563EB]"
        >
          <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => setAiAgentOpen(true)}
          className="my-4 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[#434655] uppercase hover:text-[#004AC6]"
          style={{ writingMode: 'vertical-rl' }}
        >
          AI Agent
        </button>

        <Bot className="h-4 w-4 text-[#004AC6]" aria-hidden="true" />
      </aside>
    );
  }

  return (
    <aside
      aria-label="Workspace AI Agent sidebar"
      className="fixed inset-y-0 right-0 z-40 flex w-[340px] shrink-0 flex-col border-l border-[#C3C6D7]/60 bg-white/90 shadow-2xl backdrop-blur-2xl sm:w-[370px] lg:static lg:z-auto lg:shadow-none"
    >
      {/* Sidebar Header */}
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-[#C3C6D7]/50 bg-white/60 px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[#004AC6] text-white shadow-md shadow-[#2563EB]/30">
            <Bot className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 leading-tight">
            <div className="font-headline truncate text-[14px] font-semibold text-[#191B23]">
              Workspace AI Agent
            </div>
            <div className="font-mono truncate text-[11px] text-[#0F766E]">
              {lastLlmMeta?.usedExternalLlm
                ? `${lastLlmMeta.provider} • ${lastLlmMeta.model}`
                : 'Explores orgs, metadata & jobs'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => navigate('/settings')}
            aria-label="AI Provider Settings"
            title="Configure LLM Provider & API Key"
            className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-[#C3C6D7]/60 bg-white/80 text-[#434655] hover:bg-[#F3F3FE] hover:text-[#191B23]"
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setErrorMessage('');
            }}
            aria-label="Clear AI conversation"
            title="Clear conversation"
            className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-[#C3C6D7]/60 bg-white/80 text-[#434655] hover:bg-[#F3F3FE] hover:text-[#191B23]"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={toggleAiAgent}
            aria-label="Collapse AI Agent sidebar"
            title="Collapse AI Agent"
            className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-[#C3C6D7]/60 bg-white/80 text-[#434655] hover:bg-[#F3F3FE] hover:text-[#191B23]"
          >
            <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Live App Context Awareness Strip */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[#C3C6D7]/45 bg-[#DBE1FF]/45 px-4 py-2 text-[11px] text-[#182D63]">
        <span className="font-semibold">
          Context: <span className="text-[#004AC6]">{routeMeta.pageTitle}</span>
        </span>
        <span className="font-mono tabular-nums text-[#434655]">
          {connectedCount} orgs • {packageDraft.components.length} draft • {deployments.length} jobs
        </span>
      </div>

      {/* Quick Prompts */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#C3C6D7]/45 bg-white/60 px-4 py-2.5">
        {QUICK_PROMPTS.map((item) => (
          <button
            key={item.label}
            type="button"
            disabled={loading}
            onClick={() => sendQuestion(item.prompt)}
            className="rounded-full border border-[#C3C6D7]/60 bg-[#F3F3FE] px-2.5 py-1 text-[11px] font-medium text-[#434655] transition-colors hover:border-[#004AC6]/40 hover:bg-[#DBE1FF]/60 hover:text-[#004AC6] disabled:opacity-50"
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Chat Thread */}
      <div className="flex-1 space-y-3 overflow-y-auto bg-[#F4F7FB]/55 px-4 py-3.5">
        {messages.length === 0 && (
          <div className="rounded-[14px] border border-[#C3C6D7]/55 bg-white/85 p-3.5 text-xs leading-relaxed text-[#434655] shadow-xs">
            <div className="font-headline font-semibold text-[#191B23]">
              Ask anything across Deploy Studio
            </div>
            <p className="mt-1">
              I can inspect your connected organizations, cached metadata components and XML, org comparison diffs, saved packages, dependency graphs, risk findings, and deployment failures.
            </p>
          </div>
        )}

        {messages.map((msg) =>
          msg.role === 'user' ? (
            <div key={msg.id} className="flex justify-end">
              <div className="max-w-[85%] rounded-[14px] bg-[#004AC6] px-3.5 py-2.5 text-xs leading-relaxed text-white shadow-sm shadow-[#2563EB]/25">
                {msg.content}
              </div>
            </div>
          ) : (
            <div
              key={msg.id}
              className="rounded-[16px] border border-[#004AC6]/20 bg-white/90 p-3.5 text-xs text-[#191B23] shadow-sm backdrop-blur-md"
            >
              <div className="mb-2 flex items-center justify-between gap-2 border-b border-[#C3C6D7]/45 pb-1.5">
                <span className="font-headline inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#191B23]">
                  <Bot className="h-3.5 w-3.5 text-[#004AC6]" aria-hidden="true" />
                  Deploy Studio Agent
                </span>
                {msg.llm && (
                  <span className="rounded-full border border-[#C3C6D7]/60 bg-[#F3F3FE] px-2 py-0.5 font-mono text-[10px] font-medium text-[#434655]">
                    {msg.llm.usedExternalLlm ? `${msg.llm.provider} · ${msg.llm.model}` : 'Offline Explorer'}
                  </span>
                )}
              </div>

              {msg.llm?.warning && (
                <div className="mb-2 flex items-start gap-1.5 rounded-[10px] border border-[#B45309]/25 bg-[#FEF3C7] px-2.5 py-1.5 text-[11px] text-[#78350F]">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-[#B45309]" aria-hidden="true" />
                  <span>{msg.llm.warning}</span>
                </div>
              )}

              <FormattedAiMessage content={msg.content} />

              {msg.exploredSummary && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#C3C6D7]/45 pt-2 font-mono text-[10px] text-[#434655]">
                  <span className="rounded-full bg-[#EDEDF9] px-2 py-0.5">
                    {msg.exploredSummary.organizationsCount} orgs
                  </span>
                  <span className="rounded-full bg-[#EDEDF9] px-2 py-0.5">
                    {msg.exploredSummary.matchedMetadataCount} metadata matches
                  </span>
                  <span className="rounded-full bg-[#EDEDF9] px-2 py-0.5">
                    {msg.exploredSummary.jobsCount} jobs
                  </span>
                </div>
              )}
            </div>
          )
        )}

        {loading && (
          <div className="flex items-center gap-2 rounded-[14px] border border-[#C3C6D7]/55 bg-white/90 px-3.5 py-3 text-xs text-[#434655]">
            <Loader2 className="h-4 w-4 animate-spin text-[#004AC6]" aria-hidden="true" />
            <span>Exploring workspace data and generating answer...</span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="rounded-[12px] border border-[#BA1A1A]/30 bg-[#FFDAD6] px-3 py-2 text-xs text-[#93000A]"
          >
            {errorMessage}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Prompt Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendQuestion(input);
        }}
        className="border-t border-[#C3C6D7]/50 bg-white/80 p-3.5"
      >
        <label htmlFor="ai-sidebar-input" className="sr-only">
          Ask Workspace AI Agent
        </label>
        <div className="flex flex-col gap-2">
          <textarea
            id="ai-sidebar-input"
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendQuestion(input);
              }
            }}
            placeholder="Ask about orgs, metadata, diffs, dependencies, or errors..."
            className="w-full resize-none rounded-[12px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/85 px-3 py-2 text-xs text-[#191B23] placeholder:text-[#434655]/75 focus:border-[#004AC6] focus:bg-white focus:ring-2 focus:ring-[#2563EB]/20 focus:outline-none"
          />
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-[#737686]">
              Enter to send • Shift+Enter for new line
            </span>
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="stitch-btn-primary min-h-[38px] px-4 text-xs"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Ask
            </button>
          </div>
        </div>
      </form>
    </aside>
  );
}
