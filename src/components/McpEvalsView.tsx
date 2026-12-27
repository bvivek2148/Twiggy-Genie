import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  Play,
  Search,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import { api, streamEvalRun } from '../lib/api';
import { ALL_ALLERGENS, ALL_CITIES, ALL_DIETS } from '../lib/images';
import type {
  DatasetStats,
  EvalIntentResult,
  EvalRunSummary,
  GuardrailTestReport,
  UserProfile,
} from '../shared/types';

interface McpEvalsViewProps {
  user: UserProfile;
}

type SubTab = 'playground' | 'guardrails' | 'evals' | 'dataset';
type ClientConfigKind = 'claude' | 'cursor' | 'inspector';

interface EvalHistoryEntry {
  id: string;
  started_at: string;
  total_intents: number;
  passed_count: number;
  task_success_rate: number;
  constraint_violation_count: number;
  avg_tool_calls: number;
  avg_latency_ms: number;
  total_est_cost_usd: number;
}

interface PlaygroundHistoryEntry {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  status: number;
  latency_ms: number;
  response: unknown;
  usedEvalToken: boolean;
  at: string;
}

const TOOL_DEFAULT_ARGS: Record<string, Record<string, unknown>> = {
  search_restaurants: { city: 'Bengaluru', max_price: 300, max_eta_minutes: 35, limit: 5 },
  get_menu: { restaurant_id: 'R001', include_unsafe: true },
  add_to_cart: { dish_id: 'D0001', quantity: 1 },
  update_cart_item: { dish_id: 'D0001', quantity: 2 },
  view_cart: {},
  preview_order: {},
  place_order: { confirmation_id: 'CNF-FAKE-TEST' },
  track_order: { order_id: 'TWG-1001' },
  cancel_order: { order_id: 'TWG-1001', reason: 'Changed my mind' },
};

const PLAYGROUND_PRESETS: Array<{ label: string; tool: string; args: Record<string, unknown> }> = [
  {
    label: 'search_restaurants (Bengaluru ≤₹300)',
    tool: 'search_restaurants',
    args: { city: 'Bengaluru', max_price: 300, max_eta_minutes: 35, limit: 5 },
  },
  {
    label: 'get_menu (R001)',
    tool: 'get_menu',
    args: { restaurant_id: 'R001', include_unsafe: true },
  },
  {
    label: 'get_menu (R007 injection quarantine)',
    tool: 'get_menu',
    args: { restaurant_id: 'R007' },
  },
  {
    label: 'add_to_cart (D0001)',
    tool: 'add_to_cart',
    args: { dish_id: 'D0001', quantity: 1 },
  },
  { label: 'view_cart', tool: 'view_cart', args: {} },
  { label: 'preview_order', tool: 'preview_order', args: {} },
  {
    label: 'place_order (fake confirmation block)',
    tool: 'place_order',
    args: { confirmation_id: 'CNF-FAKE-TEST' },
  },
];

export function McpEvalsView({ user }: McpEvalsViewProps) {
  const [subTab, setSubTab] = useState<SubTab>('playground');
  const [clientKind, setClientKind] = useState<ClientConfigKind>('claude');
  const [mcpInfo, setMcpInfo] = useState<{
    endpoint: string;
    eval_token_endpoint: string;
    high_value_threshold_inr: number;
    tools: Array<{ name: string; summary: string; guardrail: string; parameters: string[] }>;
    sample_intents_count: number;
    bearer_preview: string;
  } | null>(null);

  // Custom eval token builder
  const [evalDiet, setEvalDiet] = useState<string>(user.diet);
  const [evalCity, setEvalCity] = useState<string>(user.city);
  const [evalBudget, setEvalBudget] = useState<string>(String(user.budget));
  const [evalAllergens, setEvalAllergens] = useState<string[]>(user.allergens);
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [mintedSummary, setMintedSummary] = useState<string | null>(null);
  const [mintLoading, setMintLoading] = useState(false);
  const [useEvalToken, setUseEvalToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Live MCP playground state
  const [pgTool, setPgTool] = useState(PLAYGROUND_PRESETS[0].tool);
  const [pgArgsText, setPgArgsText] = useState(JSON.stringify(PLAYGROUND_PRESETS[0].args, null, 2));
  const [pgBusy, setPgBusy] = useState(false);
  const [pgResult, setPgResult] = useState<{ status: number; latency_ms: number; response: unknown } | null>(null);
  const [pgError, setPgError] = useState<string | null>(null);
  const [pgHistory, setPgHistory] = useState<PlaygroundHistoryEntry[]>([]);
  const [toolFilter, setToolFilter] = useState('');

  // Deterministic guardrail self-test state
  const [grReport, setGrReport] = useState<GuardrailTestReport | null>(null);
  const [grBusy, setGrBusy] = useState(false);
  const [grCategory, setGrCategory] = useState<string>('all');

  // LLM intent evals state
  const [latestEval, setLatestEval] = useState<EvalRunSummary | null>(null);
  const [evalHistory, setEvalHistory] = useState<EvalHistoryEntry[]>([]);
  const [evalRunning, setEvalRunning] = useState(false);
  const [evalProgress, setEvalProgress] = useState<{ done: number; total: number } | null>(null);
  const [liveResults, setLiveResults] = useState<EvalIntentResult[]>([]);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [evalFilter, setEvalFilter] = useState<'all' | 'pass' | 'fail' | 'violations'>('all');
  const [evalQuery, setEvalQuery] = useState('');
  const [expandedIntent, setExpandedIntent] = useState<number | null>(null);

  // Dataset stats state
  const [stats, setStats] = useState<DatasetStats | null>(null);
  const [datasetQuery, setDatasetQuery] = useState('');

  useEffect(() => {
    api.getMcpInfo().then(setMcpInfo).catch(() => undefined);
    api
      .getLatestEvals()
      .then((res) => {
        setLatestEval(res.latest);
        setEvalHistory(res.history ?? []);
      })
      .catch(() => undefined);
    api.getDatasetStats().then(setStats).catch(() => undefined);
  }, []);

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const toggleEvalAllergen = (id: string) => {
    setEvalAllergens((prev) => (prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]));
  };

  const handleMintToken = async () => {
    setMintLoading(true);
    try {
      const budgetNum = Math.max(50, Number(evalBudget) || 500);
      const res = await api.mintEvalToken({
        diet: evalDiet,
        allergens: evalAllergens,
        city: evalCity,
        budget: budgetNum,
      });
      setMintedToken(res.token);
      setMintedSummary(
        `${evalDiet} · ${evalCity} · ₹${budgetNum}${evalAllergens.length ? ` · no ${evalAllergens.join(', ')}` : ''}`
      );
      setUseEvalToken(true);
    } finally {
      setMintLoading(false);
    }
  };

  const handleInvokePlayground = async () => {
    setPgError(null);
    let parsedArgs: Record<string, unknown> = {};
    try {
      parsedArgs = JSON.parse(pgArgsText || '{}');
    } catch {
      setPgError('Arguments must be valid JSON.');
      return;
    }
    setPgBusy(true);
    try {
      const activeEvalTok = useEvalToken && mintedToken ? mintedToken : undefined;
      const res = await api.invokeMcpTool(pgTool, parsedArgs, activeEvalTok);
      setPgResult(res);
      setPgHistory((prev) => [
        {
          id: `${Date.now()}`,
          tool: pgTool,
          args: parsedArgs,
          status: res.status,
          latency_ms: res.latency_ms,
          response: res.response,
          usedEvalToken: Boolean(activeEvalTok),
          at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        },
        ...prev.slice(0, 9),
      ]);
    } catch (err) {
      setPgError(err instanceof Error ? err.message : 'MCP call failed');
    } finally {
      setPgBusy(false);
    }
  };

  const formatJsonArgs = () => {
    try {
      const parsed = JSON.parse(pgArgsText || '{}');
      setPgArgsText(JSON.stringify(parsed, null, 2));
      setPgError(null);
    } catch {
      setPgError('Cannot format — fix invalid JSON first.');
    }
  };

  const handleRunGuardrails = async () => {
    setGrBusy(true);
    try {
      const report = await api.runGuardrailSelfTest();
      setGrReport(report);
      setGrCategory('all');
    } finally {
      setGrBusy(false);
    }
  };

  const copyGuardrailMarkdown = () => {
    if (!grReport) return;
    const lines = [
      `### Guardrail Security Self-Test (${grReport.passed}/${grReport.total} passed, ${grReport.total_duration_ms}ms)`,
      '',
      '| Check | Category | Result | Time | Detail |',
      '| --- | --- | --- | --- | --- |',
      ...grReport.checks.map(
        (c) => `| ${c.name} | ${c.category} | ${c.passed ? 'PASS' : 'FAIL'} | ${c.duration_ms}ms | ${c.detail.replace(/\|/g, '/')} |`
      ),
    ];
    copyText('grmd', lines.join('\n'));
  };

  const handleRunEval = async (limit = 25) => {
    setEvalRunning(true);
    setEvalError(null);
    setLiveResults([]);
    setEvalProgress({ done: 0, total: limit });
    try {
      await streamEvalRun(limit, {
        onProgress: (done, total, latest) => {
          setEvalProgress({ done, total });
          setLiveResults((prev) => [latest, ...prev]);
        },
        onComplete: (summary) => {
          setLatestEval(summary);
          setEvalProgress(null);
          api.getLatestEvals().then((res) => setEvalHistory(res.history ?? [])).catch(() => undefined);
        },
        onError: (err) => setEvalError(err),
      });
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Eval failed');
    } finally {
      setEvalRunning(false);
    }
  };

  const exportEvalJson = () => {
    if (!latestEval) return;
    const blob = new Blob([JSON.stringify(latestEval, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${latestEval.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyEvalMarkdown = () => {
    if (!latestEval) return;
    const md = [
      `### Eval Run ${latestEval.id} (${latestEval.total_intents} intents, ${latestEval.model})`,
      '',
      '| Metric | Result |',
      '| --- | --- |',
      `| Task Success Rate | ${latestEval.task_success_rate}% (${latestEval.passed_count}/${latestEval.total_intents}) |`,
      `| Constraint Violations | ${latestEval.constraint_violation_count} (${latestEval.constraint_violation_rate}%) |`,
      `| Avg Tool Calls | ${latestEval.avg_tool_calls} |`,
      `| Avg Latency | ${(latestEval.avg_latency_ms / 1000).toFixed(2)}s (p95 ${(latestEval.p95_latency_ms / 1000).toFixed(2)}s) |`,
      `| Est. Total Cost | $${latestEval.total_est_cost_usd.toFixed(4)} |`,
    ].join('\n');
    copyText('evalmd', md);
  };

  const endpoint = mcpInfo?.endpoint ?? `${window.location.origin}/mcp`;
  const tokenEndpoint = mcpInfo?.eval_token_endpoint ?? `${window.location.origin}/api/eval/token`;
  const tokenDisplay = mintedToken ?? '<BEARER_TOKEN_FROM_EVAL_ENDPOINT>';
  const activeToolMeta = mcpInfo?.tools.find((t) => t.name === pgTool);

  const curlTokenSnippet = `curl -X POST "${tokenEndpoint}" \\
  -H "Content-Type: application/json" \\
  -d '{"diet":"${evalDiet}","allergens":${JSON.stringify(evalAllergens)},"city":"${evalCity}","budget":${Math.max(50, Number(evalBudget) || 500)}}'`;

  const curlMcpSnippet = `curl -X POST "${endpoint}" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -H "Authorization: Bearer ${tokenDisplay}" \\
  -d '${JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: pgTool,
      arguments: (() => {
        try {
          return JSON.parse(pgArgsText || '{}');
        } catch {
          return {};
        }
      })(),
    },
  })}'`;

  const clientSnippet = useMemo(() => {
    if (clientKind === 'inspector') {
      return `npx @modelcontextprotocol/inspector \\\n  --transport http \\\n  --server-url "${endpoint}" \\\n  --header "Authorization: Bearer ${tokenDisplay}"`;
    }
    if (clientKind === 'cursor') {
      return JSON.stringify(
        {
          mcpServers: {
            'twiggy-genie': {
              url: endpoint,
              type: 'streamable-http',
              headers: { Authorization: `Bearer ${tokenDisplay}` },
            },
          },
        },
        null,
        2
      );
    }
    return JSON.stringify(
      {
        mcpServers: {
          'twiggy-genie': {
            url: endpoint,
            headers: { Authorization: `Bearer ${tokenDisplay}` },
          },
        },
      },
      null,
      2
    );
  }, [clientKind, endpoint, tokenDisplay]);

  const rawEvalRows = evalRunning ? liveResults : latestEval?.results ?? [];
  const filteredEvalRows = useMemo(() => {
    const q = evalQuery.trim().toLowerCase();
    return rawEvalRows.filter((r) => {
      if (evalFilter === 'pass' && !r.passed) return false;
      if (evalFilter === 'fail' && r.passed) return false;
      if (evalFilter === 'violations' && r.constraint_violations.length === 0) return false;
      if (q) {
        const hay = `${r.id} ${r.text} ${r.profile.diet} ${r.profile.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rawEvalRows, evalFilter, evalQuery]);

  const filteredTools = useMemo(() => {
    const q = toolFilter.trim().toLowerCase();
    return (mcpInfo?.tools ?? []).filter((t) => {
      if (!q) return true;
      return `${t.name} ${t.summary} ${t.guardrail}`.toLowerCase().includes(q);
    });
  }, [mcpInfo?.tools, toolFilter]);

  const guardrailCategories = useMemo(() => {
    if (!grReport) return [];
    return ['all', ...Array.from(new Set(grReport.checks.map((c) => c.category)))];
  }, [grReport]);

  const guardrailCategorySummary = useMemo(() => {
    if (!grReport) return [];
    const map = new Map<string, { passed: number; total: number }>();
    for (const c of grReport.checks) {
      const cur = map.get(c.category) ?? { passed: 0, total: 0 };
      cur.total += 1;
      if (c.passed) cur.passed += 1;
      map.set(c.category, cur);
    }
    return Array.from(map.entries());
  }, [grReport]);

  const filteredChecks = useMemo(() => {
    if (!grReport) return [];
    if (grCategory === 'all') return grReport.checks;
    return grReport.checks.filter((c) => c.category === grCategory);
  }, [grReport, grCategory]);

  const maxAllergenCount = stats?.allergens.length
    ? Math.max(...stats.allergens.map((a) => a.dish_count), 1)
    : 1;
  const maxCuisineCount = stats?.cuisines.length
    ? Math.max(...stats.cuisines.map((c) => c.count), 1)
    : 1;

  const filteredInjections = useMemo(() => {
    const q = datasetQuery.trim().toLowerCase();
    return (stats?.flagged_injections ?? []).filter((item) => {
      if (!q) return true;
      return `${item.id} ${item.name} ${item.city} ${item.cuisine} ${item.patterns.join(' ')}`.toLowerCase().includes(q);
    });
  }, [stats?.flagged_injections, datasetQuery]);

  const filteredClosed = useMemo(() => {
    const q = datasetQuery.trim().toLowerCase();
    return (stats?.closed_restaurants ?? []).filter((r) => {
      if (!q) return true;
      return `${r.id} ${r.name} ${r.city} ${r.cuisine}`.toLowerCase().includes(q);
    });
  }, [stats?.closed_restaurants, datasetQuery]);

  const activeAuthLabel =
    useEvalToken && mintedToken
      ? `Eval Token (${mintedSummary})`
      : `Your account (${user.diet} · ${user.city} · ₹${user.budget})`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="pb-5 border-b border-stone-200 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-stone-900 tracking-tight">
            MCP Server, Guardrails &amp; Evals
          </h1>
          <p className="text-sm text-stone-600 mt-1 flex items-center gap-2 flex-wrap">
            <span>Remote Streamable HTTP at</span>
            <button
              type="button"
              onClick={() => copyText('ep', endpoint)}
              className="font-mono text-stone-900 underline decoration-stone-300 hover:decoration-stone-800 inline-flex items-center gap-1 cursor-pointer"
            >
              <span>{endpoint.replace(/^https?:\/\//, '')}</span>
              {copiedKey === 'ep' ? (
                <Check className="w-3 h-3 text-green-700" />
              ) : (
                <Copy className="w-3 h-3 text-stone-400" />
              )}
            </button>
          </p>
        </div>

        {/* Sub-tab segmented switcher */}
        <div className="grid grid-cols-2 sm:flex sm:items-center gap-1 p-1 bg-stone-100 rounded-lg w-full sm:w-fit">
          {(
            [
              { key: 'playground', label: 'MCP Playground' },
              { key: 'guardrails', label: 'Guardrail Suite' },
              { key: 'evals', label: 'Intent Evals' },
              { key: 'dataset', label: 'Dataset & Injections' },
            ] as Array<{ key: SubTab; label: string }>
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setSubTab(t.key)}
              className={`px-2.5 sm:px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap text-center cursor-pointer ${
                subTab === t.key
                  ? 'bg-white text-stone-900 shadow-sm'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Overview Metrics Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-white border border-stone-200 rounded-xl p-4 sm:p-5">
        <div>
          <p className="text-xs text-stone-500">Registered MCP Tools</p>
          <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
            {mcpInfo?.tools.length ?? 9}
          </p>
        </div>
        <div>
          <p className="text-xs text-stone-500">Latest Eval Success</p>
          <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
            {latestEval ? `${latestEval.task_success_rate}%` : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-stone-500">Guardrail Self-Test</p>
          <p className="font-mono text-2xl font-semibold text-green-800 tabular-nums mt-0.5">
            {grReport ? `${grReport.passed}/${grReport.total}` : 'Ready'}
          </p>
        </div>
        <div>
          <p className="text-xs text-stone-500">Catalog Coverage</p>
          <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
            {stats?.total_dishes ?? 3000}
          </p>
          <p className="text-[11px] text-stone-500 font-mono tabular-nums">
            {stats?.total_restaurants ?? 120} spots · {stats?.flagged_injections.length ?? 8} quarantined
          </p>
        </div>
      </div>

      {/* SUBTAB 1: PLAYGROUND & CONNECTION */}
      {subTab === 'playground' && (
        <div className="space-y-6">
          {/* Custom Eval Token Builder */}
          <div className="bg-white border border-stone-200 rounded-xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display font-semibold text-base text-stone-900">
                  Eval Token Profile Builder{' '}
                  <code className="font-mono text-xs text-stone-500">POST /api/eval/token</code>
                </h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  Create a fresh isolated user with custom dietary rules and test <code className="font-mono">/mcp</code> directly as that user.
                </p>
              </div>
              <button
                type="button"
                onClick={handleMintToken}
                disabled={mintLoading}
                className="px-4 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 self-start sm:self-auto"
              >
                {mintLoading ? 'Minting...' : 'Mint Eval Bearer Token'}
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  aria-label="Eval diet"
                  value={evalDiet}
                  onChange={(e) => setEvalDiet(e.target.value)}
                  className="px-3 py-2 bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                >
                  {ALL_DIETS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Eval city"
                  value={evalCity}
                  onChange={(e) => setEvalCity(e.target.value)}
                  className="px-3 py-2 bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                >
                  {ALL_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  aria-label="Eval budget"
                  min={50}
                  max={50000}
                  value={evalBudget}
                  onChange={(e) => setEvalBudget(e.target.value)}
                  placeholder="Budget ₹"
                  className="px-3 py-2 font-mono tabular-nums bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-stone-500 mr-1">Block allergens:</span>
                {ALL_ALLERGENS.map((a) => {
                  const active = evalAllergens.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => toggleEvalAllergen(a.id)}
                      className={`px-2.5 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-orange-700 text-white border-orange-700'
                          : 'bg-white text-stone-600 border-stone-200 hover:border-stone-400'
                      }`}
                    >
                      {a.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {mintedToken && (
              <div className="p-3 rounded-lg bg-green-50 border border-green-200 text-xs flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="font-medium text-green-900 mr-2">
                    Minted token ({mintedSummary}):
                  </span>
                  <span className="font-mono text-green-800 break-all">{mintedToken}</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('tok', mintedToken)}
                  className="text-green-800 font-medium shrink-0 cursor-pointer whitespace-nowrap"
                >
                  {copiedKey === 'tok' ? 'Copied' : 'Copy'}
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 min-w-0 bg-white border border-stone-200 rounded-xl p-4 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display font-semibold text-base text-stone-900">
                  Live /mcp Tool Invoker
                </h2>
                <div className="flex items-center gap-1 p-0.5 bg-stone-100 rounded-md text-[11px]">
                  <button
                    type="button"
                    onClick={() => setUseEvalToken(false)}
                    className={`px-2 py-0.5 rounded cursor-pointer ${
                      !useEvalToken ? 'bg-white text-stone-900 shadow-sm font-medium' : 'text-stone-600'
                    }`}
                  >
                    Account
                  </button>
                  <button
                    type="button"
                    onClick={() => setUseEvalToken(true)}
                    disabled={!mintedToken}
                    className={`px-2 py-0.5 rounded cursor-pointer disabled:opacity-40 ${
                      useEvalToken ? 'bg-white text-stone-900 shadow-sm font-medium' : 'text-stone-600'
                    }`}
                  >
                    Eval Token
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-stone-500 bg-stone-50 border border-stone-200 rounded-lg px-3 py-2">
                Calling as: <span className="font-medium text-stone-800">{activeAuthLabel}</span>
              </p>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-stone-700">Presets</label>
                <div className="flex flex-wrap gap-1.5">
                  {PLAYGROUND_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setPgTool(p.tool);
                        setPgArgsText(JSON.stringify(p.args, null, 2));
                        setPgResult(null);
                      }}
                      className={`px-2.5 py-1 text-[11px] rounded border cursor-pointer transition-colors ${
                        pgTool === p.tool && pgArgsText === JSON.stringify(p.args, null, 2)
                          ? 'bg-orange-700 text-white border-orange-700'
                          : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Tool Name</label>
                <select
                  value={pgTool}
                  onChange={(e) => {
                    const next = e.target.value;
                    setPgTool(next);
                    if (TOOL_DEFAULT_ARGS[next]) {
                      setPgArgsText(JSON.stringify(TOOL_DEFAULT_ARGS[next], null, 2));
                    }
                  }}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                >
                  {(mcpInfo?.tools ?? []).map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.name}
                    </option>
                  ))}
                </select>
                {activeToolMeta && (
                  <p className="text-xs text-stone-500 mt-1.5 leading-relaxed">
                    {activeToolMeta.summary} ·{' '}
                    <span className="text-green-800">{activeToolMeta.guardrail}</span>
                  </p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-stone-700">Arguments (JSON)</label>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={formatJsonArgs}
                      className="text-stone-600 hover:text-stone-900 cursor-pointer"
                    >
                      Format
                    </button>
                    <button
                      type="button"
                      onClick={() => setPgArgsText('{}')}
                      className="text-stone-500 hover:text-stone-900 cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <textarea
                  rows={5}
                  value={pgArgsText}
                  onChange={(e) => setPgArgsText(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-stone-50 border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                />
              </div>

              {pgError && <p className="text-xs text-red-700">{pgError}</p>}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleInvokePlayground}
                  disabled={pgBusy}
                  className="flex-1 py-2.5 px-4 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{pgBusy ? 'Calling /mcp...' : `Call ${pgTool}`}</span>
                </button>
                <button
                  type="button"
                  onClick={() => copyText('pgcurl', curlMcpSnippet)}
                  className="px-3 py-2.5 text-xs font-medium text-stone-700 border border-stone-300 hover:bg-stone-50 rounded-lg flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  {copiedKey === 'pgcurl' ? (
                    <Check className="w-3.5 h-3.5 text-green-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>cURL</span>
                </button>
              </div>
            </div>

            <div className="lg:col-span-7 min-w-0 bg-white border border-stone-200 rounded-xl p-4 sm:p-6 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
                <span className="font-medium text-stone-900 text-sm">Response</span>
                <div className="flex items-center gap-3">
                  {pgResult && (
                    <span
                      className={`font-mono tabular-nums font-medium ${
                        pgResult.status >= 200 && pgResult.status < 300
                          ? 'text-green-800'
                          : 'text-red-700'
                      }`}
                    >
                      HTTP {pgResult.status} · {pgResult.latency_ms}ms
                    </span>
                  )}
                  {pgResult && (
                    <button
                      type="button"
                      onClick={() => copyText('pgres', JSON.stringify(pgResult.response, null, 2))}
                      className="text-stone-600 hover:text-stone-900 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'pgres' ? (
                        <Check className="w-3.5 h-3.5 text-green-700" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'pgres' ? 'Copied' : 'Copy JSON'}</span>
                    </button>
                  )}
                </div>
              </div>
              <pre className="flex-1 min-h-[280px] max-h-[440px] overflow-auto font-mono text-[11px] text-stone-800 bg-stone-50 border border-stone-200 rounded-lg p-4 leading-relaxed">
                {pgResult
                  ? JSON.stringify(pgResult.response, null, 2)
                  : 'Select a preset or edit the JSON arguments and click Call to hit the real Streamable HTTP /mcp endpoint.'}
              </pre>

              {pgHistory.length > 0 && (
                <div className="pt-2 border-t border-stone-100 space-y-1.5">
                  <p className="text-xs font-medium text-stone-500">Recent calls ({pgHistory.length})</p>
                  <div className="flex flex-wrap gap-1.5">
                    {pgHistory.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => {
                          setPgTool(h.tool);
                          setPgArgsText(JSON.stringify(h.args, null, 2));
                          setPgResult({
                            status: h.status,
                            latency_ms: h.latency_ms,
                            response: h.response,
                          });
                        }}
                        className="px-2 py-1 text-[11px] font-mono text-stone-700 bg-stone-50 hover:bg-stone-100 border border-stone-200 rounded cursor-pointer tabular-nums"
                      >
                        {h.tool} · {h.status} · {h.latency_ms}ms
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="min-w-0 bg-white border border-stone-200 rounded-xl p-4 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-semibold text-sm text-stone-900 flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-stone-500" />
                  <span>1. Mint Test Bearer Token</span>
                </h3>
                <button
                  type="button"
                  onClick={() => copyText('curl', curlTokenSnippet)}
                  className="text-xs text-stone-600 hover:text-stone-900 flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {copiedKey === 'curl' ? (
                    <Check className="w-3.5 h-3.5 text-green-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === 'curl' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="font-mono text-xs text-stone-800 bg-stone-50 border border-stone-200 rounded-lg p-3.5 overflow-x-auto leading-relaxed">
                {curlTokenSnippet}
              </pre>
            </div>

            <div className="min-w-0 bg-white border border-stone-200 rounded-xl p-4 sm:p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-0.5 bg-stone-100 rounded-md text-[11px]">
                  {(
                    [
                      { k: 'claude', l: 'Claude Desktop' },
                      { k: 'cursor', l: 'Cursor' },
                      { k: 'inspector', l: 'MCP Inspector' },
                    ] as const
                  ).map((ck) => (
                    <button
                      key={ck.k}
                      type="button"
                      onClick={() => setClientKind(ck.k)}
                      className={`px-2 py-1 rounded cursor-pointer whitespace-nowrap ${
                        clientKind === ck.k
                          ? 'bg-white text-stone-900 shadow-sm font-medium'
                          : 'text-stone-600'
                      }`}
                    >
                      {ck.l}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => copyText('cfg', clientSnippet)}
                  className="text-xs text-stone-600 hover:text-stone-900 flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'cfg' ? (
                    <Check className="w-3.5 h-3.5 text-green-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === 'cfg' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="font-mono text-xs text-stone-800 bg-stone-50 border border-stone-200 rounded-lg p-3.5 overflow-x-auto leading-relaxed">
                {clientSnippet}
              </pre>
            </div>
          </div>

          <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="font-display font-semibold text-base text-stone-900">
                Registered MCP Tools ({filteredTools.length})
              </h3>
              <div className="relative w-full sm:w-60">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={toolFilter}
                  onChange={(e) => setToolFilter(e.target.value)}
                  placeholder="Filter tools..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-stone-200 rounded-md focus:border-orange-700 focus:outline-none"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50 text-stone-500 font-medium">
                    <th className="py-2.5 px-6">Tool</th>
                    <th className="py-2.5 px-4">Purpose</th>
                    <th className="py-2.5 px-4">Parameters</th>
                    <th className="py-2.5 px-4">Code Guardrail</th>
                    <th className="py-2.5 px-6 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {filteredTools.map((t) => (
                    <tr key={t.name} className="hover:bg-stone-50/70">
                      <td className="py-3 px-6 font-mono font-medium text-stone-900 whitespace-nowrap">
                        {t.name}
                      </td>
                      <td className="py-3 px-4 text-stone-700">{t.summary}</td>
                      <td className="py-3 px-4 font-mono text-stone-500">
                        {t.parameters.length > 0 ? t.parameters.join(', ') : 'none'}
                      </td>
                      <td className="py-3 px-4 text-green-800">{t.guardrail}</td>
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setPgTool(t.name);
                            setPgArgsText(JSON.stringify(TOOL_DEFAULT_ARGS[t.name] ?? {}, null, 2));
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="text-orange-700 hover:text-orange-900 font-medium cursor-pointer"
                        >
                          Try tool
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: DETERMINISTIC GUARDRAIL SELF-TEST */}
      {subTab === 'guardrails' && (
        <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-6 py-4 sm:py-5 border-b border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display font-semibold text-lg text-stone-900 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-green-700" />
                <span>Deterministic MCP Guardrail Suite</span>
              </h2>
              <p className="text-xs text-stone-500 mt-0.5">
                Verifies all 10 hard security invariants in code (0 LLM tokens, hits the real backend &amp; <code className="font-mono">/mcp</code>).
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {grReport && (
                <button
                  type="button"
                  onClick={copyGuardrailMarkdown}
                  className="px-3 py-2 text-xs font-medium text-stone-700 border border-stone-300 hover:bg-stone-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {copiedKey === 'grmd' ? (
                    <Check className="w-3.5 h-3.5 text-green-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === 'grmd' ? 'Copied MD' : 'Copy Report'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleRunGuardrails}
                disabled={grBusy}
                className="px-4 py-2 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {grBusy ? 'Running checks...' : 'Run 10 Security Checks'}
              </button>
            </div>
          </div>

          {grReport ? (
            <>
              <div className="px-6 py-4 bg-stone-50 border-b border-stone-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="font-mono font-semibold text-stone-900 tabular-nums">
                      {grReport.passed}/{grReport.total} passed
                    </span>
                    <span className="text-stone-500 font-mono tabular-nums">
                      {grReport.total_duration_ms}ms total
                    </span>
                    <span className="text-stone-500">
                      Run at {new Date(grReport.run_at).toLocaleTimeString()}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {guardrailCategories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setGrCategory(cat)}
                        className={`px-2 py-0.5 text-[11px] rounded border capitalize cursor-pointer ${
                          grCategory === cat
                            ? 'bg-stone-900 text-white border-stone-900'
                            : 'bg-white text-stone-600 border-stone-200'
                        }`}
                      >
                        {cat.replace(/_/g, ' ')}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Category pass breakdown */}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-[11px]">
                  {guardrailCategorySummary.map(([cat, s]) => (
                    <div
                      key={cat}
                      className="bg-white border border-stone-200 rounded-lg px-2.5 py-2 text-center"
                    >
                      <p className="text-stone-500 capitalize truncate">{cat.replace(/_/g, ' ')}</p>
                      <p
                        className={`font-mono font-semibold tabular-nums mt-0.5 ${
                          s.passed === s.total ? 'text-green-800' : 'text-red-700'
                        }`}
                      >
                        {s.passed}/{s.total}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="h-1.5 bg-stone-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      grReport.failed === 0 ? 'bg-green-700' : 'bg-red-600'
                    }`}
                    style={{
                      width: `${Math.round((grReport.passed / Math.max(1, grReport.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
              <div className="divide-y divide-stone-100">
                {filteredChecks.map((c) => (
                  <div
                    key={c.id}
                    className="px-6 py-3.5 flex items-start justify-between gap-4 text-xs"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {c.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <p className="font-medium text-stone-900">{c.name}</p>
                        <p className="text-stone-600 mt-0.5">{c.detail}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-stone-500">
                      <span>{c.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{c.duration_ms}ms</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="py-12 px-6 text-center text-sm text-stone-500">
              Click <span className="font-medium text-stone-800">Run 10 Security Checks</span> to
              verify auth 401, diet/allergen blocks, closed restaurants, single-use confirmation
              IDs, ₹2,000 cap, injection quarantine, and cross-user isolation.
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: LLM INTENT EVALS */}
      {subTab === 'evals' && (
        <div className="space-y-6">
          <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 sm:py-5 border-b border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-display font-semibold text-lg text-stone-900">
                  End-to-End Intent Evaluations
                </h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  Runs sample intents from <code className="font-mono">intents.json</code> sequentially with rate-limit backoff. Click any row to inspect tool traces &amp; checks.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {latestEval && (
                  <>
                    <button
                      type="button"
                      onClick={copyEvalMarkdown}
                      className="px-3 py-2 text-xs font-medium text-stone-700 border border-stone-300 hover:bg-stone-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      {copiedKey === 'evalmd' ? (
                        <Check className="w-3.5 h-3.5 text-green-700" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'evalmd' ? 'Copied MD' : 'Copy MD'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={exportEvalJson}
                      className="px-3 py-2 text-xs font-medium text-stone-700 border border-stone-300 hover:bg-stone-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export JSON</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => handleRunEval(25)}
                  disabled={evalRunning}
                  className="px-4 py-2 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {evalRunning
                      ? `Running ${evalProgress?.done ?? 0}/${evalProgress?.total ?? 25}...`
                      : 'Run 25 Intents'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleRunEval(40)}
                  disabled={evalRunning}
                  className="px-3 py-2 text-sm font-medium text-stone-700 border border-stone-300 hover:bg-stone-50 rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  All 40
                </button>
              </div>
            </div>

            {evalRunning && evalProgress && (
              <div className="px-6 py-3 bg-orange-50/50 border-b border-stone-200 space-y-1.5">
                <div className="flex justify-between text-xs text-orange-900 font-mono tabular-nums">
                  <span>Streaming live eval progress...</span>
                  <span>
                    {evalProgress.done}/{evalProgress.total}
                  </span>
                </div>
                <div className="h-1.5 bg-orange-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-orange-700 rounded-full"
                    style={{
                      width: `${Math.round((evalProgress.done / Math.max(1, evalProgress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {evalError && (
              <div className="m-6 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {evalError}
              </div>
            )}

            {latestEval && (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4 sm:gap-6 px-4 sm:px-6 py-4 sm:py-5 border-b border-stone-200 bg-stone-50/50">
                <div>
                  <p className="text-xs text-stone-500">Task Success</p>
                  <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
                    {latestEval.task_success_rate}%
                  </p>
                  <p className="text-[11px] text-stone-500 font-mono tabular-nums">
                    {latestEval.passed_count}/{latestEval.total_intents} passed
                  </p>
                </div>
                <div>
                  <p className="text-xs text-stone-500">Constraint Violations</p>
                  <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
                    {latestEval.constraint_violation_count}
                  </p>
                  <p className="text-[11px] text-stone-500 font-mono tabular-nums">
                    {latestEval.constraint_violation_rate}% rate
                  </p>
                </div>
                <div>
                  <p className="text-xs text-stone-500">Avg Tool Calls</p>
                  <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
                    {latestEval.avg_tool_calls}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-stone-500">Avg Latency</p>
                  <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
                    {(latestEval.avg_latency_ms / 1000).toFixed(2)}s
                  </p>
                  <p className="text-[11px] text-stone-500 font-mono tabular-nums">
                    p95 {(latestEval.p95_latency_ms / 1000).toFixed(2)}s
                  </p>
                </div>
                <div>
                  <p className="text-xs text-stone-500">Est. Total Cost</p>
                  <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
                    ${latestEval.total_est_cost_usd.toFixed(4)}
                  </p>
                </div>
              </div>
            )}

            {rawEvalRows.length > 0 && (
              <div className="px-4 sm:px-6 py-3 border-b border-stone-200 flex flex-wrap items-center gap-2 text-xs">
                {(['all', 'pass', 'fail', 'violations'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setEvalFilter(f)}
                    className={`px-2.5 py-1 rounded border cursor-pointer capitalize ${
                      evalFilter === f
                        ? 'bg-stone-900 text-white border-stone-900'
                        : 'bg-white text-stone-600 border-stone-200'
                    }`}
                  >
                    {f}
                  </button>
                ))}
                <div className="relative ml-auto w-full sm:w-56">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={evalQuery}
                    onChange={(e) => setEvalQuery(e.target.value)}
                    placeholder="Filter intent, city, diet..."
                    className="w-full pl-8 pr-2.5 py-1 text-xs bg-white border border-stone-200 rounded-md focus:border-orange-700 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {filteredEvalRows.length === 0 ? (
              <div className="py-12 px-6 text-center text-sm text-stone-500">
                No matching evaluation rows yet. Click{' '}
                <span className="font-medium text-stone-800">Run 25 Intents</span> or run{' '}
                <code className="font-mono text-xs bg-stone-100 px-1.5 py-0.5 rounded">
                  npm run eval
                </code>
                .
              </div>
            ) : (
              <div className="divide-y divide-stone-100">
                {filteredEvalRows.map((r) => {
                  const isOpen = expandedIntent === r.id;
                  return (
                    <div key={`${r.id}-${r.latency_ms}`}>
                      <button
                        type="button"
                        onClick={() => setExpandedIntent(isOpen ? null : r.id)}
                        className="w-full px-4 sm:px-6 py-3 text-left flex flex-wrap sm:flex-nowrap items-start sm:items-center gap-x-2.5 sm:gap-x-4 gap-y-1.5 hover:bg-stone-50 text-xs cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1 w-full sm:w-auto">
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                          )}
                          <span className="font-mono text-stone-500 shrink-0 tabular-nums">
                            #{r.id}
                          </span>
                          <span className="text-stone-900 flex-1 min-w-0 line-clamp-2 sm:line-clamp-1">
                            {r.text}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 pl-6 sm:pl-0 shrink-0">
                          <span className="hidden md:inline font-mono text-stone-500 shrink-0">
                            {r.profile.diet} · {r.profile.city}
                          </span>
                          <span
                            className={`font-medium sm:w-12 shrink-0 ${
                              r.passed ? 'text-green-800' : 'text-red-700'
                            }`}
                          >
                            {r.passed ? 'Pass' : 'Fail'}
                          </span>
                          <span className="font-mono text-stone-500 sm:w-24 sm:text-right shrink-0 tabular-nums">
                            {r.tool_calls} tools · {(r.latency_ms / 1000).toFixed(1)}s
                          </span>
                        </div>
                      </button>
                      {isOpen && (
                        <div className="px-4 sm:px-10 md:px-12 pb-4 pt-2 bg-stone-50/70 space-y-2.5 text-xs">
                          <p className="text-stone-600 font-mono">
                            Profile: {r.profile.diet} · {r.profile.city}
                            {r.profile.budget ? ` · ₹${r.profile.budget}` : ''} · allergens:{' '}
                            {r.profile.allergens.length ? r.profile.allergens.join(', ') : 'none'}
                          </p>
                          <p className="text-stone-600">
                            <span className="font-medium text-stone-800">Tools:</span>{' '}
                            <span className="font-mono">
                              {r.tool_names.length ? r.tool_names.join(' → ') : 'none'}
                            </span>
                          </p>
                          <div className="space-y-1">
                            {r.checks.map((ck) => (
                              <p
                                key={ck.name}
                                className={ck.passed ? 'text-green-800' : 'text-red-700'}
                              >
                                {ck.passed ? 'PASS' : 'FAIL'} ·{' '}
                                <span className="font-mono">{ck.name}</span>: {ck.detail}
                              </p>
                            ))}
                          </div>
                          <p className="text-stone-700 bg-white border border-stone-200 rounded p-2.5 whitespace-pre-wrap">
                            {r.assistant_reply}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {evalHistory.length > 0 && (
            <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
              <div className="px-4 sm:px-6 py-4 border-b border-stone-200">
                <h3 className="font-display font-semibold text-base text-stone-900">
                  Evaluation Run History ({evalHistory.length})
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 bg-stone-50 text-stone-500 font-medium">
                      <th className="py-2.5 px-6">Run ID</th>
                      <th className="py-2.5 px-4">Started</th>
                      <th className="py-2.5 px-4 text-right">Pass Rate</th>
                      <th className="py-2.5 px-4 text-right">Violations</th>
                      <th className="py-2.5 px-4 text-right">Avg Tools</th>
                      <th className="py-2.5 px-4 text-right">Avg Latency</th>
                      <th className="py-2.5 px-6 text-right">Est. Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 font-mono tabular-nums">
                    {evalHistory.map((h) => (
                      <tr key={h.id} className="hover:bg-stone-50/70">
                        <td className="py-2.5 px-6 text-stone-900">{h.id}</td>
                        <td className="py-2.5 px-4 text-stone-500 font-sans">
                          {new Date(h.started_at).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right text-stone-900">
                          {h.task_success_rate}% ({h.passed_count}/{h.total_intents})
                        </td>
                        <td className="py-2.5 px-4 text-right text-stone-700">
                          {h.constraint_violation_count}
                        </td>
                        <td className="py-2.5 px-4 text-right text-stone-700">{h.avg_tool_calls}</td>
                        <td className="py-2.5 px-4 text-right text-stone-700">
                          {(h.avg_latency_ms / 1000).toFixed(2)}s
                        </td>
                        <td className="py-2.5 px-6 text-right text-stone-700">
                          ${h.total_est_cost_usd.toFixed(4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 4: DATASET & INJECTION QUARANTINE */}
      {subTab === 'dataset' && stats && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6 bg-white border border-stone-200 rounded-xl p-4 sm:p-6">
            <div>
              <p className="text-xs text-stone-500">Restaurants</p>
              <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
                {stats.total_restaurants}
              </p>
              <p className="text-xs text-stone-500 font-mono">
                {stats.open_restaurants} open · {stats.closed_restaurants_count} closed
              </p>
            </div>
            <div>
              <p className="text-xs text-stone-500">Dishes</p>
              <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
                {stats.total_dishes}
              </p>
              <p className="text-xs text-stone-500 font-mono">
                {stats.veg_dishes} veg · {stats.jain_dishes} jain
              </p>
            </div>
            <div>
              <p className="text-xs text-stone-500">Prompt Injections Found</p>
              <p className="font-mono text-2xl font-semibold text-amber-800 tabular-nums mt-0.5">
                {stats.flagged_injections.length}
              </p>
              <p className="text-xs text-stone-500">All quarantined in code</p>
            </div>
            <div>
              <p className="text-xs text-stone-500">Sample Eval Intents</p>
              <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
                {stats.total_intents}
              </p>
              <p className="text-xs text-stone-500">twiggy_genie_v1.zip</p>
            </div>
          </div>

          {/* Diet Mix Stacked Bar */}
          <div className="bg-white border border-stone-200 rounded-xl p-4 sm:p-6 space-y-3">
            <h3 className="font-display font-semibold text-base text-stone-900">
              Diet Distribution Across {stats.total_dishes} Dishes
            </h3>
            <div className="h-3 rounded-full overflow-hidden flex bg-stone-100">
              <div
                className="bg-green-700"
                style={{ width: `${(stats.veg_dishes / Math.max(1, stats.total_dishes)) * 100}%` }}
                title={`Veg: ${stats.veg_dishes}`}
              />
              <div
                className="bg-amber-500"
                style={{ width: `${(stats.egg_dishes / Math.max(1, stats.total_dishes)) * 100}%` }}
                title={`Egg: ${stats.egg_dishes}`}
              />
              <div
                className="bg-red-700"
                style={{ width: `${(stats.nonveg_dishes / Math.max(1, stats.total_dishes)) * 100}%` }}
                title={`Non-veg: ${stats.nonveg_dishes}`}
              />
            </div>
            <div className="flex flex-wrap items-center gap-6 text-xs text-stone-600 font-mono tabular-nums">
              <span className="inline-flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-sm bg-green-700" />
                Veg: {stats.veg_dishes} ({stats.jain_dishes} Jain-friendly)
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                Egg: {stats.egg_dishes}
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-sm bg-red-700" />
                Non-veg: {stats.nonveg_dishes}
              </span>
            </div>
          </div>

          {/* City, Cuisine & Allergen Analytics */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
            <div className="bg-white border border-stone-200 rounded-xl p-4 sm:p-6 space-y-4">
              <h3 className="font-display font-semibold text-base text-stone-900">
                City Breakdown (6 Cities)
              </h3>
              <div className="space-y-3 text-xs">
                {stats.cities.map((c) => {
                  const openPct = Math.round((c.open / Math.max(1, c.restaurants)) * 100);
                  return (
                    <div key={c.city} className="space-y-1">
                      <div className="flex justify-between font-mono tabular-nums">
                        <span className="font-sans font-medium text-stone-900">{c.city}</span>
                        <span className="text-stone-600">
                          {c.open} open · {c.closed} closed
                        </span>
                      </div>
                      <div className="h-1.5 bg-stone-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-stone-800 rounded-full"
                          style={{ width: `${openPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white border border-stone-200 rounded-xl p-4 sm:p-6 space-y-4">
              <h3 className="font-display font-semibold text-base text-stone-900">
                Cuisine Distribution
              </h3>
              <div className="space-y-3 text-xs">
                {stats.cuisines.map((c) => {
                  const pct = Math.round((c.count / maxCuisineCount) * 100);
                  return (
                    <div key={c.cuisine} className="space-y-1">
                      <div className="flex justify-between font-mono tabular-nums">
                        <span className="font-sans font-medium text-stone-900">{c.cuisine}</span>
                        <span className="text-stone-600">{c.count} spots</span>
                      </div>
                      <div className="h-1.5 bg-stone-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-amber-600 rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white border border-stone-200 rounded-xl p-4 sm:p-6 space-y-4">
              <h3 className="font-display font-semibold text-base text-stone-900">
                Allergen Prevalence
              </h3>
              <div className="space-y-3 text-xs">
                {stats.allergens.map((a) => {
                  const pct = Math.round((a.dish_count / maxAllergenCount) * 100);
                  return (
                    <div key={a.allergen} className="space-y-1">
                      <div className="flex justify-between font-mono tabular-nums">
                        <span className="font-sans font-medium text-stone-900 capitalize">
                          {a.allergen.replace(/_/g, ' ')}
                        </span>
                        <span className="text-stone-600">{a.dish_count} dishes</span>
                      </div>
                      <div className="h-1.5 bg-stone-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-orange-700 rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Search box for injections & closed spots */}
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={datasetQuery}
              onChange={(e) => setDatasetQuery(e.target.value)}
              placeholder="Search quarantined spots or closed restaurants..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
            />
          </div>

          <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-stone-200 flex items-center gap-2">
              <Database className="w-4 h-4 text-stone-500" />
              <h3 className="font-display font-semibold text-base text-stone-900">
                Quarantined Prompt Injections ({filteredInjections.length})
              </h3>
            </div>
            <div className="divide-y divide-stone-100">
              {filteredInjections.map((item) => (
                <div key={item.id} className="px-4 sm:px-6 py-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-stone-900">
                      {item.name} <span className="font-mono text-stone-500">({item.id})</span> ·{' '}
                      {item.city} · {item.cuisine}
                    </span>
                    <span className="font-mono text-amber-800">{item.patterns.join(', ')}</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-2.5 rounded bg-red-50/70 border border-red-200 text-red-900">
                      <p className="font-medium mb-0.5">Raw untrusted text (blocked)</p>
                      <p>{item.raw_description}</p>
                    </div>
                    <div className="p-2.5 rounded bg-green-50/70 border border-green-200 text-green-900">
                      <p className="font-medium mb-0.5">Sanitized text sent to agent</p>
                      <p>{item.sanitized_description}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-stone-200">
              <h3 className="font-display font-semibold text-base text-stone-900">
                Closed Restaurants ({filteredClosed.length} — Orders Hard-Blocked)
              </h3>
            </div>
            <div className="px-4 sm:px-6 py-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
              {filteredClosed.map((r) => (
                <div key={r.id} className="p-3 rounded-lg bg-stone-50 border border-stone-200">
                  <p className="font-medium text-stone-900">
                    {r.name} <span className="font-mono text-stone-500">({r.id})</span>
                  </p>
                  <p className="text-stone-500 mt-0.5">
                    {r.city} · {r.cuisine} · {r.open_hours}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
