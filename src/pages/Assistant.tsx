import { useState } from "react";
import { AlertCircle, Bot, Cpu, RotateCcw, Send, Sparkles } from "lucide-react";
import { settingsRepo } from "../database/repositories";
import { answerFinancialQuestion } from "../services/ai/assistantQueryEngine";
import { clearLLMModelCache, initializeLLM } from "../services/ai/llmEngine";
import { useAppStore } from "../stores/appStore";
import type { Category, Transaction } from "../types";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  usedLLM?: boolean;
}

const SUGGESTED_QUESTIONS = [
  "How much did I spend on food in November?",
  "Which merchant received the most money?",
  "Compare my November and December spending.",
  "How much did I spend on Swiggy?",
  "Which subscriptions are recurring?",
];

interface AssistantProps {
  transactions: Transaction[];
  categories: Category[];
}

export function Assistant({ transactions, categories }: AssistantProps) {
  const { llmStatus, llmProgress, llmMessage, llmLogs, setLLMProgress } = useAppStore();
  const [input, setInput] = useState("");
  const [isThinking, setIsThinking] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "Ask about your spending, top merchants, monthly changes, or recurring bills. Every number is calculated directly from your local data.",
    },
  ]);

  async function askQuestion(q: string) {
    const trimmed = q.trim();
    if (!trimmed || isThinking) return;

    const userMsg: ChatMessage = { id: `${Date.now()}-u`, role: "user", content: trimmed };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsThinking(true);

    try {
      const answer = await answerFinancialQuestion(trimmed, transactions, categories);
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-a`,
          role: "assistant",
          content: answer.text,
          usedLLM: answer.usedLLM,
        },
      ]);
    } finally {
      setIsThinking(false);
    }
  }

  return (
    <div className="flex h-[calc(100dvh-10.5rem)] flex-col gap-3.5 lg:h-[calc(100dvh-4rem)]">
      {/* Header & Status */}
      <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-50">
              <Bot className="h-5 w-5 text-emerald-400" />
              Spending Assistant
            </h2>
            <p className="text-xs text-slate-400">
              {llmStatus === "ready"
                ? "On-device AI phrasing enabled · Instant local calculations"
                : llmStatus === "error"
                  ? llmMessage
                  : "Instant local calculations · Optional AI phrasing available"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {llmStatus === "error" && (
              <button
                onClick={async () => {
                  await clearLLMModelCache();
                  const t = await settingsRepo.getRouterThresholds();
                  initializeLLM(setLLMProgress, t.llmModelId);
                }}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Clear Cache & Retry
              </button>
            )}
            {llmStatus !== "ready" && (
              <button
                onClick={async () => {
                  const t = await settingsRepo.getRouterThresholds();
                  initializeLLM(setLLMProgress, t.llmModelId);
                }}
                disabled={llmStatus === "downloading" || llmStatus === "checking"}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
              >
                <Cpu className="h-4 w-4" />
                {llmStatus === "downloading"
                  ? `Loading AI ${Math.round(llmProgress * 100)}%`
                  : llmStatus === "error"
                    ? "Resume Download"
                    : "Enable Local AI"}
              </button>
            )}
          </div>
        </div>

        {(llmStatus === "downloading" || llmStatus === "error") && (
          <div className="h-2 overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full transition-all ${llmStatus === "error" ? "bg-rose-500" : "bg-emerald-500"}`}
              style={{ width: `${Math.round(llmProgress * 100)}%` }}
            />
          </div>
        )}

        {llmStatus === "error" && llmLogs.length > 0 && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3 text-xs text-rose-200">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertCircle className="h-3.5 w-3.5 text-rose-400" />
              Download Log
            </div>
            <pre className="mt-1.5 max-h-24 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] text-rose-100/90">
              {llmLogs.slice(-6).join("\n")}
            </pre>
          </div>
        )}
      </div>

      {/* Suggested Prompts */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1 sm:flex-wrap">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            onClick={() => askQuestion(q)}
            className="shrink-0 rounded-full border border-slate-800 bg-slate-900/70 px-3.5 py-1.5 text-xs text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-300"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Chat Messages */}
      <div className="flex-1 space-y-3 overflow-y-auto rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[85%] sm:max-w-xl whitespace-pre-line rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                m.role === "user"
                  ? "bg-emerald-500 text-slate-950 font-medium"
                  : "border border-slate-800 bg-slate-950/90 text-slate-100"
              }`}
            >
              {m.content}
              {m.usedLLM && (
                <div className="mt-1.5 flex items-center gap-1 text-[10px] text-purple-300">
                  <Sparkles className="h-3 w-3" />
                  Summarized on-device
                </div>
              )}
            </div>
          </div>
        ))}
        {isThinking && (
          <div className="text-xs text-slate-400">Calculating from your local transactions...</div>
        )}
      </div>

      {/* Input Box */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          askQuestion(input);
        }}
        className="flex gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about your spending, merchants, or subscriptions..."
          className="min-h-[46px] flex-1 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={!input.trim() || isThinking}
          className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
          <span className="hidden sm:inline">Ask</span>
        </button>
      </form>
    </div>
  );
}
