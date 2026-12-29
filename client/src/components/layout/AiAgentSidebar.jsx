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
  } = useAppContext();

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
      const res = await aiService.askAgent({
        question: clean,
        messages: nextHistory.slice(-10).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        activeTab: pathname,
        activePageTitle: routeMeta.pageTitle,
        packageDraft,
        jobId: explicitJobId || null,
      });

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
      setErrorMessage(err.message || 'AI Agent could not process your request.');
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
        className="hidden w-10 shrink-0 flex-col items-center justify-between border-l border-[#E2E8F0] bg-white py-3 lg:flex"
      >
        <button
          type="button"
          onClick={() => setAiAgentOpen(true)}
          aria-label="Expand AI Agent sidebar"
          title="Open Workspace AI Agent"
          className="flex h-7 w-7 items-center justify-center rounded border border-[#E2E8F0] bg-[#172B4D] text-white hover:bg-[#1E3A63]"
        >
          <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => setAiAgentOpen(true)}
          className="my-4 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-500 uppercase hover:text-[#2563EB]"
          style={{ writingMode: 'vertical-rl' }}
        >
          AI Agent
        </button>

        <Bot className="h-4 w-4 text-slate-400" aria-hidden="true" />
      </aside>
    );
  }

  return (
    <aside
      aria-label="Workspace AI Agent sidebar"
      className="fixed inset-y-0 right-0 z-40 flex w-[340px] shrink-0 flex-col border-l border-[#E2E8F0] bg-white shadow-lg sm:w-[390px] lg:static lg:z-auto lg:shadow-none"
    >
      {/* Sidebar Header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#E2E8F0] bg-[#F8FAFC] px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#172B4D] text-white">
            <Bot className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-xs font-semibold text-slate-900">
              Workspace AI Agent
            </div>
            <div className="truncate text-[11px] text-slate-500">
              {lastLlmMeta?.usedExternalLlm
                ? `${lastLlmMeta.provider} • ${lastLlmMeta.model}`
                : 'Explores orgs, metadata & jobs'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => navigate('/settings')}
            aria-label="AI Provider Settings"
            title="Configure LLM Provider & API Key"
            className="flex h-7 w-7 items-center justify-center rounded border border-[#E2E8F0] bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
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
            className="flex h-7 w-7 items-center justify-center rounded border border-[#E2E8F0] bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={toggleAiAgent}
            aria-label="Collapse AI Agent sidebar"
            title="Collapse AI Agent"
            className="flex h-7 w-7 items-center justify-center rounded border border-[#E2E8F0] bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          >
            <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Live App Context Awareness Strip */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[#E2E8F0] bg-slate-50 px-3.5 py-2 text-[11px] text-slate-600">
        <span className="font-medium text-slate-700">
          Viewing: <span className="text-[#2563EB]">{routeMeta.pageTitle}</span>
        </span>
        <span className="tabular-nums text-slate-500">
          {connectedCount} orgs • {packageDraft.components.length} draft • {deployments.length} jobs
        </span>
      </div>

      {/* Quick Prompts */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] bg-white px-3.5 py-2">
        {QUICK_PROMPTS.map((item) => (
          <button
            key={item.label}
            type="button"
            disabled={loading}
            onClick={() => sendQuestion(item.prompt)}
            className="rounded border border-[#E2E8F0] bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#2563EB]/40 hover:bg-blue-50 hover:text-[#2563EB] disabled:opacity-50"
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Chat Thread */}
      <div className="flex-1 space-y-3 overflow-y-auto bg-[#F5F6F8] px-3.5 py-3">
        {messages.length === 0 && (
          <div className="rounded border border-[#E2E8F0] bg-white p-3 text-xs leading-relaxed text-slate-600">
            <div className="font-semibold text-slate-800">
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
              <div className="max-w-[85%] rounded bg-[#2563EB] px-3 py-2 text-xs leading-relaxed text-white">
                {msg.content}
              </div>
            </div>
          ) : (
            <div
              key={msg.id}
              className="rounded border border-[#E2E8F0] bg-white p-3 text-xs text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
            >
              <div className="mb-2 flex items-center justify-between gap-2 border-b border-[#E2E8F0] pb-1.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#172B4D]">
                  <Bot className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                  Deploy Studio Agent
                </span>
                {msg.llm && (
                  <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                    {msg.llm.usedExternalLlm ? `${msg.llm.provider} · ${msg.llm.model}` : 'Offline Explorer'}
                  </span>
                )}
              </div>

              {msg.llm?.warning && (
                <div className="mb-2 flex items-start gap-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-700" aria-hidden="true" />
                  <span>{msg.llm.warning}</span>
                </div>
              )}

              <FormattedAiMessage content={msg.content} />

              {msg.exploredSummary && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#E2E8F0] pt-2 text-[10px] text-slate-500">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5">
                    {msg.exploredSummary.organizationsCount} orgs
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5">
                    {msg.exploredSummary.matchedMetadataCount} metadata matches
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5">
                    {msg.exploredSummary.jobsCount} jobs
                  </span>
                </div>
              )}
            </div>
          )
        )}

        {loading && (
          <div className="flex items-center gap-2 rounded border border-[#E2E8F0] bg-white px-3 py-2.5 text-xs text-slate-600">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" aria-hidden="true" />
            <span>Exploring workspace data and generating answer...</span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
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
        className="border-t border-[#E2E8F0] bg-white p-3"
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
            className="w-full resize-none rounded border border-[#E2E8F0] px-2.5 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
          />
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-slate-400">
              Enter to send • Shift+Enter for new line
            </span>
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="inline-flex h-7.5 items-center gap-1.5 rounded bg-[#2563EB] px-3 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-3 w-3" aria-hidden="true" />
              Ask
            </button>
          </div>
        </div>
      </form>
    </aside>
  );
}
