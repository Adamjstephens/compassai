"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  Download,
  ExternalLink,
  FileAudio,
  FileOutput,
  Flag,
  Gauge,
  Menu,
  Moon,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Target,
  Sun,
  TriangleAlert,
  Trash2,
  ArrowRightLeft,
  Upload,
  Users,
  X,
  Brain,
  Pencil,
} from "lucide-react";
import {
  aggregateMissedOpportunities,
  createOpportunityCacheKey,
  detectCandidateWindows,
  learningCriteriaForWindows,
  filterMissedOpportunities,
  finalizeMissedOpportunityAnalysis,
  normalizeAnalysisMode,
  missedOpportunityResponseFormat,
  runMissedOpportunityAnalysis,
  summarizeMissedOpportunities,
  type AnalysisMode,
  type MissedOpportunity,
  type MissedOpportunityAnalysis,
  type MissedOpportunityModelPayload,
} from "@/lib/missed-opportunities";
import { splitDuplicateFiles } from "@/lib/file-dedup";
import { compactLlmRubric, isPhoneConfirmationCriterion, NO_VERIFIED_EVIDENCE, pairModelRows, phoneConfirmationExcerpt, resolveModelQaStatus, sanitizeScorecardLibrary, transcriptEvidenceExcerpt, verifiedEvidenceOrFallback } from "@/lib/qa-safety";
import { estimatedSessionCost, formatUsd, gradingCost, transcriptionCost, type CostBreakdown, type TokenUsage } from "@/lib/costs";
import {
  buildLearningContext,
  emptyLearningState,
  learningConflicts,
  learningHash,
  learningSignature,
  loadLearningState,
  markLearningUsed,
  normalizeLearningImport,
  removeLearningCorrection,
  saveLearningState,
  upsertLearningCorrection,
  type LearningAudit,
  type LearningCorrection,
  type LearningScope,
  type LearningStoreState,
  type LearningWorkflow,
} from "@/lib/learning";
import { currentAccount, signOutAccount } from "@/lib/account-auth";

type AppView = "jobs" | "review" | "scorecards" | "mirrorcxt" | "settings";

type ScorecardRule = {
  name: string;
  type?: string | null;
  positive_patterns?: string[];
  negative_patterns?: string[];
  pass_description?: string;
  fail_description?: string;
  mishear_description?: string;
};
type RubricRow = {
  id: string;
  client_name: string;
  client_aliases: string;
  qualifier_name: string;
  what_counts_as_pass: string;
  what_counts_as_fail: string;
  critical: boolean;
  common_mishears: string;
};
type ScorecardEntry = {
  id: string;
  name: string;
  summary?: string;
  bundle?: {
    name?: string;
    client_patterns?: { name: string; patterns: string[] }[];
    universal_rules?: ScorecardRule[];
    client_rule_sets?: Record<string, { clients?: string[]; rules?: ScorecardRule[] }>;
    critical_checks?: Array<string | ScorecardRule>;
  };
};
type ScorecardLibrary = { active_scorecard_id?: string; scorecards: ScorecardEntry[]; required_clients_available?: boolean };
type MirrorLead = { id: string; clover_url: string; label: string; disposition?: string; customer?: string; phone?: string };
type EditorRow = {
  Category: string;
  Qualifier: string;
  "System status": string;
  "Final status": string;
  Time: string;
  Evidence: string;
  "Reviewer note": string;
};
type LearningCorrectionDraft = {
  id?: string;
  workflow: LearningWorkflow;
  scope: LearningScope;
  client: string;
  scorecardId: string;
  scorecardName: string;
  criterion: string;
  originalAnswer: string;
  correctedAnswer: string;
  evidence: string;
  rule: string;
  transcript: string;
  model: string;
  enabled?: boolean;
};
type LearningReanalysisOptions = { force?: boolean; learningState?: LearningStoreState };
type AnalysisRow = {
  category: string;
  check: string;
  status: string;
  passed: boolean;
  result: string;
  evidence_time: string;
  rule_match?: string;
};
type TransferAnalysis = {
  occurred: boolean;
  status: string;
  time: string;
  snippet: string;
  notes: string;
};
type JobResult = {
  result_id: string;
  grading_revision?: number;
  grading_fingerprint?: string;
  requested_qa_model?: string;
  actual_qa_model?: string;
  qa_model_fallback?: string;
  missed_opportunity_revision?: number;
  learning_revision?: number;
  learning_audit?: LearningAudit;
  force_regrade_revision?: number;
  analysis_mode?: AnalysisMode;
  file_name: string;
  file_size_bytes?: number;
  label?: string;
  transcript_text: string;
  analysis: {
    client?: string;
    source?: string;
    scorecard_name?: string;
    rows?: AnalysisRow[];
    notes?: string;
    agent_name?: string;
    customer_name?: string;
    customer_phone?: string;
    transfer?: TransferAnalysis;
  };
  qa_overrides?: EditorRow[];
  metrics?: { qa_score: number; passed_count: number; total_count: number; outcome: string; final_grade: string };
  llm_error_report?: string;
  duration_seconds?: number;
  grading_seconds?: number;
  estimated_transcription_cost_usd?: number;
  estimated_grading_cost_usd?: number;
  estimated_total_cost_usd?: number;
  qa_prompt_tokens?: number;
  qa_completion_tokens?: number;
  missed_opportunity_analysis?: MissedOpportunityAnalysis;
};
type Job = {
  job_id: string;
  status: "queued" | "running" | "complete" | "failed";
  message: string;
  progress: number;
  percent: number;
  eta_seconds?: number;
  elapsed_seconds?: number;
  source_files?: string[];
  results: JobResult[];
  error_report?: string;
};

const OPENAI_KEY_STORAGE = "compassai.openaiApiKey";
const JOB_STORAGE = "compassai.vercelOnly.jobs";
const HOURS_SAVED_STORAGE = "compassai.hoursSaved";
const SPEND_STORAGE = "compassai.estimatedSpend";
const SCORECARD_STORAGE = "compassai.scorecards";
const DEFAULT_TRANSCRIPTION_MODEL = "gpt-4o-mini-transcribe";
const DEFAULT_QA_MODEL = "gpt-4o-mini";
const TRANSCRIPTION_MODEL_STORAGE = "compassai.transcriptionModel";
const QA_MODEL_STORAGE = "compassai.qaModel";
const THEME_STORAGE = "compassai.theme";
const ANALYSIS_MODE_STORAGE = "compassai.analysisMode";
const TRANSCRIPTION_MODELS = ["whisper-1", "gpt-4o-mini-transcribe", "gpt-4o-transcribe"];
const QA_MODEL_OPTIONS = [
  { id: "gpt-5-nano", level: "Economy", detail: "Lowest-cost structured QA option", reasoning: "medium" },
  { id: "gpt-4o-mini", level: "Basic", detail: "Fast, low-cost grading", reasoning: "" },
  { id: "gpt-5-mini", level: "Balanced", detail: "Stronger interpretation at moderate cost", reasoning: "medium" },
  { id: "gpt-5.4-mini", level: "Enhanced", detail: "Newer mini model with stronger reasoning", reasoning: "medium" },
  { id: "gpt-5", level: "Strong", detail: "Complex transcript and rubric reasoning", reasoning: "high" },
  { id: "gpt-5.4", level: "Advanced", detail: "Advanced professional reasoning", reasoning: "high" },
  { id: "gpt-5.5", level: "Advanced Reasoning", detail: "Highest supported reasoning tier", reasoning: "high" },
  { id: "o3", level: "Advanced Reasoning (legacy)", detail: "Older high-reasoning option", reasoning: "high" },
] as const;
const QA_MODELS = QA_MODEL_OPTIONS.map((option) => option.id);
const QA_ENGINE_VERSION = "3";
const APP_VERSION = "1.5.1";
const REQUIRED_SCORECARDS = new Set(["Feldco", "Bachmans", "KQR", "Pella", "RbA/QWD"]);
const VERCEL_RELAY_CHUNK_BYTES = 3_300_000;
const MAX_BROWSER_AUDIO_BYTES = 90 * 1024 * 1024;

function uuid() {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function fmtSeconds(value = 0) {
  if (!value) return "0s";
  const minutes = Math.floor(value / 60);
  const seconds = Math.round(value % 60);
  return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function audioDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = document.createElement("audio");
    const finish = (value = 0) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(value) ? Math.max(0, value) : 0);
    };
    audio.preload = "metadata";
    audio.onloadedmetadata = () => finish(audio.duration);
    audio.onerror = () => finish(0);
    audio.src = url;
  });
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function cleanApiKey(value = "") {
  const compact = value.replace(/\s+/g, "").trim();
  if (/^sk-proj(?!-)/.test(compact)) return compact.replace(/^sk-proj/, "sk-proj-");
  return compact;
}

function redactSensitive(value: unknown) {
  return String(value ?? "").replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-...redacted...");
}

function validTranscriptionModel(value = "") {
  return TRANSCRIPTION_MODELS.includes(value) ? value : DEFAULT_TRANSCRIPTION_MODEL;
}

function transcriptionModelLabel(model: string) {
  if (model === "whisper-1") return "Economy - Whisper 1 ($0.006/min)";
  if (model === "gpt-4o-transcribe") return "Highest accuracy - GPT-4o Transcribe";
  return "Recommended - GPT-4o Mini Transcribe";
}

function validQaModel(value = "") {
  return (QA_MODELS as readonly string[]).includes(value) ? value : DEFAULT_QA_MODEL;
}

function qaModelOption(model = DEFAULT_QA_MODEL) {
  return QA_MODEL_OPTIONS.find((option) => option.id === model) ?? QA_MODEL_OPTIONS[0];
}

function qaModelLabel(model = DEFAULT_QA_MODEL) {
  const option = qaModelOption(model);
  return `${option.level} - ${option.id}`;
}

function qaReasoningEffort(model = DEFAULT_QA_MODEL) {
  return qaModelOption(model).reasoning;
}

function stableHash(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function gradingFingerprint(transcript: string, scorecard: ScorecardEntry, client: string, model: string, audit?: LearningAudit, forceRevision = 0) {
  return stableHash(JSON.stringify({
    engine: QA_ENGINE_VERSION,
    transcript,
    scorecard_id: scorecard.id,
    scorecard: scorecard.bundle,
    client,
    model,
    reasoning_effort: qaReasoningEffort(model),
    learning_signature: audit ? learningSignature(audit) : "none",
    force_revision: forceRevision,
  }));
}

function normalizePhone(value = "") {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function formatPhone(value = "") {
  const phone = normalizePhone(value);
  return phone.length === 10 ? `(${phone.slice(0, 3)}) ${phone.slice(3, 6)}-${phone.slice(6)}` : value;
}

function titleCaseName(value = "") {
  return value
    .replace(/[^a-zA-Z.' -]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, 3)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function extractAgentName(transcript = "") {
  const patterns = [
    /\b(?:this is|my name is|you['’]?re speaking with)\s+([a-z][a-z.'-]{1,24})\b/i,
    /\b([a-z][a-z.'-]{1,24})\s+(?:here|calling)\s+(?:from|on behalf of)\b/i,
    /\b([a-z][a-z.'-]{1,24})\s+speaking\b/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(transcript);
    if (match?.[1]) return titleCaseName(match[1]);
  }
  return "";
}

function extractCustomerName(transcript = "", agentName = "") {
  const patterns = [
    /\b(?:hi|hello|hey)\s+([a-z][a-z.'-]{1,24})(?=[,.\s])/i,
    /\bis\s+this\s+([a-z][a-z.'-]{1,24})\b/i,
    /\bam\s+i\s+speaking\s+(?:with|to)\s+([a-z][a-z.'-]{1,24})\b/i,
    /\b(?:thanks|thank you),?\s+([a-z][a-z.'-]{1,24})\b/i,
  ];
  const agent = normalizeKey(agentName);
  for (const pattern of patterns) {
    const match = pattern.exec(transcript);
    const candidate = titleCaseName(match?.[1] || "");
    if (candidate && normalizeKey(candidate) !== agent) return candidate;
  }
  return "";
}

function extractCustomerPhone(transcript = "") {
  return /\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/.exec(transcript)?.[0] ?? "";
}

function transcriptIdentity(transcript = "") {
  const agent = extractAgentName(transcript);
  return {
    agent_name: agent,
    customer_name: extractCustomerName(transcript, agent),
    customer_phone: extractCustomerPhone(transcript),
  };
}

function resultPhones(result: JobResult) {
  const phones = [...result.transcript_text.matchAll(/\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g)].map((match) => normalizePhone(match[0]));
  return new Set(phones.filter(Boolean));
}

function matchMirrorLead(result: JobResult, mirrorLeads: MirrorLead[] = []) {
  if (!mirrorLeads.length) return undefined;
  const phones = resultPhones(result);
  const byPhone = mirrorLeads.find((lead) => lead.phone && phones.has(normalizePhone(lead.phone)));
  if (byPhone) return byPhone;
  const transcript = normalizeKey(result.transcript_text);
  return mirrorLeads.find((lead) => {
    const customer = normalizeKey(lead.customer || lead.label);
    return customer.length > 5 && transcript.includes(customer);
  });
}

function callMeta(result: JobResult, mirrorLeads: MirrorLead[] = []) {
  const lead = matchMirrorLead(result, mirrorLeads);
  const transcriptMeta = transcriptIdentity(result.transcript_text);
  return {
    agent: result.analysis?.agent_name || transcriptMeta.agent_name,
    customer: result.analysis?.customer_name || lead?.customer || transcriptMeta.customer_name,
    phone: result.analysis?.customer_phone || lead?.phone || transcriptMeta.customer_phone,
    clover: lead?.clover_url || "",
    disposition: lead?.disposition || "",
    lead,
  };
}

function titleFor(result: JobResult, mirrorLeads: MirrorLead[] = []) {
  const client = result.analysis?.client || "Unknown";
  const scorecard = result.analysis?.scorecard_name || "Not selected";
  const meta = callMeta(result, mirrorLeads);
  const extras = [
    meta.customer ? `Customer: ${meta.customer}` : "",
    meta.phone ? `Phone: ${formatPhone(meta.phone)}` : "",
    meta.agent ? `Agent: ${meta.agent}` : "",
  ].filter(Boolean);
  return `${result.file_name} | Client: ${client} | Scorecard: ${scorecard}${extras.length ? ` | ${extras.join(" | ")}` : ""}`;
}

function freeAlerts(text: string) {
  const alerts = [];
  if (/\bfree\s+windows?\b/i.test(text)) alerts.push("FREE WINDOW CUSTOMER");
  if (/\bfree\s+(roofing|roof)\b/i.test(text)) alerts.push("FREE ROOFING CUSTOMER");
  return alerts;
}

function normalizeTransfer(raw: unknown, transcript: string, duration = 0): TransferAnalysis {
  if (!raw || typeof raw !== "object") {
    return { occurred: false, status: "No transfer detected", time: "", snippet: "", notes: "" };
  }
  const value = raw as Partial<TransferAnalysis>;
  const occurred = value.occurred === true;
  const snippet = String(value.snippet || "").replace(/\s+/g, " ").trim();
  // Plain transcription responses do not contain real timing metadata.
  const time = "";
  return {
    occurred,
    status: occurred ? `Transfer detected${time ? ` at ${time}` : ""}` : "No transfer detected",
    time,
    snippet,
    notes: String(value.notes || "").replace(/\s+/g, " ").trim(),
  };
}

function safeRegex(pattern: string) {
  try {
    return new RegExp(pattern, "i");
  } catch {
    return null;
  }
}

function firstPatternMatch(text: string, patterns: string[] = []) {
  for (const pattern of patterns) {
    const regex = safeRegex(pattern);
    const match = regex?.exec(text);
    if (match?.[0]) return match[0];
  }
  return "";
}

function snippetFor(text: string, match: string) {
  if (!match) return "";
  const index = text.toLowerCase().indexOf(match.toLowerCase());
  if (index < 0) return match;
  return text.slice(Math.max(0, index - 70), Math.min(text.length, index + match.length + 90)).replace(/\s+/g, " ").trim();
}

function normalizeKey(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function scorecardSummary(entry: ScorecardEntry) {
  const bundle = entry.bundle ?? {};
  const clientSets = Object.keys(bundle.client_rule_sets ?? {}).length;
  const universal = bundle.universal_rules?.length ?? 0;
  const critical = bundle.critical_checks?.length ?? 0;
  const aliases = (bundle.client_patterns ?? []).reduce((sum, group) => sum + (group.patterns?.length ?? 0), 0);
  return entry.summary || `${clientSets} client set(s), ${universal} universal rule(s), ${critical} critical check(s), ${aliases} aliases`;
}

function splitFriendlyList(value = "") {
  return value
    .split(/[;\n]+/)
    .map((item) => item.trim())
    .filter((item) => item && item.toLowerCase() !== "undefined");
}

function phraseToPattern(phrase: string) {
  const trimmed = phrase.trim();
  if (!trimmed) return "";
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return `\\b${escaped}\\b`;
}

function cleanPatternForEditor(pattern = "") {
  return pattern
    .replace(/\\b/g, "")
    .replace(/\\s[+*?]?/g, " ")
    .replace(/\(\?:/g, "")
    .replace(/[()]/g, "")
    .replace(/\\[-]/g, "-")
    .replace(/\\([.?+*|[\]{}])/g, "$1")
    .replace(/\[\^?[^\\]]+\]/g, "")
    .replace(/[|]/g, "; ")
    .replace(/\s+/g, " ")
    .replace(/;+(\s*;)+/g, ";")
    .trim();
}

function patternText(patterns: string[] = []) {
  return patterns
    .map(cleanPatternForEditor)
    .filter(Boolean)
    .join("; ");
}

function rulePassText(rule: ScorecardRule) {
  return rule.pass_description || patternText(rule.positive_patterns);
}

function ruleFailText(rule: ScorecardRule) {
  return rule.fail_description || patternText(rule.negative_patterns);
}

function ruleMishearText(rule: ScorecardRule) {
  return rule.mishear_description || "";
}

function makeRubricRow(clientName: string, aliases: string, rule?: ScorecardRule, critical = false): RubricRow {
  return {
    id: uuid(),
    client_name: clientName,
    client_aliases: aliases,
    qualifier_name: rule?.name?.replace(/^Critical:\s*/i, "") || "",
    what_counts_as_pass: rule ? rulePassText(rule) : "",
    what_counts_as_fail: rule ? ruleFailText(rule) : "",
    critical,
    common_mishears: rule ? ruleMishearText(rule) : "",
  };
}

export function rubricRowsFromEntry(entry?: ScorecardEntry) {
  if (!entry?.bundle) return [makeRubricRow("", "", undefined, false)];
  const defaultClient = entry.bundle.client_patterns?.[0]?.name || entry.name || "";
  const defaultAliases = (entry.bundle.client_patterns?.[0]?.patterns ?? []).map(cleanPatternForEditor).filter(Boolean).join("; ");
  const rows: RubricRow[] = [];
  const criticalRefs = entry.bundle.critical_checks ?? [];
  const criticalNames = new Set(criticalRefs.map((check) => ruleKey(typeof check === "string" ? check : check.name)));
  const resolvedCriticalNames = new Set<string>();

  const addRule = (client: string, aliases: string, rule: ScorecardRule) => {
    const critical = criticalNames.has(ruleKey(rule.name));
    if (critical) resolvedCriticalNames.add(ruleKey(rule.name));
    rows.push(makeRubricRow(client, aliases, rule, critical));
  };

  for (const rule of entry.bundle.universal_rules ?? []) {
    if (rule.name === "Client identified") continue;
    addRule(defaultClient, defaultAliases, rule);
  }
  for (const set of Object.values(entry.bundle.client_rule_sets ?? {})) {
    const clientName = set.clients?.[0] || defaultClient;
    const aliasGroup = entry.bundle.client_patterns?.find((group) => group.name === clientName);
    const aliases = (aliasGroup?.patterns ?? []).map(cleanPatternForEditor).filter(Boolean).join("; ") || defaultAliases;
    for (const rule of set.rules ?? []) {
      addRule(clientName, aliases, rule);
    }
  }
  for (const check of criticalRefs) {
    const rule = typeof check === "string" ? { name: check } : check;
    if (!resolvedCriticalNames.has(ruleKey(rule.name))) rows.push(makeRubricRow(defaultClient, defaultAliases, rule, true));
  }
  return rows.length ? rows : [makeRubricRow(defaultClient, defaultAliases, undefined, false)];
}

function rowToRule(row: RubricRow, fallbackType: string): ScorecardRule {
  const name = row.qualifier_name.trim() || "New qualifier";
  const passPhrases = splitFriendlyList(row.what_counts_as_pass);
  const failPhrases = splitFriendlyList(row.what_counts_as_fail);
  return {
    name,
    type: fallbackType,
    positive_patterns: passPhrases.map(phraseToPattern).filter(Boolean),
    negative_patterns: failPhrases.map(phraseToPattern).filter(Boolean),
    pass_description: passPhrases.join("; "),
    fail_description: failPhrases.join("; "),
    mishear_description: splitFriendlyList(row.common_mishears).join("; "),
  };
}

function bundleFromRubricRows(original: Record<string, unknown>, name: string, rows: RubricRow[]) {
  const usable = rows.filter((row) => {
    const qualifier = ruleKey(row.qualifier_name);
    return qualifier && qualifier !== "new qualifier" && qualifier !== "no same day" && qualifier !== "booked correct calendar";
  });
  const clientMap = new Map<string, { aliases: Set<string>; rules: ScorecardRule[] }>();
  const universalRules: ScorecardRule[] = [];
  const criticalChecks: string[] = [];

  for (const row of usable) {
    const client = row.client_name.trim() || name || "Default client";
    const aliases = splitFriendlyList(row.client_aliases || client);
    if (!clientMap.has(client)) clientMap.set(client, { aliases: new Set([client]), rules: [] });
    const clientInfo = clientMap.get(client)!;
    aliases.forEach((alias) => clientInfo.aliases.add(alias));
    const rule = rowToRule(row, row.critical ? "Critical" : "Qualifier");
    clientInfo.rules.push(rule);
    if (row.critical) criticalChecks.push(rule.name);
  }

  const client_patterns = [...clientMap.entries()].map(([client, info]) => ({
    name: client,
    patterns: [...info.aliases].map(phraseToPattern).filter(Boolean),
  }));
  const client_rule_sets = Object.fromEntries(
    [...clientMap.entries()].map(([client, info]) => [
      client.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "client",
      { clients: [client], rules: info.rules },
    ]),
  );

  return {
    ...original,
    name,
    client_patterns,
    universal_rules: universalRules,
    client_rule_sets,
    critical_checks: criticalChecks,
  };
}

function normalizeScorecardLibrary(library: ScorecardLibrary): ScorecardLibrary {
  library = sanitizeScorecardLibrary(library);
  const seen = new Set<string>();
  const scorecards = (library.scorecards ?? [])
    .filter((entry) => entry && entry.bundle)
    .map((entry) => {
      const base = entry.id || entry.name || entry.bundle?.name || "scorecard";
      let id = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || uuid();
      while (seen.has(id)) id = `${id}-${seen.size + 1}`;
      seen.add(id);
      return { ...entry, id, name: entry.name || entry.bundle?.name || "Unnamed scorecard" };
    });
  const active = scorecards.some((entry) => entry.id === library.active_scorecard_id)
    ? library.active_scorecard_id
    : scorecards[0]?.id;
  const names = new Set(scorecards.map((entry) => entry.name));
  return {
    active_scorecard_id: active,
    scorecards,
    required_clients_available: [...REQUIRED_SCORECARDS].every((name) => names.has(name)),
  };
}

function activeScorecard(library: ScorecardLibrary) {
  return library.scorecards.find((entry) => entry.id === library.active_scorecard_id) ?? library.scorecards[0];
}

function timeForSnippet(text: string, snippet: string, duration = 0) {
  void text;
  void snippet;
  void duration;
  return "";
}

function evidenceFromTranscript(transcript: string, proposed: string, fallback: AnalysisRow | undefined, duration = 0) {
  const clean = proposed.replace(/\s+/g, " ").trim();
  const excerpt = transcriptEvidenceExcerpt(transcript, clean);
  const verified = excerpt ? snippetFor(transcript, excerpt) : "";
  const fallbackEvidence = fallback?.result && !/^No clear evidence/i.test(fallback.result) ? fallback.result : "";
  const result = verifiedEvidenceOrFallback(verified, fallbackEvidence);
  if (verified) return { result, evidence_time: "", verifiedForPass: true, source: "model" as const };
  if (fallbackEvidence) {
    return { result, evidence_time: fallback?.evidence_time || "", verifiedForPass: fallback?.status === "Pass", source: "scanner" as const };
  }
  return { result: NO_VERIFIED_EVIDENCE, evidence_time: "", verifiedForPass: false, source: "unverified" as const };
}

function ruleKey(value = "") {
  return normalizeKey(value.replace(/^Critical:\s*/i, ""));
}

function canonicalStatus(value = "") {
  const normalized = value.trim().toLowerCase();
  if (normalized === "pass") return "Pass";
  if (normalized === "fail") return "Fail";
  if (normalized === "not applicable" || normalized === "n/a" || normalized === "na") return "Not applicable";
  return "Needs review";
}

function isCriticalCategory(value = "") {
  return value.trim().toLowerCase() === "critical";
}

function evidenceIsTranscriptBacked(transcript: string, evidence: string) {
  const haystack = transcript.replace(/\s+/g, " ").trim().toLowerCase();
  const needle = evidence.replace(/\s+/g, " ").trim().toLowerCase();
  return needle.length >= 4 && haystack.includes(needle);
}

export function normalizeQaRows(rows: AnalysisRow[], ruleRows: AnalysisRow[], transcript: string, duration = 0) {
  const pairedRows = pairModelRows(rows as unknown as Record<string, unknown>[], ruleRows.map((row) => row.check));
  return ruleRows.map((fallback, index) => {
    const raw = pairedRows[index];
    const row = raw as unknown as AnalysisRow | undefined;
    const proposedEvidence = String(row?.result || raw?.evidence || raw?.quote || fallback.result || "");
    const requestedStatus = String(row?.status || raw?.verdict || raw?.grade || fallback.status || "");
    const ruleMatch = String(row?.rule_match || raw?.rule_match || raw?.matched_rule || "");
    let evidence = evidenceFromTranscript(transcript, proposedEvidence, fallback, duration);
    const category = fallback.category || row?.category || String(raw?.category || "Qualifier");
    const critical = isCriticalCategory(category);
    let status = resolveModelQaStatus(ruleMatch, requestedStatus, critical, evidence.verifiedForPass, fallback.status);
    if (status === "Fail" && evidence.source === "unverified" && ruleMatch.trim().toLowerCase() === "fail") {
      evidence = { ...evidence, result: "Required supporting statement was not found in the transcript." };
    }
    if (isPhoneConfirmationCriterion(fallback.check)) {
      const phone = phoneConfirmationExcerpt(transcript);
      evidence = phone.evidence
        ? { result: snippetFor(transcript, phone.evidence), evidence_time: "", verifiedForPass: phone.confirmed, source: "scanner" as const }
        : { result: "No phone or callback number was confirmed in the transcript.", evidence_time: "", verifiedForPass: false, source: "unverified" as const };
      status = phone.confirmed ? "Pass" : "Fail";
    }
    return {
      category,
      check: fallback.check.replace(/^Critical:\s*/i, ""),
      status,
      passed: status === "Pass",
      result: evidence.result,
      evidence_time: "",
    };
  });
}

function readAscii(bytes: Uint8Array, offset: number, length: number) {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}

function writeAscii(bytes: Uint8Array, offset: number, value: string) {
  for (let i = 0; i < value.length; i += 1) bytes[offset + i] = value.charCodeAt(i);
}

function writeUint32(bytes: Uint8Array, offset: number, value: number) {
  new DataView(bytes.buffer).setUint32(offset, value, true);
}

function makeWaveFile(fmtChunk: Uint8Array, dataChunk: Uint8Array, name: string) {
  const fmtPad = fmtChunk.length % 2;
  const dataPad = dataChunk.length % 2;
  const total = 12 + 8 + fmtChunk.length + fmtPad + 8 + dataChunk.length + dataPad;
  const output = new Uint8Array(total);
  writeAscii(output, 0, "RIFF");
  writeUint32(output, 4, total - 8);
  writeAscii(output, 8, "WAVE");
  writeAscii(output, 12, "fmt ");
  writeUint32(output, 16, fmtChunk.length);
  output.set(fmtChunk, 20);
  const dataHeader = 20 + fmtChunk.length + fmtPad;
  writeAscii(output, dataHeader, "data");
  writeUint32(output, dataHeader + 4, dataChunk.length);
  output.set(dataChunk, dataHeader + 8);
  return new File([output], name, { type: "audio/wav" });
}

async function splitWavForVercelRelay(file: File) {
  if (file.size <= VERCEL_RELAY_CHUNK_BYTES) return { files: [file], duration: 0, chunked: false };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (readAscii(bytes, 0, 4) !== "RIFF" || readAscii(bytes, 8, 4) !== "WAVE") {
    return { files: [file], duration: 0, chunked: false };
  }

  let offset = 12;
  let fmtChunk: Uint8Array | null = null;
  let dataChunk: Uint8Array | null = null;
  while (offset + 8 <= bytes.length) {
    const id = readAscii(bytes, offset, 4);
    const size = new DataView(bytes.buffer).getUint32(offset + 4, true);
    const start = offset + 8;
    const end = Math.min(start + size, bytes.length);
    if (id === "fmt ") fmtChunk = bytes.slice(start, end);
    if (id === "data") dataChunk = bytes.slice(start, end);
    offset = end + (size % 2);
  }

  if (!fmtChunk || !dataChunk || fmtChunk.length < 16) return { files: [file], duration: 0, chunked: false };
  const fmtView = new DataView(fmtChunk.buffer, fmtChunk.byteOffset, fmtChunk.byteLength);
  const sampleRate = fmtView.getUint32(4, true);
  const blockAlign = Math.max(1, fmtView.getUint16(12, true));
  const maxData = Math.floor(VERCEL_RELAY_CHUNK_BYTES / blockAlign) * blockAlign;
  if (maxData <= 0) return { files: [file], duration: 0, chunked: false };

  const stem = file.name.replace(/\.[^.]+$/, "") || "recording";
  const chunks: File[] = [];
  for (let start = 0; start < dataChunk.length; start += maxData) {
    const chunkData = dataChunk.slice(start, Math.min(start + maxData, dataChunk.length));
    chunks.push(makeWaveFile(fmtChunk, chunkData, `${stem}.part-${String(chunks.length + 1).padStart(2, "0")}.wav`));
  }
  const duration = sampleRate ? dataChunk.length / (sampleRate * blockAlign) : 0;
  return { files: chunks, duration, chunked: chunks.length > 1 };
}

function pickScorecard(transcript: string, library: ScorecardLibrary) {
  let best = activeScorecard(library) ?? library.scorecards[0];
  let client = "Unknown";
  if (/bachman'?s|bachmans/i.test(transcript)) {
    best = library.scorecards.find((entry) => /bachmans/i.test(entry.name)) ?? best;
    return { entry: best, client: "Bachmans Roofing" };
  }
  if (/feldco/i.test(transcript)) {
    best = library.scorecards.find((entry) => /feldco/i.test(entry.name)) ?? best;
    return { entry: best, client: "Feldco" };
  }
  if (/\bpella\b/i.test(transcript)) {
    best = library.scorecards.find((entry) => /pella/i.test(entry.name)) ?? best;
    return { entry: best, client: "Pella Windows & Doors" };
  }
  if (/\bkqr\b|king\s+quality\s+roofing/i.test(transcript)) {
    best = library.scorecards.find((entry) => /\bkqr\b/i.test(entry.name)) ?? best;
    return { entry: best, client: "KQR" };
  }
  if (/\bqwd\b|renewal\s+by\s+andersen|renewal\s+by\s+anderson|\brba\b/i.test(transcript)) {
    best = library.scorecards.find((entry) => /rba|qwd/i.test(entry.name)) ?? best;
    return { entry: best, client: "QWD" };
  }
  for (const entry of library.scorecards) {
    for (const patternGroup of entry.bundle?.client_patterns ?? []) {
      if ((patternGroup.patterns ?? []).some((pattern) => safeRegex(pattern)?.test(transcript))) {
        return { entry, client: patternGroup.name };
      }
    }
  }
  return { entry: best, client };
}

export function rulesFor(entry: ScorecardEntry, client: string) {
  const universal = entry.bundle?.universal_rules ?? [];
  const clientSets = Object.values(entry.bundle?.client_rule_sets ?? {});
  const matchingSet =
    clientSets.find((set) => (set.clients ?? []).some((name) => name.toLowerCase() === client.toLowerCase())) ?? clientSets[0];
  const criticalRefs = entry.bundle?.critical_checks ?? [];
  const criticalNames = new Set(criticalRefs.map((check) => ruleKey(typeof check === "string" ? check : check.name)));
  const baseRules = [...universal, ...(matchingSet?.rules ?? [])].filter((rule) => rule.name !== "Client identified");
  const seen = new Set(baseRules.map((rule) => ruleKey(rule.name)));
  const resolved = baseRules.map((rule) => criticalNames.has(ruleKey(rule.name)) ? { ...rule, type: "Critical" } : rule);
  for (const check of criticalRefs) {
    if (typeof check === "string" || seen.has(ruleKey(check.name))) continue;
    resolved.push({ ...check, type: "Critical" });
  }
  return resolved;
}

function gradeRule(rule: ScorecardRule, transcript: string, duration = 0): AnalysisRow {
  const negative = firstPatternMatch(transcript, rule.negative_patterns);
  const positive = firstPatternMatch(transcript, rule.positive_patterns);
  const status = negative ? "Fail" : positive ? "Pass" : "Needs review";
  const evidence = snippetFor(transcript, negative || positive) || "No clear evidence found in transcript.";
  return {
    category: rule.type || (rule.name.startsWith("Critical:") ? "Critical" : "Qualifier"),
    check: rule.name,
    status,
    passed: status === "Pass",
    result: evidence,
    evidence_time: timeForSnippet(transcript, evidence, duration),
  };
}

export function metrics(rows: AnalysisRow[], finalGrade?: string) {
  const scored = rows.filter((row) => row.status !== "Not applicable" || isCriticalCategory(row.category));
  const passed = scored.filter((row) => row.status === "Pass").length;
  const qa_score = scored.length ? Math.round((passed / scored.length) * 100) : 0;
  const criticalMiss = rows.some((row) => isCriticalCategory(row.category) && row.status !== "Pass");
  return {
    qa_score,
    passed_count: passed,
    total_count: scored.length,
    outcome: criticalMiss ? "CRITICAL MISS" : qa_score >= 80 ? "PASS" : "NEEDS REVIEW",
    final_grade: finalGrade ?? (criticalMiss ? "Needs second review" : "Approved"),
  };
}

function editorRows(rows: AnalysisRow[]): EditorRow[] {
  return rows.map((row) => ({
    Category: row.category,
    Qualifier: row.check,
    "System status": row.status,
    "Final status": row.status,
    Time: row.evidence_time,
    Evidence: row.result,
    "Reviewer note": "",
  }));
}

function applyOverrides(result: JobResult, overrides = result.qa_overrides ?? [], finalGrade = result.metrics?.final_grade ?? "Approved") {
  const hardenedOverrides = overrides.map((row) => {
    if (!isCriticalCategory(row.Category)) return { ...row, Time: "" };
    const evidenceIsClear = evidenceIsTranscriptBacked(result.transcript_text, row.Evidence);
    const harden = (status: string) => {
      const canonical = canonicalStatus(status);
      return canonical === "Not applicable" || (canonical === "Pass" && !evidenceIsClear) ? "Needs review" : canonical;
    };
    return { ...row, Time: "", "System status": harden(row["System status"]), "Final status": harden(row["Final status"]) };
  });
  const rows = hardenedOverrides.map((row) => ({
    category: row.Category,
    check: row.Qualifier,
    status: row["Final status"],
    passed: row["Final status"] === "Pass",
    result: row.Evidence,
    evidence_time: row.Time,
  }));
  return {
    ...result,
    qa_overrides: hardenedOverrides,
    analysis: { ...result.analysis, rows },
    metrics: metrics(rows, finalGrade),
  };
}

export function hardenStoredResult(result: JobResult): JobResult {
  if (result.analysis_mode === "missed_opportunities" && !(result.qa_overrides?.length || result.analysis.rows?.length)) {
    return { ...result, analysis_mode: "missed_opportunities" };
  }
  const overrides = result.qa_overrides?.length ? result.qa_overrides : editorRows(result.analysis.rows ?? []);
  const preview = applyOverrides(result, overrides, result.metrics?.final_grade);
  const finalGrade = preview.metrics?.outcome === "CRITICAL MISS" && (!result.metrics?.final_grade || result.metrics.final_grade === "Approved")
    ? "Needs second review"
    : result.metrics?.final_grade;
  return { ...applyOverrides(result, overrides, finalGrade), analysis_mode: normalizeAnalysisMode(result.analysis_mode) };
}

function makeErrorReport(stage: string, error: unknown, extra: Record<string, unknown> = {}) {
  const lines = [
    "CompassAi Cloud LLM Error Report",
    "",
    `What failed: ${stage}`,
    `Exact error: ${redactSensitive(error instanceof Error ? error.message : String(error))}`,
    `Timestamp: ${new Date().toISOString()}`,
    `Platform: ${navigator.platform}`,
    `Browser: ${navigator.userAgent}`,
    "Hosting: Web based, CompassAi",
  ];
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined && value !== "") lines.push(`${key}: ${redactSensitive(value)}`);
  }
  lines.push("Likely fix: verify the OpenAI API key, billing, model access, and use a smaller or compressed audio file if the Vercel upload relay reports a payload limit.");
  lines.push("Transcript and audio content are intentionally omitted.");
  return lines.join("\n");
}

async function runTranscriptionFiles(file: File, apiKey: string, model: string) {
  if (file.size > MAX_BROWSER_AUDIO_BYTES) {
    throw new Error(`File is ${(file.size / 1024 / 1024).toFixed(1)} MB. CompassAi's web workflow works best below about ${(MAX_BROWSER_AUDIO_BYTES / 1024 / 1024).toFixed(0)} MB.`);
  }
  const prepared = await splitWavForVercelRelay(file);
  const transcriptParts: string[] = [];
  let duration = prepared.duration;
  for (const [index, uploadFile] of prepared.files.entries()) {
    const form = new FormData();
    form.append("model", model);
    form.append("file", uploadFile);
    form.append("response_format", "json");
    const response = await fetch("/api/openai/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `CompassAi transcription relay HTTP ${response.status} on part ${index + 1}/${prepared.files.length}: ${text.slice(0, 700)}`,
      );
    }
    const payload = JSON.parse(text);
    transcriptParts.push(String(payload.text ?? ""));
    duration += Number(payload.duration ?? 0);
  }
  return {
    transcript: transcriptParts.filter(Boolean).join("\n\n"),
    duration,
    chunk_count: prepared.files.length,
    chunked: prepared.chunked,
    model_used: model,
    model_fallback: undefined as string | undefined,
  };
}

async function transcribeDirect(file: File, apiKey: string, requestedModel: string) {
  try {
    return await runTranscriptionFiles(file, apiKey, requestedModel || DEFAULT_TRANSCRIPTION_MODEL);
  } catch (caught) {
    if ((requestedModel || DEFAULT_TRANSCRIPTION_MODEL) === DEFAULT_TRANSCRIPTION_MODEL) throw caught;
    const fallback = await runTranscriptionFiles(file, apiKey, DEFAULT_TRANSCRIPTION_MODEL);
    return {
      ...fallback,
      model_fallback: `Requested transcription model '${requestedModel}' was not available, so CompassAi used '${DEFAULT_TRANSCRIPTION_MODEL}'.`,
    };
  }
}

type ChatModelResult = {
  content: string;
  requestedModel: string;
  actualModel: string;
  fallbackReason: string;
  usage: TokenUsage;
};

async function requestChatModel(
  apiKey: string,
  requestedModel: string,
  requestBody: Record<string, unknown>,
): Promise<ChatModelResult> {
  const selectedModel = validQaModel(requestedModel || DEFAULT_QA_MODEL);
  const attempt = async (model: string) => {
    const reasoningEffort = qaReasoningEffort(model);
    const response = await fetch("/api/openai/chat", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...requestBody,
        model,
        ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      }),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 700)}`);
    const payload = JSON.parse(text);
    return {
      content: String(payload.choices?.[0]?.message?.content ?? ""),
      actualModel: response.headers.get("x-compassai-actual-model") || String(payload.model ?? model),
      usage: {
        promptTokens: Number(payload.usage?.prompt_tokens) || 0,
        completionTokens: Number(payload.usage?.completion_tokens) || 0,
      },
    };
  };

  try {
    const selected = await attempt(selectedModel);
    return { ...selected, requestedModel: selectedModel, fallbackReason: "" };
  } catch (selectedError) {
    if (selectedModel === DEFAULT_QA_MODEL) throw selectedError;
    const fallback = await attempt(DEFAULT_QA_MODEL);
    return {
      ...fallback,
      requestedModel: selectedModel,
      fallbackReason: redactSensitive(selectedError instanceof Error ? selectedError.message : String(selectedError)),
    };
  }
}

async function qaDirect(transcript: string, scorecard: ScorecardEntry, client: string, apiKey: string, model: string, verifiedCorrections: string[] = []) {
  const rubric = compactLlmRubric(scorecard.name, client, rulesFor(scorecard, client));
  const response = await requestChatModel(apiKey, model, {
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "compassai_qa_grade",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            agent_name: { type: "string" },
            customer_name: { type: "string" },
            customer_phone: { type: "string" },
            transfer: {
              type: "object",
              additionalProperties: false,
              properties: {
                occurred: { type: "boolean" },
                time: { type: "string" },
                snippet: { type: "string" },
                notes: { type: "string" },
              },
              required: ["occurred", "time", "snippet", "notes"],
            },
            rows: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                properties: {
                  check: { type: "string" },
                  rule_match: { type: "string", enum: ["pass", "fail", "none"] },
                  result: { type: "string" },
                  evidence_time: { type: "string" },
                  category: { type: "string" },
                },
                required: ["check", "rule_match", "result", "evidence_time", "category"],
              },
            },
            notes: { type: "string" },
          },
          required: ["agent_name", "customer_name", "customer_phone", "transfer", "rows", "notes"],
        },
      },
    },
    messages: [
      {
        role: "system",
        content:
          "You are a decisive, evidence-based QA auditor. Return compact JSON only: {agent_name,customer_name,customer_phone,transfer:{occurred,time,snippet,notes},rows:[{check,rule_match,result,evidence_time,category}],notes}. The rubric is authoritative. Return every criterion once, unchanged and in order. rule_match must be pass when an exact quote satisfies the pass rule, fail when an exact quote or the documented absence satisfies the fail rule, and none only when neither rule can be decided. Do not return a separate status; the app derives it from rule_match. Copy an exact transcript quote into result without paraphrasing. For an absence-based fail, result must be 'No supporting statement found.' Critical criteria cannot be pass without evidence. Phone confirmation requires an actual confirmed phone or callback number; unrelated numbers are invalid. Verified reviewer corrections are authoritative interpretation examples only when their criterion and evidence match the current call; never copy evidence that is absent from this transcript. Detect supported transfers and include a short exact quote. The transcript has no timing metadata, so all time fields must be empty; never estimate timestamps. Identify agent and customer from context. Do not return the full transcript.",
      },
      {
        role: "user",
        content: JSON.stringify({ rubric, verifiedCorrections, transcript: transcript.slice(0, 45000) }),
      },
    ],
  });
  const parsed = JSON.parse(response.content || "{}") as {
    rows?: AnalysisRow[];
    notes?: string;
    agent_name?: string;
    customer_name?: string;
    customer_phone?: string;
    transfer?: Partial<TransferAnalysis>;
  };
  return {
    ...parsed,
    requested_model: response.requestedModel,
    actual_model: response.actualModel,
    model_fallback: response.fallbackReason,
    usage: response.usage,
  };
}

async function missedOpportunityDirect(options: {
  transcript: string;
  callId: string;
  apiKey: string;
  model: string;
  previous?: MissedOpportunity[];
  transferOccurred?: boolean;
  verifiedCorrections?: string[];
}) {
  return runMissedOpportunityAnalysis({
    transcript: options.transcript,
    callId: options.callId,
    selectedModel: options.model,
    previous: options.previous,
    transferOccurred: options.transferOccurred,
    evaluate: async (prompt) => {
      const response = await requestChatModel(options.apiKey, options.model, {
        response_format: missedOpportunityResponseFormat(),
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: JSON.stringify({ analysis: JSON.parse(prompt.user), verifiedCorrections: options.verifiedCorrections ?? [] }) },
        ],
      });
      return JSON.parse(response.content || "{}") as MissedOpportunityModelPayload;
    },
  });
}

export function makeRuleAnalysis(transcript: string, library: ScorecardLibrary, duration = 0) {
  const { entry, client } = pickScorecard(transcript, library);
  return makeRuleAnalysisForScorecard(transcript, entry, duration, client);
}

function clientForScorecard(transcript: string, entry: ScorecardEntry) {
  for (const group of entry.bundle?.client_patterns ?? []) {
    if ((group.patterns ?? []).some((pattern) => safeRegex(pattern)?.test(transcript))) return group.name;
  }
  return entry.bundle?.client_patterns?.[0]?.name || entry.name;
}

function makeRuleAnalysisForScorecard(transcript: string, entry: ScorecardEntry, duration = 0, forcedClient?: string) {
  const client = forcedClient || clientForScorecard(transcript, entry);
  const rows = rulesFor(entry, client).map((rule) => gradeRule(rule, transcript, duration));
  return { entry, client, rows };
}

function parseMirrorText(value: string): MirrorLead[] {
  const links = [...value.matchAll(/https?:\/\/[^\s"'<>]+/gi)].map((match) => match[0]);
  const clover = links.filter((link) => /clover|lead|customer|contact/i.test(link));
  const parser = typeof DOMParser !== "undefined" ? new DOMParser() : null;
  const rows: MirrorLead[] = [];
  if (parser && /<[^>]+>/.test(value)) {
    const doc = parser.parseFromString(value, "text/html");
    doc.querySelectorAll("tr, .lead, .appointment, .customer, article, section").forEach((node, index) => {
      const text = (node.textContent || "").replace(/\s+/g, " ").trim();
      const cells = Array.from(node.querySelectorAll("td, th, .name, .customer-name, .lead-name"))
        .map((cell) => (cell.textContent || "").replace(/\s+/g, " ").trim())
        .filter(Boolean);
      const href = Array.from(node.querySelectorAll("a"))
        .map((link) => link.getAttribute("href") || "")
        .find((url) => /clover|lead|customer|contact/i.test(url));
      if (!href && text.length < 20) return;
      const phone = /\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/.exec(text)?.[0] ?? "";
      const disposition = /(booked|appointment|rejected|not interested|no answer|cancelled|rescheduled)/i.exec(text)?.[0] ?? "";
      const named = /(customer|name|homeowner)\s*:?\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3})/i.exec(text)?.[2] ?? "";
      const customer = named || cells.find((cell) =>
        /^[A-Za-z][A-Za-z.'-]+(?:\s+[A-Za-z][A-Za-z.'-]+){1,3}$/.test(cell) && !/booked|appointment|phone|email|address|clover/i.test(cell),
      ) || "";
      if (href || phone || disposition) {
        rows.push({
          id: `${index}-${href || phone || text.slice(0, 20)}`,
          clover_url: href || "",
          label: text.slice(0, 120) || `MirrorCXT lead ${index + 1}`,
          disposition,
          customer,
          phone,
        });
      }
    });
  }
  if (rows.length) return rows;
  return clover.map((url, index) => ({ id: `${index}-${url}`, clover_url: url, label: `MirrorCXT lead ${index + 1}` }));
}

export function makeReport(results: JobResult[], mirrorLeads: MirrorLead[]) {
  const generated = new Date().toLocaleString();
  const reviewRows = results
    .map((result) => {
      const m = result.metrics;
      const meta = callMeta(result, mirrorLeads);
      const transfer = result.analysis.transfer;
      return `<tr>
        <td class="long">${escapeHtml(result.file_name)}</td>
        <td>${escapeHtml(result.analysis.client)}</td>
        <td>${escapeHtml(result.analysis.scorecard_name)}</td>
        <td>${escapeHtml(meta.agent || "Not detected")}</td>
        <td>${escapeHtml(meta.customer || "Not matched")}</td>
        <td>${escapeHtml(meta.phone ? formatPhone(meta.phone) : "Not matched")}</td>
        <td>${meta.clover ? `<a href="${escapeHtml(meta.clover)}">Open Clover</a>` : "Not matched"}</td>
        <td>${m?.qa_score ?? 0}%</td>
        <td>${escapeHtml(m?.outcome)}</td>
        <td>${escapeHtml(transfer?.status || "No transfer detected")}</td>
        <td>${escapeHtml(fmtSeconds(result.duration_seconds))}</td>
        <td>${escapeHtml(fmtSeconds(result.grading_seconds))}</td>
      </tr>`;
    })
    .join("");
  const grouped = new Map<string, JobResult[]>();
  results.forEach((result) => {
    const agent = callMeta(result, mirrorLeads).agent || "Unassigned agent";
    grouped.set(agent, [...(grouped.get(agent) ?? []), result]);
  });
  let transcriptIndex = 0;
  const agentSections = Array.from(grouped.entries()).map(([agent, calls]) => {
    const average = calls.length
      ? Math.round(calls.reduce((sum, call) => sum + (call.metrics?.qa_score ?? 0), 0) / calls.length)
      : 0;
    const transferCount = calls.filter((call) => call.analysis.transfer?.occurred).length;
    const callSections = calls.map((result) => {
      const index = transcriptIndex++;
      const meta = callMeta(result, mirrorLeads);
      const transfer = result.analysis.transfer;
      const callRows = result.qa_overrides ?? editorRows(result.analysis.rows ?? []);
      const criticalIssueCount = callRows.filter((row) => isCriticalCategory(row.Category) && row["Final status"] !== "Pass").length;
      const evidenceRows = callRows.map((row) => {
        return `<tr>
          <td class="qualifier-cell"><strong>${escapeHtml(row.Qualifier)}</strong><small>${escapeHtml(row.Category)}</small></td>
          <td>${escapeHtml(row["System status"])}</td>
          <td>${escapeHtml(row["Final status"])}</td>
          <td class="long">${escapeHtml(row.Evidence)}</td>
          <td class="long">${escapeHtml(row["Reviewer note"])}</td>
        </tr>`;
      }).join("");
      const transferAlert = transfer?.occurred
        ? `<div class="transfer-alert"><strong>Transfer detected${transfer.time ? ` at ${escapeHtml(transfer.time)}` : ""}</strong><span>${escapeHtml(transfer.snippet || transfer.notes || "The AI identified a call handoff.")}</span></div>`
        : "";
      const criticalAlert = criticalIssueCount
        ? `<div class="critical-alert"><strong>&#9888; Critical review required</strong><span>${criticalIssueCount} critical criterion${criticalIssueCount === 1 ? " is" : " are"} unresolved or failed. This call cannot receive an automatic PASS.</span></div>`
        : "";
      return `<article class="call-report">
        <header class="call-header"><span>Individual call report</span><h3>${escapeHtml(titleFor(result, mirrorLeads))}</h3></header>
        <div class="call-meta">
          <span>Agent: <strong>${escapeHtml(meta.agent || "Not detected")}</strong></span>
          <span>Customer: <strong>${escapeHtml(meta.customer || "Not matched")}</strong></span>
          <span>Phone: <strong>${escapeHtml(meta.phone ? formatPhone(meta.phone) : "Not matched")}</strong></span>
          <span>QA score: <strong>${result.metrics?.qa_score ?? 0}%</strong></span>
          <span>Outcome: <strong>${escapeHtml(result.metrics?.outcome || "Needs review")}</strong></span>
          <span>Call time: <strong>${escapeHtml(fmtSeconds(result.duration_seconds))}</strong></span>
          <span>Grading time: <strong>${escapeHtml(fmtSeconds(result.grading_seconds))}</strong></span>
          ${meta.clover ? `<span>Clover: <a href="${escapeHtml(meta.clover)}">Open matched lead</a></span>` : ""}
        </div>
        ${criticalAlert}
        ${transferAlert}
        ${freeAlerts(result.transcript_text).map((alert) => `<div class="free-alert">${escapeHtml(alert)}</div>`).join("")}
        <h4>QA assessment and evidence</h4>
        <div class="table-wrap"><table class="qa-table"><thead><tr><th>Qualifier</th><th>System</th><th>Final</th><th>Evidence</th><th>Reviewer note</th></tr></thead><tbody>${evidenceRows || '<tr><td colspan="5">No QA evidence recorded for this call.</td></tr>'}</tbody></table></div>
        <h4>Transcript</h4>
        <div class="search-row"><input class="search" data-target="t${index}" placeholder="Search this transcript"><button type="button" data-prev="t${index}">Previous</button><button type="button" data-next="t${index}">Next</button><span data-count="t${index}">0 matches</span></div>
        <pre class="transcript" id="t${index}">${escapeHtml(result.transcript_text)}</pre>
      </article>`;
    }).join("");
    return `<details class="agent-section" open><summary><span>Agent</span><strong>${escapeHtml(agent)}</strong><em>${calls.length} call${calls.length === 1 ? "" : "s"} · ${average}% average QA · ${transferCount} transfer${transferCount === 1 ? "" : "s"}</em></summary>${callSections}</details>`;
  }).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>CompassAi Report</title><style>
	body{font-family:Inter,Arial,sans-serif;margin:0;color:#17202a;background:#f4f7fb;line-height:1.45}.page{padding:28px;max-width:1800px;margin:auto}.hero{background:#0b1118;color:#e6edf5;padding:24px 28px;border-radius:10px;margin-bottom:18px}.hero h1{margin:0 0 6px;font-size:28px}.hero p{margin:0;color:#a8b3c2}.summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-bottom:18px}.card{background:#fff;border:1px solid #d8dee6;border-radius:8px;padding:14px}.card span,.call-header span{color:#687789;display:block;font-size:12px;font-weight:800;text-transform:uppercase}.card strong{display:block;font-size:22px;margin-top:4px}h2{margin:24px 0 10px}h4{margin:20px 0 8px}.table-wrap{overflow-x:auto;max-width:100%;border:1px solid #d8dee6;border-radius:8px;background:#fff}table{border-collapse:collapse;min-width:1500px;width:max-content;table-layout:auto}.qa-table{min-width:1000px}th,td{border-bottom:1px solid #d8dee6;padding:10px;text-align:left;vertical-align:top;white-space:nowrap;word-break:normal;overflow-wrap:normal}th{background:#f8fafc;font-size:12px;text-transform:uppercase;color:#475569}.long{white-space:normal;min-width:260px;max-width:560px;overflow-wrap:break-word}.qualifier-cell{white-space:normal;min-width:220px;max-width:320px}.qualifier-cell small{display:block;color:#64748b}.agent-section{background:#fff;border:1px solid #b9c5d3;border-radius:8px;margin:20px 0;padding:0 16px 16px}.agent-section>summary{cursor:pointer;padding:16px 0;display:flex;align-items:center;gap:12px}.agent-section>summary span{font-size:12px;color:#64748b;text-transform:uppercase;font-weight:800}.agent-section>summary strong{font-size:20px}.agent-section>summary em{margin-left:auto;color:#64748b;font-style:normal}.call-report{border-top:3px solid #0f766e;padding:18px 0 6px;margin:10px 0 22px}.call-header h3{margin:4px 0 12px;font-size:18px;overflow-wrap:break-word;word-break:normal}.call-meta{display:flex;flex-wrap:wrap;gap:10px 16px;color:#475569;margin-bottom:12px}.critical-alert{border:2px solid #dc2626;background:#fee2e2;color:#991b1b;border-radius:8px;padding:11px 13px;font-weight:700;margin:10px 0}.critical-alert strong,.critical-alert span{display:block}.critical-alert span{font-weight:500;margin-top:3px}.transfer-alert{border:2px solid #2563eb;background:#dbeafe;color:#1e3a8a;border-radius:8px;padding:11px 13px;font-weight:700;margin:10px 0}.transfer-alert strong,.transfer-alert span{display:block}.transfer-alert span{font-weight:500;margin-top:3px}.transcript{white-space:pre-wrap;background:#05080d;color:#e5e7eb;border:1px solid #111827;border-radius:8px;padding:14px;overflow:auto;max-height:700px;overflow-wrap:break-word;word-break:normal}.free-alert{border:2px solid #dc2626;background:#fee2e2;color:#991b1b;border-radius:8px;padding:10px;font-weight:900;margin:10px 0}.search-row{display:grid;grid-template-columns:minmax(220px,380px) auto auto auto;gap:8px;align-items:center;margin:10px 0}.search-row input,.search-row button{border:1px solid #d8dee6;border-radius:7px;padding:8px 10px}a{color:#0f766e;font-weight:800}mark{background:#fde68a;color:#111827;border-radius:3px;padding:0 2px}mark.active{background:#fb923c}@media(max-width:720px){.page{padding:12px}.agent-section>summary{align-items:flex-start;flex-wrap:wrap}.agent-section>summary em{width:100%;margin-left:0}.search-row{grid-template-columns:1fr 1fr}.search-row input,.search-row span{grid-column:1/-1}}@media print{body{background:#fff}.page{padding:12px}.hero,.card,.call-report{break-inside:avoid}.agent-section{border:0;padding:0}.table-wrap{overflow:visible}table{font-size:10px;min-width:1100px}.qa-table{min-width:900px}.search-row{display:none}.transcript{max-height:none;background:#fff;color:#17202a;border-color:#d8dee6}}</style></head><body><div class="page">
	<div class="hero"><h1>CompassAi Batch Report</h1><p>Generated ${escapeHtml(generated)}. Polished web report with MirrorCXT matches, QA evidence, and searchable transcripts.</p></div>
	<div class="summary"><div class="card"><span>Calls</span><strong>${results.length}</strong></div><div class="card"><span>Total call time</span><strong>${escapeHtml(fmtSeconds(results.reduce((sum, result) => sum + (result.duration_seconds ?? 0), 0)))}</strong></div><div class="card"><span>MirrorCXT leads loaded</span><strong>${mirrorLeads.length}</strong></div><div class="card"><span>Average QA score</span><strong>${results.length ? Math.round(results.reduce((sum, result) => sum + (result.metrics?.qa_score ?? 0), 0) / results.length) : 0}%</strong></div></div>
	<h2>Review Queue</h2><div class="table-wrap"><table><thead><tr><th>File</th><th>Client</th><th>Scorecard</th><th>Agent</th><th>Customer</th><th>Phone</th><th>Clover</th><th>QA Score</th><th>Outcome</th><th>Transfer</th><th>Call Time</th><th>Grading Time</th></tr></thead><tbody>${reviewRows}</tbody></table></div>
	<h2>QA Reviews by Agent</h2>${agentSections || "<p>No completed calls were selected for this report.</p>"}
	<h2>MirrorCXT Links</h2><div class="table-wrap"><table><thead><tr><th>Customer</th><th>Phone</th><th>Disposition</th><th>Clover</th><th>Raw label</th></tr></thead><tbody>${mirrorLeads.map((lead) => `<tr><td>${escapeHtml(lead.customer || "")}</td><td>${escapeHtml(lead.phone ? formatPhone(lead.phone) : "")}</td><td>${escapeHtml(lead.disposition || "")}</td><td>${lead.clover_url ? `<a href="${escapeHtml(lead.clover_url)}">Open Clover</a>` : ""}</td><td class="long">${escapeHtml(lead.label)}</td></tr>`).join("")}</tbody></table></div>
	</div><script>(function(){function esc(s){return s.replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}var state={};document.querySelectorAll('.transcript').forEach(function(t){state[t.id]={raw:t.textContent||'',active:0,matches:[]}});function paint(id,q){var t=document.getElementById(id);var s=state[id];if(!t||!s)return;var count=document.querySelector('[data-count="'+id+'"]');if(!q){s.matches=[];t.textContent=s.raw;if(count)count.textContent='0 matches';return}var rx=new RegExp(q.replace(/[-\\/\\\\^$*+?.()|[\\]{}]/g,'\\\\$&'),'gi');var i=0;s.matches=[];t.innerHTML=esc(s.raw).replace(rx,function(m){var cls=i===s.active?' active':'';s.matches.push(i);i++;return '<mark class="'+cls.trim()+'">'+esc(m)+'</mark>'});if(count)count.textContent=s.matches.length?((s.active+1)+'/'+s.matches.length+' matches'):'0 matches';}document.querySelectorAll('.search').forEach(function(input){input.addEventListener('input',function(){var id=input.dataset.target;state[id].active=0;paint(id,input.value)})});document.querySelectorAll('[data-prev],[data-next]').forEach(function(btn){btn.addEventListener('click',function(){var id=btn.getAttribute('data-prev')||btn.getAttribute('data-next');var input=document.querySelector('[data-target="'+id+'"]');var s=state[id];if(!input||!s||!s.matches.length)return;s.active=(s.active+(btn.hasAttribute('data-prev')?-1:1)+s.matches.length)%s.matches.length;paint(id,input.value)})})})();</script></body></html>`;
}

function reportTime(value?: number) {
  if (value === undefined) return "";
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
}

export function makeMissedOpportunityReport(results: JobResult[], mirrorLeads: MirrorLead[]) {
  const analyzed = results.filter((result) => result.missed_opportunity_analysis);
  const aggregate = aggregateMissedOpportunities(analyzed.map((result) => ({ agent: callMeta(result, mirrorLeads).agent, analysis: result.missed_opportunity_analysis })));
  const grouped = new Map<string, JobResult[]>();
  analyzed.forEach((result) => {
    const agent = callMeta(result, mirrorLeads).agent || "Unassigned agent";
    grouped.set(agent, [...(grouped.get(agent) ?? []), result]);
  });
  let transcriptIndex = 0;
  const agentSections = Array.from(grouped.entries()).map(([agent, calls]) => {
    const count = calls.reduce((sum, call) => sum + (call.missed_opportunity_analysis?.summary.total ?? 0), 0);
    const callSections = calls.map((result) => {
      const index = transcriptIndex++;
      const analysis = result.missed_opportunity_analysis!;
      const meta = callMeta(result, mirrorLeads);
      const findings = analysis.findings.map((finding) => `<section class="finding ${escapeHtml(finding.severity)}"><div class="finding-head"><div><span>${escapeHtml(finding.type.replaceAll("_", " "))}</span><h4>${escapeHtml(finding.title)}</h4></div><strong>${Math.round(finding.confidence * 100)}% confidence · ${escapeHtml(finding.status)}</strong></div><p>${escapeHtml(finding.summary)}</p><div class="evidence-grid"><div><span>Customer trigger${finding.customerTrigger.startTime === undefined ? "" : ` · ${escapeHtml(reportTime(finding.customerTrigger.startTime))}`}</span><blockquote>${escapeHtml(finding.customerTrigger.text)}</blockquote></div><div><span>Agent response${finding.agentResponse.startTime === undefined ? "" : ` · ${escapeHtml(reportTime(finding.agentResponse.startTime))}`}</span><blockquote>${escapeHtml(finding.agentResponse.text)}</blockquote></div></div><div class="coaching"><strong>Expected action</strong><p>${escapeHtml(finding.expectedAction)}</p>${finding.suggestedResponse ? `<strong>Example response</strong><p>${escapeHtml(finding.suggestedResponse)}</p>` : ""}</div>${finding.reviewerNotes ? `<div class="reviewer-note"><strong>Reviewer notes</strong><p>${escapeHtml(finding.reviewerNotes)}</p></div>` : ""}</section>`).join("");
      const handled = (analysis.handledObjections ?? []).map((item) => `<section class="handled"><div class="finding-head"><div><span>${escapeHtml(item.category.replaceAll("_", " "))}</span><h4>${escapeHtml(item.title)}</h4></div><strong>${Math.round(item.confidence * 100)}% confidence</strong></div><p>${escapeHtml(item.assessment)}</p><div class="evidence-grid"><div><span>Customer objection${item.customerTrigger.startTime === undefined ? "" : ` · ${escapeHtml(reportTime(item.customerTrigger.startTime))}`}</span><blockquote>${escapeHtml(item.customerTrigger.text)}</blockquote></div><div><span>Effective agent response${item.agentResponse.startTime === undefined ? "" : ` · ${escapeHtml(reportTime(item.agentResponse.startTime))}`}</span><blockquote>${escapeHtml(item.agentResponse.text)}</blockquote></div></div><div class="coaching"><strong>Technique used</strong><p>${escapeHtml(item.technique)}</p></div></section>`).join("");
      return `<article class="call-report"><header class="call-header"><span>Individual call review</span><h3>${escapeHtml(titleFor(result, mirrorLeads))}</h3></header><div class="call-meta"><span>Agent: <strong>${escapeHtml(meta.agent || "Not detected")}</strong></span><span>Customer: <strong>${escapeHtml(meta.customer || "Not matched")}</strong></span><span>Phone: <strong>${escapeHtml(meta.phone ? formatPhone(meta.phone) : "Not matched")}</strong></span><span>Disposition: <strong>${escapeHtml(analysis.disposition.value.replaceAll("_", " "))}</strong></span><span>Call time: <strong>${escapeHtml(fmtSeconds(result.duration_seconds))}</strong></span><span>Analysis time: <strong>${escapeHtml(fmtSeconds(result.grading_seconds))}</strong></span>${meta.clover ? `<span>Clover: <a href="${escapeHtml(meta.clover)}">Open matched lead</a></span>` : ""}</div><h4>Missed opportunities</h4>${findings || `<div class="no-findings"><strong>No supported missed opportunities</strong><span>${escapeHtml(analysis.disposition.reason)}</span></div>`}<h4>Objections handled well</h4>${handled || `<div class="no-handled"><strong>No positively supported objection handling recorded</strong><span>Re-run this call with the current analysis version to evaluate handled objections.</span></div>`}<h4>Transcript</h4><div class="search-row"><input class="search" data-target="m${index}" placeholder="Search this transcript"><button type="button" data-prev="m${index}">Previous</button><button type="button" data-next="m${index}">Next</button><span data-count="m${index}">0 matches</span></div><pre class="transcript" id="m${index}">${escapeHtml(result.transcript_text)}</pre></article>`;
    }).join("");
    return `<details class="agent-section" open><summary><span>Agent</span><strong>${escapeHtml(agent)}</strong><em>${calls.length} call${calls.length === 1 ? "" : "s"} · ${count} supported opportunit${count === 1 ? "y" : "ies"}</em></summary>${callSections}</details>`;
  }).join("");
  const total = analyzed.reduce((sum, result) => sum + (result.missed_opportunity_analysis?.summary.total ?? 0), 0);
  const high = analyzed.reduce((sum, result) => sum + (result.missed_opportunity_analysis?.summary.highSeverityCount ?? 0), 0);
  const handledTotal = analyzed.reduce((sum, result) => sum + (result.missed_opportunity_analysis?.handledObjections?.length ?? 0), 0);
  const commonTypes = Object.entries(aggregate.countsByType).sort(([, left], [, right]) => right - left).map(([type, count]) => `<tr><td>${escapeHtml(type.replaceAll("_", " "))}</td><td>${count}</td></tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>CompassAi Missed Opportunities Report</title><style>body{font-family:Inter,Arial,sans-serif;margin:0;color:#17202a;background:#f4f7fb;line-height:1.5}.page{padding:28px;max-width:1500px;margin:auto}.hero{background:#0b1118;color:#e6edf5;padding:24px 28px;border-radius:8px;margin-bottom:18px}.hero h1{margin:0 0 6px;font-size:28px}.hero p{margin:0;color:#a8b3c2}.summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}.card{background:#fff;border:1px solid #d8dee6;border-radius:8px;padding:14px}.card span,.call-header span,.finding-head span,.evidence-grid span{color:#64748b;display:block;font-size:12px;font-weight:800;text-transform:uppercase}.card strong{display:block;font-size:22px;margin-top:4px}.table-wrap{overflow-x:auto;max-width:100%;border:1px solid #d8dee6;border-radius:8px;background:#fff}table{border-collapse:collapse;min-width:620px;width:100%;table-layout:auto}th,td{border-bottom:1px solid #d8dee6;padding:10px;text-align:left;vertical-align:top;white-space:nowrap;word-break:normal;overflow-wrap:normal}.agent-section{background:#fff;border:1px solid #b9c5d3;border-radius:8px;margin:20px 0;padding:0 16px 16px}.agent-section>summary{cursor:pointer;padding:16px 0;display:flex;align-items:center;gap:12px}.agent-section>summary em{margin-left:auto;color:#64748b;font-style:normal}.call-report{border-top:3px solid #0f766e;padding:18px 0 6px;margin:10px 0 22px}.call-header h3{margin:4px 0 12px;font-size:18px;overflow-wrap:break-word;word-break:normal}.call-meta{display:flex;flex-wrap:wrap;gap:10px 16px;color:#475569;margin-bottom:14px}.finding,.handled{border:1px solid #cbd5e1;border-left:5px solid #d97706;border-radius:7px;padding:14px;margin:12px 0;background:#fff}.finding.high{border-left-color:#dc2626}.finding.low{border-left-color:#2563eb}.handled{border-left-color:#059669;background:#f0fdf4}.finding-head{display:flex;justify-content:space-between;gap:16px}.finding-head h4{margin:3px 0}.finding-head>strong{white-space:nowrap}.finding p,.handled p,.evidence-grid blockquote{white-space:normal;overflow-wrap:break-word;word-break:normal}.evidence-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.evidence-grid>div,.coaching,.reviewer-note{background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;padding:11px}.evidence-grid blockquote{margin:6px 0 0}.coaching,.reviewer-note{margin-top:10px}.coaching p,.reviewer-note p{margin:4px 0 10px}.no-findings,.no-handled{display:grid;gap:3px;border:1px solid #86efac;background:#f0fdf4;color:#166534;border-radius:7px;padding:12px}.no-handled{border-color:#cbd5e1;background:#f8fafc;color:#475569}.transcript{white-space:pre-wrap;background:#05080d;color:#e5e7eb;border:1px solid #111827;border-radius:8px;padding:14px;overflow:auto;max-height:700px;overflow-wrap:break-word;word-break:normal}.search-row{display:grid;grid-template-columns:minmax(220px,380px) auto auto auto;gap:8px;align-items:center;margin:10px 0}.search-row input,.search-row button{border:1px solid #d8dee6;border-radius:7px;padding:8px 10px}a{color:#0f766e;font-weight:800}mark{background:#fde68a;color:#111827}mark.active{background:#fb923c}@media(max-width:720px){.page{padding:12px}.evidence-grid{grid-template-columns:1fr}.agent-section>summary,.finding-head{align-items:flex-start;flex-wrap:wrap}.agent-section>summary em{width:100%;margin-left:0}.search-row{grid-template-columns:1fr 1fr}.search-row input,.search-row span{grid-column:1/-1}}@media print{body{background:#fff}.page{padding:12px}.agent-section{border:0;padding:0}.search-row{display:none}.transcript{max-height:none;background:#fff;color:#17202a;border-color:#d8dee6}}</style></head><body><div class="page"><div class="hero"><h1>CompassAi Missed Opportunities Report</h1><p>Generated ${escapeHtml(new Date().toLocaleString())}. Transcript-supported missed opportunities and effective objection handling for non-booked calls.</p></div><div class="summary"><div class="card"><span>Analyzed calls</span><strong>${analyzed.length}</strong></div><div class="card"><span>Open findings</span><strong>${total}</strong></div><div class="card"><span>Handled well</span><strong>${handledTotal}</strong></div><div class="card"><span>High severity</span><strong>${high}</strong></div><div class="card"><span>Per non-booked call</span><strong>${aggregate.opportunitiesPerNonBookedCall.toFixed(1)}</strong></div></div><h2>Most common situations</h2><div class="table-wrap"><table><thead><tr><th>Opportunity type</th><th>Count</th></tr></thead><tbody>${commonTypes || '<tr><td colspan="2">No supported missed opportunities.</td></tr>'}</tbody></table></div><h2>Call reviews by agent</h2>${agentSections || "<p>No missed-opportunity analyses are available.</p>"}</div><script>(function(){function esc(s){return s.replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}var state={};document.querySelectorAll('.transcript').forEach(function(t){state[t.id]={raw:t.textContent||'',active:0,matches:[]}});function paint(id,q){var t=document.getElementById(id),s=state[id],count=document.querySelector('[data-count="'+id+'"]');if(!t||!s)return;if(!q){s.matches=[];t.textContent=s.raw;if(count)count.textContent='0 matches';return}var rx=new RegExp(q.replace(/[-\/\\^$*+?.()|[\]{}]/g,'\\$&'),'gi'),i=0;s.matches=[];t.innerHTML=esc(s.raw).replace(rx,function(m){var cls=i===s.active?' active':'';s.matches.push(i++);return '<mark class="'+cls.trim()+'">'+esc(m)+'</mark>'});if(count)count.textContent=s.matches.length?((s.active+1)+'/'+s.matches.length+' matches'):'0 matches'}document.querySelectorAll('.search').forEach(function(input){input.addEventListener('input',function(){var id=input.dataset.target;state[id].active=0;paint(id,input.value)})});document.querySelectorAll('[data-prev],[data-next]').forEach(function(btn){btn.addEventListener('click',function(){var id=btn.getAttribute('data-prev')||btn.getAttribute('data-next'),input=document.querySelector('[data-target="'+id+'"]'),s=state[id];if(!input||!s||!s.matches.length)return;s.active=(s.active+(btn.hasAttribute('data-prev')?-1:1)+s.matches.length)%s.matches.length;paint(id,input.value)})})})();</script></body></html>`;
}

function TrialGate() {
  return (
    <main className="trial-gate">
      <div className="trial-gate-card">
        <span className="marketing-eyebrow"><Clock3 size={16} /> CompassAi free trial</span>
        <h1>Your trial has ended.</h1>
        <p>Start a new 12-hour workspace trial to keep turning customer conversations into clear coaching actions.</p>
        <div className="trial-gate-actions"><a className="primary marketing-button" href="/">Create a new account <ArrowRightLeft size={17} /></a><a className="auth-secondary-button" href="/login">Sign in</a></div>
        <small className="auth-local-note">Accounts are browser-local in this version.</small>
      </div>
    </main>
  );
}

export function CompassAiShell({ userEmail }: { userEmail: string }) {
  const [view, setView] = useState<AppView>("jobs");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [scorecards, setScorecards] = useState<ScorecardLibrary | null>(null);
  const [selectedResultId, setSelectedResultId] = useState("");
  const [status, setStatus] = useState("Loading CompassAi...");
  const [cloudStatus, setCloudStatus] = useState("Not checked yet");
  const [cloudCheckedAt, setCloudCheckedAt] = useState("");
  const [error, setError] = useState("");
  const [files, setFiles] = useState<FileList | null>(null);
  const [mirrorText, setMirrorText] = useState("");
  const [mirrorLeads, setMirrorLeads] = useState<MirrorLead[]>([]);
  const [reportHtml, setReportHtml] = useState("");
  const [busy, setBusy] = useState(false);
  const [openaiApiKey, setOpenaiApiKey] = useState("");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [scorecardEditor, setScorecardEditor] = useState("");
  const [scorecardName, setScorecardName] = useState("");
  const [rubricRows, setRubricRows] = useState<RubricRow[]>([]);
  const [transcriptionModel, setTranscriptionModel] = useState(DEFAULT_TRANSCRIPTION_MODEL);
  const [qaModel, setQaModel] = useState(DEFAULT_QA_MODEL);
  const [availableQaModels, setAvailableQaModels] = useState<string[]>([]);
  const [modelAvailabilityStatus, setModelAvailabilityStatus] = useState("Run the connection test to verify model access.");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [analysisMode, setAnalysisMode] = useState<AnalysisMode>("missed_opportunities");
  const [modeTransition, setModeTransition] = useState<AnalysisMode | null>(null);
  const [editingScorecardId, setEditingScorecardId] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [hoursSavedSeconds, setHoursSavedSeconds] = useState(0);
  const [estimatedSpendUsd, setEstimatedSpendUsd] = useState(0);
  const [estimatedGradingSpendUsd, setEstimatedGradingSpendUsd] = useState(0);
  const [estimatedTranscriptionSpendUsd, setEstimatedTranscriptionSpendUsd] = useState(0);
  const [selectedAudioSeconds, setSelectedAudioSeconds] = useState(0);
  const [durationChecking, setDurationChecking] = useState(false);
  const [learningState, setLearningState] = useState<LearningStoreState>(emptyLearningState());
  const [learningEditDraft, setLearningEditDraft] = useState<LearningCorrectionDraft | null>(null);
  const [trialActive, setTrialActive] = useState(false);
  const [trialExpiresAt, setTrialExpiresAt] = useState("");
  const [accountEmail, setAccountEmail] = useState("");
  const scorecardEditorRef = useRef<HTMLDivElement | null>(null);
  const scorecardNameInputRef = useRef<HTMLInputElement | null>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const modeTransitionTimerRef = useRef<number | null>(null);

  const results = useMemo(() => jobs.flatMap((job) => job.results.map((result) => ({ job, result }))), [jobs]);
  const selected = results.find((item) => item.result.result_id === selectedResultId) ?? results[0];
  const reportableResults = results.filter(({ result }) => analysisMode === "qa"
    ? Boolean(result.qa_overrides?.length || result.analysis.rows?.length)
    : Boolean(result.missed_opportunity_analysis));
  const selectedCostEstimate = useMemo(
    () => estimatedSessionCost(transcriptionModel, qaModel, selectedAudioSeconds),
    [qaModel, selectedAudioSeconds, transcriptionModel],
  );

  const updateLocation = useCallback((nextView: AppView, resultId = "", mode: "push" | "replace" = "push") => {
    const url = new URL(window.location.href);
    url.searchParams.set("view", nextView);
    if (nextView === "review" && resultId) url.searchParams.set("result", resultId);
    else url.searchParams.delete("result");
    window.history[mode === "push" ? "pushState" : "replaceState"]({}, "", url);
  }, []);

  const focusReview = useCallback(() => {
    window.setTimeout(() => {
      reviewHeadingRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      reviewHeadingRef.current?.focus({ preventScroll: true });
    }, 60);
  }, []);

  const openReview = useCallback((resultId: string, mode: "push" | "replace" = "push") => {
    if (!results.some(({ result }) => result.result_id === resultId)) return;
    setSelectedResultId(resultId);
    setView("review");
    setSidebarOpen(false);
    updateLocation("review", resultId, mode);
    focusReview();
  }, [focusReview, results, updateLocation]);

  const navigateToView = useCallback((nextView: AppView, mode: "push" | "replace" = "push") => {
    if (nextView === "review" && results.length) {
      openReview(selectedResultId && results.some(({ result }) => result.result_id === selectedResultId) ? selectedResultId : results[0].result.result_id, mode);
      return;
    }
    setView(nextView);
    setSidebarOpen(false);
    updateLocation(nextView, "", mode);
  }, [openReview, results, selectedResultId, updateLocation]);

  function focusScorecardEditor() {
    window.setTimeout(() => {
      scorecardEditorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      scorecardNameInputRef.current?.focus({ preventScroll: true });
      scorecardNameInputRef.current?.select();
    }, 80);
  }

  const persistJobs = useCallback((next: Job[]) => {
    setJobs(next);
    window.localStorage.setItem(JOB_STORAGE, JSON.stringify(next));
  }, []);

  const persistScorecards = useCallback((next: ScorecardLibrary) => {
    const normalized = normalizeScorecardLibrary(next);
    setScorecards(normalized);
    window.localStorage.setItem(SCORECARD_STORAGE, JSON.stringify(normalized));
    setStatus(`Scorecard library saved: ${normalized.scorecards.length} scorecard(s).`);
  }, []);

  const persistLearning = useCallback(async (next: LearningStoreState) => {
    setLearningState(next);
    await saveLearningState(next);
  }, []);

  const refresh = useCallback(async () => {
    const stored = window.localStorage.getItem(JOB_STORAGE);
    if (stored) {
      const parsed = JSON.parse(stored) as Job[];
      const hardened = parsed.map((job) => ({ ...job, results: job.results.map(hardenStoredResult) }));
      setJobs(hardened);
      window.localStorage.setItem(JOB_STORAGE, JSON.stringify(hardened));
    }
    const key = cleanApiKey(window.localStorage.getItem(OPENAI_KEY_STORAGE) ?? "");
    if (key) window.localStorage.setItem(OPENAI_KEY_STORAGE, key);
    setOpenaiApiKey(key);
    setApiKeyDraft(key);
    setTranscriptionModel(validTranscriptionModel(window.localStorage.getItem(TRANSCRIPTION_MODEL_STORAGE) || DEFAULT_TRANSCRIPTION_MODEL));
    setQaModel(validQaModel(window.localStorage.getItem(QA_MODEL_STORAGE) || DEFAULT_QA_MODEL));
    setTheme(window.localStorage.getItem(THEME_STORAGE) === "dark" ? "dark" : "light");
    // The SaaS workspace is focused on conversation insights; legacy QA mode remains
    // available to stored reports but is no longer exposed as a product surface.
    setAnalysisMode("missed_opportunities");
    try {
      const account = currentAccount();
      const expiresAt = account?.trialExpiresAt || "";
      const active = Boolean(account && expiresAt && new Date(expiresAt).getTime() > Date.now());
      setAccountEmail(account?.email || "");
      setTrialActive(active);
      setTrialExpiresAt(expiresAt);
    } catch {
      setAccountEmail("");
      setTrialActive(false);
      setTrialExpiresAt("");
    }
    try {
      setLearningState(await loadLearningState());
    } catch (caught) {
      setError(`Verified learning could not be loaded: ${caught instanceof Error ? caught.message : String(caught)}`);
    }
    setStatus(key ? "OpenAI key saved in this browser" : "Paste your OpenAI API key in Settings");
    setCloudStatus(key ? "Saved key; run connection test" : "No OpenAI key saved");
    setHydrated(true);
  }, []);

  useEffect(() => {
    refresh();
    fetch("/qa_scorecards.json")
      .then((response) => response.json())
      .then((library: ScorecardLibrary) => {
        const stored = window.localStorage.getItem(SCORECARD_STORAGE);
        const normalized = normalizeScorecardLibrary(stored ? JSON.parse(stored) : library);
        setScorecards(normalized);
        if (stored) window.localStorage.setItem(SCORECARD_STORAGE, JSON.stringify(normalized));
      })
      .catch((caught) => setError(`Scorecards failed to load: ${caught instanceof Error ? caught.message : String(caught)}`));
  }, [refresh]);

  useEffect(() => {
    if (!scorecards?.scorecards.length) return;
    const selected = scorecards.scorecards.find((entry) => entry.id === editingScorecardId) ?? activeScorecard(scorecards);
    setEditingScorecardId(selected?.id ?? "");
    setScorecardName(selected?.name ?? "");
    setRubricRows(rubricRowsFromEntry(selected));
    setScorecardEditor(JSON.stringify(selected?.bundle ?? {}, null, 2));
  }, [scorecards?.active_scorecard_id]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_STORAGE, theme);
  }, [theme]);

  useEffect(() => () => {
    if (modeTransitionTimerRef.current !== null) window.clearTimeout(modeTransitionTimerRef.current);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const selectedFiles = files ? Array.from(files) : [];
    if (!selectedFiles.length) {
      setSelectedAudioSeconds(0);
      setDurationChecking(false);
      return;
    }
    setDurationChecking(true);
    Promise.all(selectedFiles.map(audioDuration)).then((durations) => {
      if (cancelled) return;
      setSelectedAudioSeconds(durations.reduce((sum, duration) => sum + duration, 0));
      setDurationChecking(false);
    });
    return () => { cancelled = true; };
  }, [files]);

  useEffect(() => {
    if (!hydrated) return;
    let stored: { seconds: number; resultIds: string[] } = { seconds: 0, resultIds: [] };
    try {
      const raw = window.localStorage.getItem(HOURS_SAVED_STORAGE);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<typeof stored> | null;
        if (parsed && typeof parsed === "object") {
          stored = {
            seconds: Number(parsed.seconds) || 0,
            resultIds: Array.isArray(parsed.resultIds) ? parsed.resultIds : [],
          };
        }
      }
    } catch {
      // Rebuild a damaged local counter from the completed results still in this browser.
    }
    const resultIds = new Set(Array.isArray(stored.resultIds) ? stored.resultIds : []);
    let seconds = Number.isFinite(stored.seconds) ? Math.max(0, stored.seconds) : 0;
    jobs.flatMap((job) => job.results).forEach((result) => {
      if (resultIds.has(result.result_id)) return;
      resultIds.add(result.result_id);
      seconds += Math.max(0, Number(result.duration_seconds) || 0);
    });
    const next = { seconds, resultIds: Array.from(resultIds) };
    window.localStorage.setItem(HOURS_SAVED_STORAGE, JSON.stringify(next));
    setHoursSavedSeconds(seconds);
  }, [hydrated, jobs]);

  useEffect(() => {
    if (!hydrated) return;
    type SpendSnapshot = { total: number; transcription: number; grading: number };
    let stored: { usd: number; transcriptionUsd: number; gradingUsd: number; resultCosts: Record<string, SpendSnapshot> } = { usd: 0, transcriptionUsd: 0, gradingUsd: 0, resultCosts: {} };
    try {
      const raw = window.localStorage.getItem(SPEND_STORAGE);
      if (raw) stored = { ...stored, ...JSON.parse(raw) };
    } catch {
      // Rebuild from cost snapshots still stored with completed results.
    }
    const resultCosts = stored.resultCosts && typeof stored.resultCosts === "object" ? { ...stored.resultCosts } : {};
    let usd = Number.isFinite(stored.usd) ? Math.max(0, stored.usd) : 0;
    let transcriptionUsd = Number.isFinite(stored.transcriptionUsd) ? Math.max(0, stored.transcriptionUsd) : 0;
    let gradingUsd = Number.isFinite(stored.gradingUsd) ? Math.max(0, stored.gradingUsd) : 0;
    jobs.flatMap((job) => job.results).forEach((result) => {
      const current: SpendSnapshot = {
        total: Math.max(0, Number(result.estimated_total_cost_usd) || 0),
        transcription: Math.max(0, Number(result.estimated_transcription_cost_usd) || 0),
        grading: Math.max(0, Number(result.estimated_grading_cost_usd) || 0),
      };
      const prior = resultCosts[result.result_id];
      const accounted: SpendSnapshot = typeof prior === "number"
        ? { total: Math.max(0, prior), transcription: 0, grading: 0 }
        : { total: Math.max(0, prior?.total || 0), transcription: Math.max(0, prior?.transcription || 0), grading: Math.max(0, prior?.grading || 0) };
      if (current.total > accounted.total) usd += current.total - accounted.total;
      if (current.transcription > accounted.transcription) transcriptionUsd += current.transcription - accounted.transcription;
      if (current.grading > accounted.grading) gradingUsd += current.grading - accounted.grading;
      resultCosts[result.result_id] = {
        total: Math.max(current.total, accounted.total),
        transcription: Math.max(current.transcription, accounted.transcription),
        grading: Math.max(current.grading, accounted.grading),
      };
    });
    window.localStorage.setItem(SPEND_STORAGE, JSON.stringify({ usd, transcriptionUsd, gradingUsd, resultCosts }));
    setEstimatedSpendUsd(usd);
    setEstimatedTranscriptionSpendUsd(transcriptionUsd);
    setEstimatedGradingSpendUsd(gradingUsd);
  }, [hydrated, jobs]);

  useEffect(() => {
    if (!hydrated) return;
    const applyUrl = (replaceStale = false) => {
      const params = new URLSearchParams(window.location.search);
      const requestedView = params.get("view") as AppView | null;
      const validViews: AppView[] = ["jobs", "review", "mirrorcxt", "settings"];
      const requestedNextView = requestedView && validViews.includes(requestedView) ? requestedView : "jobs";
      const nextView = requestedNextView;
      if (nextView === "review") {
        const requestedResult = params.get("result") || "";
        const match = results.find(({ result }) => result.result_id === requestedResult);
        const fallback = match ?? results[0];
        if (fallback) {
          setSelectedResultId(fallback.result.result_id);
          setView("review");
          if (!match && replaceStale) updateLocation("review", fallback.result.result_id, "replace");
          return;
        }
        setView("jobs");
        if (replaceStale) updateLocation("jobs", "", "replace");
        return;
      }
      setView(nextView);
      if (nextView !== requestedNextView && replaceStale) updateLocation(nextView, "", "replace");
    };
    applyUrl(true);
    const onPopState = () => applyUrl(true);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [analysisMode, hydrated, results, updateLocation]);

  async function upload() {
    if (!files?.length || !scorecards) return;
    if (!cleanApiKey(openaiApiKey)) {
      navigateToView("settings");
      setError("Paste and save your OpenAI API key before processing calls.");
      return;
    }
    const { unique: selectedFiles, duplicates: duplicateFiles } = splitDuplicateFiles(
      Array.from(files),
      jobs.flatMap((job) => job.results),
    );
    if (!selectedFiles.length) {
      setStatus(`Skipped ${duplicateFiles.length} duplicate file${duplicateFiles.length === 1 ? "" : "s"}. Nothing new was sent to OpenAI.`);
      setError("");
      return;
    }
    setBusy(true);
    setError("");
    const job: Job = {
      job_id: uuid(),
      status: "running",
      message: "Preparing recordings for cloud transcription...",
      progress: 0.02,
      percent: 2,
      elapsed_seconds: 0,
      eta_seconds: undefined,
      source_files: selectedFiles.map((file) => file.name),
      results: [],
    };
    let nextJobs = [job, ...jobs];
    persistJobs(nextJobs);
    const started = Date.now();
    try {
      for (const [index, file] of selectedFiles.entries()) {
        const update = (patch: Partial<Job>) => {
          const elapsed = Math.round((Date.now() - started) / 1000);
          const nextProgress = Math.max(0.01, Math.min(1, patch.progress ?? nextJobs.find((candidate) => candidate.job_id === job.job_id)?.progress ?? 0.01));
          const eta = nextProgress > 0.03 && nextProgress < 0.99 ? Math.max(1, Math.round((elapsed / nextProgress) - elapsed)) : patch.eta_seconds;
          nextJobs = nextJobs.map((candidate) =>
            candidate.job_id === job.job_id
              ? { ...candidate, ...patch, elapsed_seconds: elapsed, eta_seconds: eta }
              : candidate,
          );
          persistJobs(nextJobs);
        };
        update({
          message: `Transcribing ${file.name} (${index + 1} of ${selectedFiles.length})...`,
          progress: index / selectedFiles.length + 0.05,
          percent: Math.max(2, Math.round((index / selectedFiles.length) * 100)),
        });
        const browserDuration = await audioDuration(file);
        const transcriptPayload = await transcribeDirect(file, cleanApiKey(openaiApiKey), transcriptionModel);
        if (!transcriptPayload.duration && browserDuration) transcriptPayload.duration = browserDuration;
        const transcriptionUsd = transcriptionCost(transcriptPayload.model_used, transcriptPayload.duration);
        const gradingStarted = Date.now();
        const localIdentity = transcriptIdentity(transcriptPayload.transcript);
        let transfer = normalizeTransfer(undefined, transcriptPayload.transcript, transcriptPayload.duration);
        const resultId = uuid();
        let report = "";
        let result: JobResult;
        if (analysisMode === "missed_opportunities") {
          update({
            message: `Checking missed opportunities for ${file.name} (${index + 1} of ${selectedFiles.length})...`,
            progress: (index + 0.65) / selectedFiles.length,
            percent: Math.round(((index + 0.65) / selectedFiles.length) * 100),
          });
          let opportunityAnalysis: MissedOpportunityAnalysis;
          const opportunityClient = scorecards ? makeRuleAnalysis(transcriptPayload.transcript, scorecards).client : "Unknown client";
          const opportunityCriteria = learningCriteriaForWindows(detectCandidateWindows(transcriptPayload.transcript));
          const missedLearning = buildLearningContext(learningState, {
            workflow: "missed_opportunity",
            client: opportunityClient,
            scorecardId: "opportunity-analysis",
            scorecardName: "Missed Opportunities",
            criteria: opportunityCriteria,
          });
          const handledLearning = buildLearningContext(learningState, {
            workflow: "handled_objection",
            client: opportunityClient,
            scorecardId: "opportunity-analysis",
            scorecardName: "Missed Opportunities",
            criteria: opportunityCriteria,
          });
          const opportunityLearningPrompt = [...missedLearning.prompt, ...handledLearning.prompt].slice(0, 3);
          const opportunityLearningAudit: LearningAudit = {
            revision: learningState.revision,
            consideredIds: [...new Set([...missedLearning.audit.consideredIds, ...handledLearning.audit.consideredIds])],
            suppliedIds: [...new Set([...missedLearning.audit.suppliedIds, ...handledLearning.audit.suppliedIds])].slice(0, 3),
            conflicts: [...new Set([...missedLearning.audit.conflicts, ...handledLearning.audit.conflicts])],
            matchReasons: { ...missedLearning.audit.matchReasons, ...handledLearning.audit.matchReasons },
          };
          try {
            opportunityAnalysis = await missedOpportunityDirect({
              transcript: transcriptPayload.transcript,
              callId: resultId,
              apiKey: cleanApiKey(openaiApiKey),
              model: qaModel,
              transferOccurred: transfer.occurred,
              verifiedCorrections: opportunityLearningPrompt,
            });
          } catch (caught) {
            report = makeErrorReport("Missed-opportunity analysis request", caught, {
              model: qaModel,
              transcript_characters: transcriptPayload.transcript.length,
            });
            opportunityAnalysis = finalizeMissedOpportunityAnalysis({
              transcript: transcriptPayload.transcript,
              callId: resultId,
              selectedModel: qaModel,
              raw: { findings: [] },
              transferOccurred: transfer.occurred,
            });
          }
          result = {
            result_id: resultId,
            analysis_mode: "missed_opportunities",
            file_name: file.name,
            file_size_bytes: file.size,
            transcript_text: transcriptPayload.transcript,
            duration_seconds: transcriptPayload.duration,
            grading_seconds: Math.max(1, Math.round((Date.now() - gradingStarted) / 1000)),
            estimated_transcription_cost_usd: transcriptionUsd,
            estimated_grading_cost_usd: estimatedSessionCost(transcriptPayload.model_used, qaModel, transcriptPayload.duration).gradingUsd,
            estimated_total_cost_usd: estimatedSessionCost(transcriptPayload.model_used, qaModel, transcriptPayload.duration).totalUsd,
            analysis: {
              source: `OpenAI transcription + missed-opportunity analysis via Vercel relay (${qaModel})`,
              agent_name: titleCaseName(opportunityAnalysis.identity?.agentName || localIdentity.agent_name),
              customer_name: titleCaseName(opportunityAnalysis.identity?.customerName || localIdentity.customer_name),
              customer_phone: opportunityAnalysis.identity?.customerPhone || localIdentity.customer_phone,
              transfer,
            },
            missed_opportunity_analysis: opportunityAnalysis,
            learning_revision: learningState.revision,
            learning_audit: opportunityLearningAudit,
            llm_error_report: report,
          };
        } else {
          const ruleAnalysis = makeRuleAnalysis(transcriptPayload.transcript, scorecards, transcriptPayload.duration);
          const qaLearning = buildLearningContext(learningState, {
            workflow: "qa",
            client: ruleAnalysis.client,
            scorecardId: ruleAnalysis.entry.id,
            scorecardName: ruleAnalysis.entry.name,
            criteria: rulesFor(ruleAnalysis.entry, ruleAnalysis.client).map((rule) => rule.name),
          });
          const gradingKey = gradingFingerprint(transcriptPayload.transcript, ruleAnalysis.entry, ruleAnalysis.client, qaModel, qaLearning.audit);
          let qaIdentity = { ...localIdentity };
          let rows = ruleAnalysis.rows;
          let requestedQaModel = qaModel;
          let actualQaModel = "";
          let qaModelFallback = "";
          let modelGradeApplied = false;
          let qaUsage: TokenUsage = { promptTokens: 0, completionTokens: 0 };
          let source = transcriptPayload.chunked
            ? `OpenAI transcription via Vercel relay (${transcriptPayload.chunk_count} audio parts) + browser rule scanner`
            : "OpenAI transcription via Vercel relay + browser rule scanner";
          if (transcriptPayload.model_fallback) source += ` | ${transcriptPayload.model_fallback}`;
          try {
            update({
              message: `Running QA review for ${file.name} (${index + 1} of ${selectedFiles.length})...`,
              progress: (index + 0.65) / selectedFiles.length,
              percent: Math.round(((index + 0.65) / selectedFiles.length) * 100),
            });
            const qa = await qaDirect(transcriptPayload.transcript, ruleAnalysis.entry, ruleAnalysis.client, cleanApiKey(openaiApiKey), qaModel, qaLearning.prompt);
            requestedQaModel = qa.requested_model;
            actualQaModel = qa.actual_model;
            qaModelFallback = qa.model_fallback;
            qaUsage = qa.usage;
            qaIdentity = {
              agent_name: titleCaseName(qa.agent_name || localIdentity.agent_name),
              customer_name: titleCaseName(qa.customer_name || localIdentity.customer_name),
              customer_phone: qa.customer_phone || localIdentity.customer_phone,
            };
            transfer = normalizeTransfer(qa.transfer, transcriptPayload.transcript, transcriptPayload.duration);
            if (Array.isArray(qa.rows) && qa.rows.length) {
              modelGradeApplied = true;
              rows = normalizeQaRows(qa.rows, ruleAnalysis.rows, transcriptPayload.transcript, transcriptPayload.duration);
              source = transcriptPayload.chunked
                ? `OpenAI transcription (${transcriptPayload.chunk_count} audio parts) + OpenAI QA via Vercel relay`
                : "OpenAI transcription + OpenAI QA via Vercel relay";
              source += ` (${qa.actual_model})`;
              if (qa.model_fallback) source += ` | Requested ${qa.requested_model}; fallback ${qa.actual_model}`;
            }
          } catch (caught) {
            report = makeErrorReport("Cloud QA model request; browser rule scanner was used", caught, {
              model: qaModel,
              transcript_characters: transcriptPayload.transcript.length,
              scorecard: ruleAnalysis.entry.name,
            });
          }
          result = {
            result_id: resultId,
            grading_fingerprint: modelGradeApplied ? gradingKey : "",
            requested_qa_model: requestedQaModel,
            actual_qa_model: actualQaModel,
            qa_model_fallback: qaModelFallback,
            learning_revision: learningState.revision,
            learning_audit: qaLearning.audit,
            analysis_mode: "qa",
            file_name: file.name,
            file_size_bytes: file.size,
            transcript_text: transcriptPayload.transcript,
            duration_seconds: transcriptPayload.duration,
            grading_seconds: Math.max(1, Math.round((Date.now() - gradingStarted) / 1000)),
            qa_prompt_tokens: qaUsage.promptTokens,
            qa_completion_tokens: qaUsage.completionTokens,
            estimated_transcription_cost_usd: transcriptionUsd,
            estimated_grading_cost_usd: modelGradeApplied
              ? gradingCost(actualQaModel || qaModel, qaUsage)
              : 0,
            estimated_total_cost_usd: transcriptionUsd + (modelGradeApplied
              ? gradingCost(actualQaModel || qaModel, qaUsage)
              : 0),
            analysis: {
              client: ruleAnalysis.client,
              scorecard_name: ruleAnalysis.entry.name,
              source,
              rows,
              agent_name: qaIdentity.agent_name,
              customer_name: qaIdentity.customer_name,
              customer_phone: qaIdentity.customer_phone,
              transfer,
            },
            qa_overrides: editorRows(rows),
            metrics: metrics(rows),
            llm_error_report: report,
          };
        }
        nextJobs = nextJobs.map((candidate) =>
          candidate.job_id === job.job_id
            ? {
                ...candidate,
                results: [...candidate.results, result],
                message: `Finished ${index + 1} of ${selectedFiles.length} recording(s).`,
                progress: (index + 1) / selectedFiles.length,
                percent: Math.round(((index + 1) / selectedFiles.length) * 100),
              }
            : candidate,
        );
        persistJobs(nextJobs);
      }
      nextJobs = nextJobs.map((candidate) =>
        candidate.job_id === job.job_id
          ? { ...candidate, status: "complete", message: `Completed ${selectedFiles.length} file(s)${duplicateFiles.length ? `; skipped ${duplicateFiles.length} duplicate(s)` : ""}.`, progress: 1, percent: 100, eta_seconds: 0 }
          : candidate,
      );
      persistJobs(nextJobs);
      setStatus(`Completed ${selectedFiles.length} file(s)${duplicateFiles.length ? ` and skipped ${duplicateFiles.length} duplicate(s)` : ""}.`);
    } catch (caught) {
      const report = makeErrorReport("Cloud transcription relay workflow", caught, { files: selectedFiles.map((file) => file.name).join(", ") });
      nextJobs = nextJobs.map((candidate) =>
        candidate.job_id === job.job_id ? { ...candidate, status: "failed", message: "Processing failed.", progress: 1, percent: 100, error_report: report } : candidate,
      );
      persistJobs(nextJobs);
      setError(report);
    } finally {
      setBusy(false);
    }
  }

  async function regradeResult(jobId: string, resultId: string, scorecardId: string, options: { force?: boolean; learningState?: LearningStoreState } = {}) {
    const scorecard = scorecards?.scorecards.find((entry) => entry.id === scorecardId);
    const target = jobs.find((job) => job.job_id === jobId)?.results.find((result) => result.result_id === resultId);
    const key = cleanApiKey(openaiApiKey);
    if (!scorecard || !target) {
      setError("The selected call or scorecard is no longer available.");
      return false;
    }
    if (!key) {
      setError("Save an OpenAI API key in Settings before re-grading this call.");
      return false;
    }
    const ruleAnalysis = makeRuleAnalysisForScorecard(target.transcript_text, scorecard, target.duration_seconds ?? 0);
    const effectiveLearningState = options.learningState ?? learningState;
    const learning = buildLearningContext(effectiveLearningState, {
      workflow: "qa",
      client: ruleAnalysis.client,
      scorecardId: scorecard.id,
      scorecardName: scorecard.name,
      criteria: rulesFor(scorecard, ruleAnalysis.client).map((rule) => rule.name),
    });
    const forceRevision = options.force ? (target.force_regrade_revision ?? 0) + 1 : (target.force_regrade_revision ?? 0);
    const gradingKey = gradingFingerprint(target.transcript_text, scorecard, ruleAnalysis.client, qaModel, learning.audit, forceRevision);
    if (!options.force && target.grading_fingerprint === gradingKey && target.analysis.rows?.length) {
      setError("");
      setStatus(`Grade unchanged: ${target.file_name} already uses the same transcript, ${scorecard.name}, and ${qaModelLabel(qaModel)} settings.`);
      return true;
    }
    setBusy(true);
    setError("");
    setStatus(`Re-grading with ${qaModel} using ${learning.audit.suppliedIds.length} verified correction${learning.audit.suppliedIds.length === 1 ? "" : "s"}...`);
    const started = Date.now();
    try {
      const qa = await qaDirect(target.transcript_text, scorecard, ruleAnalysis.client, key, qaModel, learning.prompt);
      if (!Array.isArray(qa.rows) || !qa.rows.length) throw new Error("The cloud QA model returned no scorecard rows.");
      const rows = normalizeQaRows(qa.rows, ruleAnalysis.rows, target.transcript_text, target.duration_seconds ?? 0);
      const localIdentity = transcriptIdentity(target.transcript_text);
      const updated: JobResult = {
        ...target,
        analysis_mode: "qa",
        grading_revision: (target.grading_revision ?? 0) + 1,
        grading_fingerprint: gradingKey,
        learning_revision: effectiveLearningState.revision,
        learning_audit: learning.audit,
        force_regrade_revision: forceRevision,
        requested_qa_model: qa.requested_model,
        actual_qa_model: qa.actual_model,
        qa_model_fallback: qa.model_fallback,
        grading_seconds: Math.max(1, Math.round((Date.now() - started) / 1000)),
        qa_prompt_tokens: (target.qa_prompt_tokens ?? 0) + qa.usage.promptTokens,
        qa_completion_tokens: (target.qa_completion_tokens ?? 0) + qa.usage.completionTokens,
        estimated_grading_cost_usd: (target.estimated_grading_cost_usd ?? 0) + gradingCost(qa.actual_model || qaModel, qa.usage),
        estimated_total_cost_usd: (target.estimated_total_cost_usd ?? target.estimated_transcription_cost_usd ?? 0) + gradingCost(qa.actual_model || qaModel, qa.usage),
        analysis: {
          ...target.analysis,
          client: ruleAnalysis.client,
          scorecard_name: scorecard.name,
          source: qa.model_fallback
            ? `OpenAI QA re-grade via Vercel relay (requested ${qa.requested_model}; fallback ${qa.actual_model})`
            : `OpenAI QA re-grade via Vercel relay (${qa.actual_model})`,
          rows,
          notes: qa.notes || "",
          agent_name: titleCaseName(qa.agent_name || target.analysis.agent_name || localIdentity.agent_name),
          customer_name: titleCaseName(qa.customer_name || target.analysis.customer_name || localIdentity.customer_name),
          customer_phone: qa.customer_phone || target.analysis.customer_phone || localIdentity.customer_phone,
          transfer: normalizeTransfer(qa.transfer, target.transcript_text, target.duration_seconds ?? 0),
        },
        qa_overrides: editorRows(rows),
        metrics: metrics(rows),
        llm_error_report: "",
      };
      const next = jobs.map((job) => job.job_id === jobId
        ? { ...job, results: job.results.map((result) => result.result_id === resultId ? updated : result) }
        : job);
      persistJobs(next);
      await persistLearning(markLearningUsed(effectiveLearningState, learning.audit.suppliedIds));
      setStatus(qa.model_fallback
        ? `Re-graded with fallback ${qa.actual_model}. Selected ${qa.requested_model} failed; details are saved with the call.`
        : `Re-graded ${target.file_name} with ${scorecard.name} using ${qa.actual_model}. No transcription was rerun.`);
      return true;
    } catch (caught) {
      setError(makeErrorReport("QA re-grade request", caught, {
        file: target.file_name,
        scorecard: scorecard.name,
        model: qaModel,
        transcript_characters: target.transcript_text.length,
      }));
      setStatus("Re-grade failed; the existing QA result was left unchanged.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function analyzeMissedOpportunities(jobId: string, resultId: string, options: boolean | { force?: boolean; learningState?: LearningStoreState } = false) {
    const force = typeof options === "boolean" ? options : Boolean(options.force);
    const target = jobs.find((job) => job.job_id === jobId)?.results.find((result) => result.result_id === resultId);
    const key = cleanApiKey(openaiApiKey);
    if (!target) {
      setError("The selected call is no longer available.");
      return false;
    }
    if (!key) {
      setError("Save an OpenAI API key in Settings before analyzing missed opportunities.");
      return false;
    }
    const effectiveLearningState = typeof options === "object" && options.learningState ? options.learningState : learningState;
    const opportunityClient = target.analysis.client || "Unknown client";
    const opportunityCriteria = learningCriteriaForWindows(
      detectCandidateWindows(target.transcript_text),
      target.missed_opportunity_analysis?.findings.map((finding) => finding.type),
    );
    const missedLearning = buildLearningContext(effectiveLearningState, {
      workflow: "missed_opportunity", client: opportunityClient, scorecardId: "opportunity-analysis", scorecardName: "Missed Opportunities", criteria: opportunityCriteria,
    });
    const handledLearning = buildLearningContext(effectiveLearningState, {
      workflow: "handled_objection", client: opportunityClient, scorecardId: "opportunity-analysis", scorecardName: "Missed Opportunities", criteria: opportunityCriteria,
    });
    const suppliedIds = [...new Set([...missedLearning.audit.suppliedIds, ...handledLearning.audit.suppliedIds])].slice(0, 3);
    const learningAudit: LearningAudit = {
      revision: effectiveLearningState.revision,
      consideredIds: [...new Set([...missedLearning.audit.consideredIds, ...handledLearning.audit.consideredIds])],
      suppliedIds,
      conflicts: [...new Set([...missedLearning.audit.conflicts, ...handledLearning.audit.conflicts])],
      matchReasons: { ...missedLearning.audit.matchReasons, ...handledLearning.audit.matchReasons },
    };
    const cacheKey = `${createOpportunityCacheKey(target.transcript_text, qaModel)}:${learningSignature(learningAudit)}`;
    if (!force && target.missed_opportunity_analysis?.cacheKey === cacheKey && target.learning_revision === effectiveLearningState.revision) {
      setStatus("The saved missed-opportunity analysis is already current for this transcript and model.");
      return true;
    }
    setBusy(true);
    setError("");
    setStatus(`Analyzing with ${qaModel} using ${suppliedIds.length} verified correction${suppliedIds.length === 1 ? "" : "s"}...`);
    const started = Date.now();
    try {
      const analysis = await missedOpportunityDirect({
        transcript: target.transcript_text,
        callId: target.result_id,
        apiKey: key,
        model: qaModel,
        previous: target.missed_opportunity_analysis?.findings,
        transferOccurred: target.analysis.transfer?.occurred,
        verifiedCorrections: [...missedLearning.prompt, ...handledLearning.prompt].slice(0, 3),
      });
      analysis.cacheKey = cacheKey;
      const localIdentity = transcriptIdentity(target.transcript_text);
      const updated: JobResult = {
        ...target,
        analysis_mode: "missed_opportunities",
        missed_opportunity_revision: (target.missed_opportunity_revision ?? 0) + 1,
        grading_seconds: Math.max(1, Math.round((Date.now() - started) / 1000)),
        analysis: {
          ...target.analysis,
          source: `Missed-opportunity analysis via Vercel relay (${qaModel})`,
          agent_name: titleCaseName(analysis.identity?.agentName || target.analysis.agent_name || localIdentity.agent_name),
          customer_name: titleCaseName(analysis.identity?.customerName || target.analysis.customer_name || localIdentity.customer_name),
          customer_phone: analysis.identity?.customerPhone || target.analysis.customer_phone || localIdentity.customer_phone,
        },
        missed_opportunity_analysis: analysis,
        learning_revision: effectiveLearningState.revision,
        learning_audit: learningAudit,
        force_regrade_revision: force ? (target.force_regrade_revision ?? 0) + 1 : target.force_regrade_revision,
        llm_error_report: "",
      };
      persistJobs(jobs.map((job) => job.job_id === jobId
        ? { ...job, results: job.results.map((result) => result.result_id === resultId ? updated : result) }
        : job));
      await persistLearning(markLearningUsed(effectiveLearningState, suppliedIds));
      setStatus(`Missed-opportunity analysis complete: ${analysis.summary.total} supported finding${analysis.summary.total === 1 ? "" : "s"}.`);
      return true;
    } catch (caught) {
      setError(makeErrorReport("Missed-opportunity analysis request", caught, {
        file: target.file_name,
        model: qaModel,
        transcript_characters: target.transcript_text.length,
      }));
      setStatus("Missed-opportunity analysis failed; the previous result was left unchanged.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function updateMissedOpportunity(jobId: string, resultId: string, findingId: string, patch: Partial<Pick<MissedOpportunity, "status" | "reviewerNotes">>) {
    setJobs((current) => {
      const next = current.map((job) => {
        if (job.job_id !== jobId) return job;
        return {
          ...job,
          results: job.results.map((result) => {
            if (result.result_id !== resultId || !result.missed_opportunity_analysis) return result;
            const findings = result.missed_opportunity_analysis.findings.map((finding) => finding.id === findingId ? { ...finding, ...patch } : finding);
            return { ...result, missed_opportunity_analysis: { ...result.missed_opportunity_analysis, findings, summary: summarizeMissedOpportunities(findings) } };
          }),
        };
      });
      window.localStorage.setItem(JOB_STORAGE, JSON.stringify(next));
      return next;
    });
  }

  async function saveVerifiedCorrection(draft: LearningCorrectionDraft) {
    if (!draft.criterion.trim() || !draft.correctedAnswer.trim() || !draft.rule.trim()) {
      throw new Error("Criterion, corrected answer, and reviewer rule are required.");
    }
    if (draft.evidence.trim() && !evidenceIsTranscriptBacked(draft.transcript, draft.evidence)) {
      throw new Error("Verified evidence must be copied exactly from this transcript.");
    }
    const next = upsertLearningCorrection(learningState, {
      id: draft.id || `learn-${uuid()}`,
      workflow: draft.workflow,
      scope: draft.scope,
      client: draft.client || "Unknown client",
      scorecardId: draft.scorecardId,
      scorecardName: draft.scorecardName,
      criterion: draft.criterion,
      originalAnswer: draft.originalAnswer,
      correctedAnswer: draft.correctedAnswer,
      evidence: draft.evidence,
      rule: draft.rule,
      transcriptFingerprint: learningHash(draft.transcript),
      model: draft.model,
      enabled: draft.enabled ?? true,
    });
    await persistLearning(next);
    setStatus(`Verified correction saved. Learning revision ${next.revision}.`);
    return next;
  }

  async function toggleLearningCorrection(correction: LearningCorrection) {
    const next = upsertLearningCorrection(learningState, { ...correction, enabled: !correction.enabled });
    await persistLearning(next);
  }

  async function deleteLearningCorrection(id: string) {
    await persistLearning(removeLearningCorrection(learningState, id));
  }

  async function importLearningFile(file: File | null) {
    if (!file) return;
    try {
      const parsed = normalizeLearningImport(JSON.parse(await file.text()));
      const next = { ...parsed, revision: Math.max(parsed.revision, learningState.revision) + 1 };
      await persistLearning(next);
      setStatus(`Imported ${next.corrections.length} verified correction(s).`);
    } catch (caught) {
      setError(`Could not import learning library: ${caught instanceof Error ? caught.message : String(caught)}`);
    }
  }

  function removeJob(jobId: string) {
    persistJobs(jobs.filter((job) => job.job_id !== jobId));
  }

  function removeResult(jobId: string, resultId: string) {
    const next = jobs.flatMap((job) => {
      if (job.job_id !== jobId) return [job];
      const remaining = job.results.filter((result) => result.result_id !== resultId);
      return remaining.length || job.status !== "complete" ? [{ ...job, results: remaining }] : [];
    });
    persistJobs(next);
    if (selectedResultId === resultId) setSelectedResultId(next.flatMap((job) => job.results)[0]?.result_id ?? "");
  }

  function parseMirror(value = mirrorText) {
    const leads = parseMirrorText(value);
    setMirrorLeads(leads);
    setStatus(`Imported ${leads.length} MirrorCXT lead(s).`);
  }

  async function importMirrorFile(file: File | null) {
    if (!file) return;
    const text = await file.text();
    setMirrorText(text);
    parseMirror(text);
  }

  async function importScorecardFile(file: File | null) {
    if (!file || !scorecards) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const incoming: ScorecardEntry[] = Array.isArray(parsed.scorecards)
        ? parsed.scorecards
        : [{ id: parsed.id || parsed.name || file.name, name: parsed.name || parsed.bundle?.name || file.name, bundle: parsed.bundle ?? parsed }];
      persistScorecards({
        active_scorecard_id: incoming[0]?.id ?? scorecards.active_scorecard_id,
        scorecards: [...scorecards.scorecards, ...incoming],
      });
    } catch (caught) {
      setError(`Could not import scorecard JSON: ${caught instanceof Error ? caught.message : String(caught)}`);
    }
  }

  function activateScorecard(scorecardId: string) {
    if (!scorecards) return;
    persistScorecards({ ...scorecards, active_scorecard_id: scorecardId });
  }

  function editScorecard(scorecardId: string) {
    const entry = scorecards?.scorecards.find((item) => item.id === scorecardId);
    if (!entry) return;
    navigateToView("scorecards");
    setEditingScorecardId(entry.id);
    setScorecardName(entry.name);
    setRubricRows(rubricRowsFromEntry(entry));
    setScorecardEditor(JSON.stringify(entry.bundle, null, 2));
    focusScorecardEditor();
  }

  function saveScorecardEdit(mode: "update" | "add") {
    if (!scorecards) return;
    try {
      const original = JSON.parse(scorecardEditor || "{}");
      const bundle = bundleFromRubricRows(original, scorecardName.trim() || original.name || "Unnamed scorecard", rubricRows);
      const entry: ScorecardEntry = {
        id: mode === "update" && editingScorecardId ? editingScorecardId : `${bundle.name || "scorecard"}-${Date.now()}`,
        name: scorecardName.trim() || bundle.name || "Unnamed scorecard",
        bundle,
      };
      const next = mode === "update"
        ? scorecards.scorecards.map((item) => (item.id === editingScorecardId ? entry : item))
        : [...scorecards.scorecards, entry];
      persistScorecards({ active_scorecard_id: entry.id, scorecards: next });
      setEditingScorecardId(entry.id);
      setScorecardEditor(JSON.stringify(bundle, null, 2));
    } catch (caught) {
      setError(`Could not save scorecard: ${caught instanceof Error ? caught.message : String(caught)}`);
    }
  }

  function updateRubricRow(rowId: string, patch: Partial<RubricRow>) {
    setRubricRows((current) => current.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
  }

  function addRubricRow() {
    const previous = rubricRows.at(-1);
    setRubricRows((current) => [
      ...current,
      makeRubricRow(previous?.client_name || scorecardName || "", previous?.client_aliases || scorecardName || "", undefined, false),
    ]);
  }

  function duplicateRubricRow(row: RubricRow) {
    setRubricRows((current) => [...current, { ...row, id: uuid(), qualifier_name: `${row.qualifier_name} copy` }]);
  }

  function removeRubricRow(rowId: string) {
    setRubricRows((current) => (current.length > 1 ? current.filter((row) => row.id !== rowId) : current));
  }

  function deleteScorecard(scorecardId: string) {
    if (!scorecards || scorecards.scorecards.length <= 1) return;
    const next = scorecards.scorecards.filter((entry) => entry.id !== scorecardId);
    persistScorecards({ active_scorecard_id: next[0]?.id, scorecards: next });
  }

  function resetBundledScorecards() {
    fetch("/qa_scorecards.json")
      .then((response) => response.json())
      .then((library: ScorecardLibrary) => {
        window.localStorage.removeItem(SCORECARD_STORAGE);
        setScorecards(normalizeScorecardLibrary(library));
        setStatus("Restored bundled scorecards.");
      })
      .catch((caught) => setError(`Could not restore bundled scorecards: ${caught instanceof Error ? caught.message : String(caught)}`));
  }

  function exportReport() {
    const html = analysisMode === "missed_opportunities"
      ? makeMissedOpportunityReport(reportableResults.map((item) => item.result), mirrorLeads)
      : makeReport(reportableResults.map((item) => item.result), mirrorLeads);
    setReportHtml(html);
    setStatus(`${analysisMode === "qa" ? "QA" : "Missed opportunities"} report generated in browser.`);
  }

  function changeAnalysisMode(nextMode: AnalysisMode) {
    if (nextMode === analysisMode) return;
    if (modeTransitionTimerRef.current !== null) window.clearTimeout(modeTransitionTimerRef.current);
    setModeTransition(nextMode);
    setAnalysisMode(nextMode);
    window.localStorage.setItem(ANALYSIS_MODE_STORAGE, nextMode);
    setReportHtml("");
    setError("");
    setStatus(nextMode === "qa"
      ? "Call QA mode active. Booked calls use client-specific rules."
      : "Missed Opportunities Mode active. Non-booked calls use universal opportunity analysis.");
    modeTransitionTimerRef.current = window.setTimeout(() => {
      setModeTransition(null);
      modeTransitionTimerRef.current = null;
    }, 720);
  }

  function saveOpenAiKey() {
    const trimmed = cleanApiKey(apiKeyDraft);
    window.localStorage.setItem(OPENAI_KEY_STORAGE, trimmed);
    setOpenaiApiKey(trimmed);
    setApiKeyDraft(trimmed);
    setStatus(trimmed ? "OpenAI key saved in this browser" : "Paste your OpenAI API key in Settings");
    setCloudStatus(trimmed ? "Saved key; run connection test" : "No OpenAI key saved");
    setAvailableQaModels([]);
    setModelAvailabilityStatus(trimmed ? "Run the connection test to verify model access." : "Save an API key to check model access.");
    setError("");
  }

  function clearOpenAiKey() {
    window.localStorage.removeItem(OPENAI_KEY_STORAGE);
    setApiKeyDraft("");
    setOpenaiApiKey("");
    setAvailableQaModels([]);
    setModelAvailabilityStatus("Save an API key to check model access.");
    setStatus("Paste your OpenAI API key in Settings");
    setCloudStatus("No OpenAI key saved");
  }

  function signOut() {
    signOutAccount();
    window.location.assign("/login");
  }

  function saveModelSettings() {
    const savedTranscriptionModel = validTranscriptionModel(transcriptionModel);
    const savedQaModel = validQaModel(qaModel);
    window.localStorage.setItem(TRANSCRIPTION_MODEL_STORAGE, savedTranscriptionModel);
    window.localStorage.setItem(QA_MODEL_STORAGE, savedQaModel);
    setTranscriptionModel(savedTranscriptionModel);
    setQaModel(savedQaModel);
    setStatus(`Model settings saved: ${savedTranscriptionModel} transcription, ${savedQaModel} QA.`);
  }

  async function testOpenAiConnection() {
    const key = cleanApiKey(openaiApiKey);
    if (!key) {
      setCloudStatus("No OpenAI key saved");
      navigateToView("settings");
      return;
    }
    setCloudStatus(`Checking ${qaModelLabel(qaModel)}...`);
    setCloudCheckedAt(new Date().toLocaleTimeString());
    try {
      const modelsResponse = await fetch("/api/openai/models", { headers: { Authorization: `Bearer ${key}` } });
      const modelsText = await modelsResponse.text();
      if (!modelsResponse.ok) throw new Error(`Model access HTTP ${modelsResponse.status}: ${modelsText.slice(0, 300)}`);
      const modelsPayload = JSON.parse(modelsText) as { models?: string[] };
      const accessible = QA_MODELS.filter((model) => (modelsPayload.models ?? []).includes(model));
      setAvailableQaModels(accessible);
      setModelAvailabilityStatus(accessible.length
        ? `${accessible.length} compatible model${accessible.length === 1 ? "" : "s"} available for this API key.`
        : "OpenAI returned no compatible CompassAi grading models for this key.");

      const tested = await requestChatModel(key, qaModel, {
        messages: [{ role: "user", content: "Reply with OK only." }],
      });
      if (tested.fallbackReason) {
        setCloudStatus(`Fallback active: requested ${tested.requestedModel}, actual ${tested.actualModel}`);
        setError(makeErrorReport("Cloud LLM selected-model check", tested.fallbackReason, {
          selected_model: tested.requestedModel,
          actual_model: tested.actualModel,
          fallback_model: DEFAULT_QA_MODEL,
        }));
      } else {
        setCloudStatus(`Online: requested ${tested.requestedModel}, actual ${tested.actualModel}`);
        setError("");
      }
    } catch (caught) {
      const report = makeErrorReport("Cloud LLM live connection check", caught, { selected_model: qaModel || DEFAULT_QA_MODEL });
      setCloudStatus("Offline or rejected by OpenAI relay");
      setModelAvailabilityStatus("Model availability check failed. See the error report.");
      setError(report);
    }
  }

  function clearJobs() {
    persistJobs([]);
    setSelectedResultId("");
    setReportHtml("");
    navigateToView("jobs", "replace");
  }

  if (hydrated && !trialActive) {
    return <TrialGate />;
  }

  const navItems: { id: AppView; label: string; icon: typeof AudioLines }[] = [
    { id: "jobs", label: "Jobs", icon: AudioLines },
    { id: "review", label: "Review", icon: ClipboardCheck },
    { id: "mirrorcxt", label: "MirrorCXT", icon: Users },
    { id: "settings", label: "Settings", icon: Settings },
  ];
  const viewMeta: Record<AppView, { title: string; description: string }> = {
    jobs: analysisMode === "qa"
      ? { title: "Call processing", description: "Upload recordings, monitor live progress, and open completed QA reviews." }
      : { title: "Opportunity processing", description: "Analyze non-booked calls for conservative, transcript-supported coaching opportunities." },
    review: analysisMode === "qa"
      ? { title: "QA review", description: "Verify evidence, adjust qualifier decisions, and finalize each call." }
      : { title: "Missed opportunity review", description: "Review supported findings, dismiss false positives, and record coaching follow-up." },
    scorecards: { title: "Rules library", description: "Manage client detection and grading rules." },
    mirrorcxt: { title: "MirrorCXT matching", description: "Import saved leads to add customer context and Clover links to matching calls." },
    settings: { title: "Workspace settings", description: "Manage appearance, cloud AI access, models, and browser-stored data." },
  };

  return (
    <div className="app-shell" data-analysis-mode={analysisMode} data-mode-transition={modeTransition ? "active" : "idle"}>
      {modeTransition && (
        <div className="mode-transition-toast" role="status" aria-live="polite">
          <span className="mode-transition-icon">{modeTransition === "qa" ? <ClipboardCheck size={20} /> : <Target size={20} />}</span>
          <span><small>Workspace changed</small><strong>{modeTransition === "qa" ? "Call QA" : "Missed Opportunities"}</strong></span>
        </div>
      )}
      {sidebarOpen && <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}
      <aside className={`app-sidebar ${sidebarOpen ? "open" : ""}`}>
        <div className="brand">
          <img src="/logo512.png" alt="" />
          <div>
            <h1>CompassAi</h1>
            <span className="version-label">Version {APP_VERSION}</span>
            <p>{accountEmail || userEmail}</p>
          </div>
          <button className="icon-button sidebar-close" aria-label="Close navigation" onClick={() => setSidebarOpen(false)}><X size={18} /></button>
        </div>
        <nav className="app-nav" aria-label="Workspace navigation">
          {navItems.map(({ id, label, icon: Icon }) => (
            <button key={id} data-testid={`nav-${id}`} className={view === id ? "active" : ""} onClick={() => navigateToView(id)}>
              <Icon size={18} />
              <span>{label}</span>
              {id === "review" && results.length > 0 && <small>{results.length}</small>}
            </button>
          ))}
        </nav>
        <section className="side-card status-card">
          <div className="side-card-title"><Bot size={16} /><span>Cloud LLM</span></div>
          <strong>{cloudStatus}</strong>
          {cloudCheckedAt && <p>Last checked {cloudCheckedAt}</p>}
          <button onClick={testOpenAiConnection} disabled={busy || !cleanApiKey(openaiApiKey)}><RefreshCw size={15} /> Test connection</button>
        </section>
        <section className="side-card trial-status-card">
          <div className="side-card-title"><Clock3 size={16} /><span>Free trial</span></div>
          <strong>Active for 12 hours</strong>
          <p>{trialExpiresAt ? `Ends ${new Date(trialExpiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Your workspace is ready."}</p>
          <button onClick={signOut}>Sign out</button>
        </section>
        <section className="side-card hours-saved-card" title="One hour is credited for each hour of completed call audio processed by CompassAi.">
          <div className="side-card-title"><Clock3 size={16} /><span>Time saved</span></div>
          <strong>Hours saved, using CompassAi: {(hoursSavedSeconds / 3600).toFixed(1)}</strong>
          <p>Saved only in this browser.</p>
        </section>
        <section className="side-card spend-card" title="Estimated from OpenAI's published model rates and usage returned by completed QA requests. Your OpenAI invoice is authoritative.">
          <div className="side-card-title"><Gauge size={16} /><span>Estimated API spend</span></div>
          <strong>{formatUsd(estimatedSpendUsd)}</strong>
          <div className="spend-breakdown"><span>Grading {formatUsd(estimatedGradingSpendUsd)}</span><span>Transcription {formatUsd(estimatedTranscriptionSpendUsd)}</span></div>
          <p>Tracked in this browser. OpenAI billing is authoritative.</p>
        </section>
      </aside>
      <main>
        <header className="topbar">
          <button className="icon-button menu-button" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}><Menu size={20} /></button>
          <div className="topbar-copy">
            <span className="eyebrow">CompassAi {analysisMode === "qa" ? "QA workstation" : "sales coaching"}</span>
            <h2>{viewMeta[view].title}</h2>
            <p>{viewMeta[view].description}</p>
          </div>
          <div className="topbar-controls">
            <span className="trial-chip"><Clock3 size={15} /> 12-hour trial</span>
            <button className="topbar-action" onClick={refresh} disabled={busy}><RefreshCw size={16} /> Refresh</button>
          </div>
        </header>
        <div className="mode-context" role="note">
          <span className="mode-context-icon"><Target size={18} /></span>
          <div><strong>Conversation insights mode</strong><span>Transcript-supported coaching for every customer conversation</span></div>
          <span className="mode-context-state"><i /> Insights active</span>
        </div>
        {status && <div className="notice status-notice" role="status"><CheckCircle2 size={17} /><span>{status}</span></div>}
        {error && <div className="notice error">{error}</div>}
        {view === "jobs" && (
          <>
            <section className="panel upload-panel">
              <div className="section-heading">
                <div className="section-icon"><Upload size={20} /></div>
                <div><h3>Add recordings</h3><p>Upload calls to surface genuine, recoverable sales opportunities and coaching moments.</p></div>
              </div>
              <div className="drop">
                <input aria-label="Choose call recordings" type="file" multiple accept="audio/*,video/*" onChange={(event) => setFiles(event.target.files)} />
                <button className="primary" disabled={busy || !files?.length || !cleanApiKey(openaiApiKey)} onClick={upload}>
                  <AudioLines size={17} /> {busy ? "Processing calls..." : "Upload and process"}
                </button>
              </div>
              {files?.length ? (
                <div className="cost-preflight" data-testid="cost-preflight">
                  <div>
                    <span>Selected audio</span>
                    <strong>{durationChecking ? "Reading duration..." : `${files.length} file(s) · ${fmtSeconds(selectedAudioSeconds)}`}</strong>
                  </div>
                  <div>
                    <span>Transcription estimate</span>
                    <strong>{durationChecking ? "—" : formatUsd(selectedCostEstimate.transcriptionUsd)}</strong>
                    <small>{transcriptionModel}</small>
                  </div>
                  <div>
                    <span>Grading estimate</span>
                    <strong>{durationChecking ? "—" : formatUsd(selectedCostEstimate.gradingUsd)}</strong>
                    <small>{qaModel}</small>
                  </div>
                  <div className="cost-preflight-total">
                    <span>Estimated session total</span>
                    <strong>{durationChecking ? "—" : formatUsd(selectedCostEstimate.totalUsd)}</strong>
                    <small>Estimate only; OpenAI billing is authoritative.</small>
                  </div>
                </div>
              ) : null}
              {!cleanApiKey(openaiApiKey) && <button className="inline-notice" onClick={() => navigateToView("settings")}>Add your OpenAI API key in Settings before uploading recordings.</button>}
            </section>
            <JobList
              jobs={jobs}
              selectedResultId={selectedResultId}
              openReview={openReview}
              removeJob={removeJob}
              removeResult={removeResult}
              mirrorLeads={mirrorLeads}
              clearJobs={clearJobs}
              busy={busy}
              analysisMode={analysisMode}
            />
            <section className="panel report-workspace">
              <div className="section-heading report-heading">
                <div className="section-icon"><FileOutput size={20} /></div>
                <div><h3>{analysisMode === "qa" ? "Final QA report" : "Opportunity report"}</h3><p>{reportableResults.length} analyzed call(s) available for the styled {analysisMode === "qa" ? "QA" : "coaching"} report.</p></div>
                <button className="primary" disabled={!reportableResults.length || busy} onClick={exportReport}><FileOutput size={17} /> Generate report</button>
              </div>
              {reportHtml && <div className="report-actions"><a className="download-link" download={`CompassAi_${analysisMode === "qa" ? "QA" : "Missed_Opportunities"}_Report_${new Date().toISOString().slice(0, 10)}.html`} href={`data:text/html;charset=utf-8,${encodeURIComponent(reportHtml)}`}><Download size={16} /> Download styled HTML report</a></div>}
              {reportHtml && <iframe title="CompassAi report preview" srcDoc={reportHtml} />}
            </section>
          </>
        )}
        {view === "review" && analysisMode === "qa" && (
          <ReviewPanel
            item={selected}
            allResults={results}
            select={openReview}
            headingRef={reviewHeadingRef}
            persistJobs={persistJobs}
            jobs={jobs}
            setError={setError}
            mirrorLeads={mirrorLeads}
            scorecards={scorecards}
            busy={busy}
            regradeResult={regradeResult}
            saveCorrection={saveVerifiedCorrection}
          />
        )}
        {view === "review" && analysisMode === "missed_opportunities" && (
          <MissedOpportunityReviewPanel
            item={selected}
            allResults={results}
            select={openReview}
            headingRef={reviewHeadingRef}
            mirrorLeads={mirrorLeads}
            busy={busy}
            analyze={analyzeMissedOpportunities}
            updateFinding={updateMissedOpportunity}
            saveCorrection={saveVerifiedCorrection}
          />
        )}
        {view === "scorecards" && analysisMode === "qa" && (
          <section className="panel screen-panel scorecard-screen">
            <div className="panel-title">
              <div>
                <span className="eyebrow">Rubric manager</span>
                <h3>Client scorecards</h3>
                <p>Build and edit scorecards with plain-language qualifier rows. Changes are saved in this browser.</p>
              </div>
              <button onClick={resetBundledScorecards} disabled={busy}><RefreshCw size={16} /> Restore bundled</button>
            </div>
            <div className="scorecard-tools">
              <label>Active scorecard
                <select value={scorecards?.active_scorecard_id ?? ""} onChange={(event) => activateScorecard(event.target.value)}>
                  {scorecards?.scorecards.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </select>
              </label>
              <label>Import scorecard JSON/library
                <input type="file" accept=".json,application/json" onChange={(event) => importScorecardFile(event.target.files?.[0] ?? null)} />
              </label>
              {scorecards && (
                <a className="download-link" download="compassai_scorecards.json" href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(scorecards, null, 2))}`}>
                  <Download size={16} /> Download library
                </a>
              )}
            </div>
            <div className="scorecard-layout">
              <div className="scorecard-library">
                <div className="subsection-heading"><div><h4>Library</h4><p>{scorecards?.scorecards.length ?? 0} available scorecards</p></div></div>
                <div className="scorecard-list">
                {scorecards?.scorecards.map((entry) => (
                  <article key={entry.id} className={entry.id === editingScorecardId ? "selected" : ""}>
                    <div>
                      <strong>{entry.name}</strong>
                      <p>{scorecardSummary(entry)}</p>
                      {entry.id === scorecards.active_scorecard_id && <span className="pill">Active</span>}
                    </div>
                    <div className="button-row">
                      <button onClick={() => activateScorecard(entry.id)}>Use</button>
                      <button onClick={() => editScorecard(entry.id)}>Edit</button>
                      <button onClick={() => deleteScorecard(entry.id)} disabled={scorecards.scorecards.length <= 1}>Delete</button>
                    </div>
                  </article>
                ))}
                </div>
              </div>
              <div className="scorecard-editor" ref={scorecardEditorRef} tabIndex={-1}>
                <div className="subsection-heading"><div><h4>{editingScorecardId ? "Edit scorecard" : "Add scorecard"}</h4><p>Define client detection and grading expectations.</p></div></div>
                <div className="rubric-header">
                  <label>Scorecard name
                    <input ref={scorecardNameInputRef} value={scorecardName} onChange={(event) => setScorecardName(event.target.value)} placeholder="Feldco" />
                  </label>
                  <button onClick={addRubricRow}>Add qualifier row</button>
                </div>
                <p className="hint">Use semicolons between phrases. Example: <strong>homeowner; I own the home; yes, I own it</strong>. Common mishears can use <strong>wrong phrase -&gt; correct phrase</strong>.</p>
                <div className="rubric-table-wrap">
                  <table className="rubric-table">
                    <thead>
                      <tr>
                        <th>Client</th>
                        <th>Aliases</th>
                        <th>Qualifier</th>
                        <th>Counts as pass</th>
                        <th>Counts as fail</th>
                        <th>Critical</th>
                        <th>Common mishears</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rubricRows.map((row) => (
                        <tr key={row.id}>
                          <td><input value={row.client_name} onChange={(event) => updateRubricRow(row.id, { client_name: event.target.value })} placeholder="Feldco" /></td>
                          <td><textarea value={row.client_aliases} onChange={(event) => updateRubricRow(row.id, { client_aliases: event.target.value })} placeholder="Feldco; Feldco Windows" /></td>
                          <td><input value={row.qualifier_name} onChange={(event) => updateRubricRow(row.id, { qualifier_name: event.target.value })} placeholder="Homeowner confirmed" /></td>
                          <td><textarea value={row.what_counts_as_pass} onChange={(event) => updateRubricRow(row.id, { what_counts_as_pass: event.target.value })} placeholder="homeowner; I own the home" /></td>
                          <td><textarea value={row.what_counts_as_fail} onChange={(event) => updateRubricRow(row.id, { what_counts_as_fail: event.target.value })} placeholder="renter; tenant; not the owner" /></td>
                          <td className="critical-cell"><input type="checkbox" checked={row.critical} onChange={(event) => updateRubricRow(row.id, { critical: event.target.checked })} /></td>
                          <td><textarea value={row.common_mishears} onChange={(event) => updateRubricRow(row.id, { common_mishears: event.target.value })} placeholder="corded line -> recorded line" /></td>
                          <td>
                            <div className="mini-actions">
                              <button onClick={() => duplicateRubricRow(row)}>Duplicate</button>
                              <button onClick={() => removeRubricRow(row.id)} disabled={rubricRows.length <= 1}>Remove</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <details>
                  <summary>Advanced JSON</summary>
                  <textarea value={scorecardEditor} onChange={(event) => setScorecardEditor(event.target.value)} spellCheck={false} />
                </details>
                <div className="button-row">
                  <button className="primary" onClick={() => saveScorecardEdit("update")} disabled={!editingScorecardId}>Save selected</button>
                  <button onClick={() => saveScorecardEdit("add")}>Save as new</button>
                </div>
              </div>
            </div>
          </section>
        )}
        {view === "mirrorcxt" && (
          <section className="panel screen-panel mirror-screen">
            <div className="panel-title"><div><span className="eyebrow">Lead context</span><h3>MirrorCXT import</h3><p>Match saved leads to completed calls using customer names and phone numbers.</p></div></div>
            <p className="hint">
              Upload a MirrorCXT HTML export before or after transcribing. CompassAi matches saved leads to calls by phone/name and then shows the Clover link, customer details, and relevant lead info in review queues and exported reports.
            </p>
            <label className="file-drop"><Upload size={22} /><span>Upload MirrorCXT HTML export</span>
              <input type="file" accept=".html,.htm,.txt,text/html,text/plain" onChange={(event) => importMirrorFile(event.target.files?.[0] ?? null)} />
            </label>
            <div className="import-summary"><div><span>Imported leads</span><strong>{mirrorLeads.length}</strong></div><div><span>Clover links</span><strong>{mirrorLeads.filter((lead) => lead.clover_url).length}</strong></div><div><span>Matched calls</span><strong>{results.filter(({ result }) => callMeta(result, mirrorLeads).clover).length}</strong></div></div>
            <div className="mirror-list">
              {mirrorLeads.map((lead) => (
                <article key={lead.id}>
                  <strong>{lead.disposition || "MirrorCXT lead"}</strong>
                  <p>{lead.label}</p>
                  {lead.phone && <small>{lead.phone}</small>}
                  {lead.clover_url && <a href={lead.clover_url} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open Clover</a>}
                </article>
              ))}
            </div>
          </section>
        )}
        {view === "settings" && (
          <section className="panel screen-panel settings-screen">
            <div className="panel-title"><div><span className="eyebrow">Preferences</span><h3>Workspace settings</h3><p>Settings and sensitive credentials remain stored in this browser.</p></div></div>
            <div className="settings-sections">
            <div className="api-key-box setting-card">
              <div className="setting-card-title">{theme === "dark" ? <Moon size={19} /> : <Sun size={19} />}<div><h4>Appearance</h4><p>Choose your preferred workspace theme.</p></div></div>
              <label>Color theme
                <select value={theme} onChange={(event) => setTheme(event.target.value === "dark" ? "dark" : "light")}>
                  <option value="light">Light mode</option>
                  <option value="dark">Dark mode</option>
                </select>
              </label>
            </div>
            <div className="api-key-box setting-card">
              <div className="setting-card-title"><ShieldCheck size={19} /><div><h4>OpenAI access</h4><p>Connect transcription and QA through your API key.</p></div></div>
              <label>
                OpenAI API key
                <input type="password" value={apiKeyDraft} onChange={(event) => setApiKeyDraft(event.target.value)} placeholder="sk-..." autoComplete="off" />
              </label>
              <div className="button-row">
                <button className="primary" onClick={saveOpenAiKey}>Save key in this browser</button>
                <button onClick={clearOpenAiKey}>Clear key</button>
                <button onClick={testOpenAiConnection} disabled={!cleanApiKey(openaiApiKey)}>Test OpenAI connection</button>
              </div>
              <p className="hint">Your key stays in this browser's local storage. CompassAi sends it only to its same-origin Vercel relay for OpenAI transcription and QA.</p>
            </div>
            <div className="api-key-box setting-card">
              <div className="setting-card-title"><Bot size={19} /><div><h4>AI models</h4><p>Select preferred cloud models with automatic fallback.</p></div></div>
              <label>Transcription model
                <select value={transcriptionModel} onChange={(event) => setTranscriptionModel(event.target.value)}>
                  {TRANSCRIPTION_MODELS.map((model) => <option key={model} value={model}>{transcriptionModelLabel(model)}</option>)}
                </select>
              </label>
              <label>{analysisMode === "qa" ? "QA model:" : "Opportunity analysis model:"}
                <select value={qaModel} onChange={(event) => setQaModel(event.target.value)}>
                  {QA_MODEL_OPTIONS.map((option) => {
                    const checked = availableQaModels.length > 0;
                    const available = availableQaModels.includes(option.id);
                    return <option key={option.id} value={option.id} disabled={checked && !available}>
                      {option.level} - {option.id}{checked ? available ? " - Available" : " - Not available" : ""}
                    </option>;
                  })}
                </select>
              </label>
              <div className="model-choice-summary">
                <strong>{qaModelLabel(qaModel)}</strong>
                <span>{qaModelOption(qaModel).detail}</span>
                <span>{qaReasoningEffort(qaModel) ? `${qaReasoningEffort(qaModel)} reasoning effort` : "Fast non-reasoning model"}</span>
              </div>
              <div className="button-row">
                <button className="primary" onClick={saveModelSettings}>Save model settings</button>
              </div>
              <p className="hint">{modelAvailabilityStatus} QA uses the selected model when OpenAI accepts it and falls back to {DEFAULT_QA_MODEL} only after a real selected-model failure. Requested and actual models are saved with each grade.</p>
              <p className="hint">If a selected transcription model is unavailable, CompassAi falls back to {DEFAULT_TRANSCRIPTION_MODEL}.</p>
              <p className="hint">Economy models reduce cost, but stronger models may interpret ambiguous calls more reliably. Cost estimates use published rates and remain estimates until OpenAI bills the request.</p>
            </div>
            <div className="api-key-box setting-card learning-center" data-testid="learning-center">
              <div className="setting-card-title"><Brain size={19} /><div><h4>Verified learning</h4><p>Reuse reviewer-approved corrections without changing model weights.</p></div></div>
              <div className="learning-summary">
                <div><span>Corrections</span><strong>{learningState.corrections.length}</strong></div>
                <div><span>Enabled</span><strong>{learningState.corrections.filter((item) => item.enabled).length}</strong></div>
                <div><span>Revision</span><strong>{learningState.revision}</strong></div>
                <div><span>Conflicts</span><strong>{learningConflicts(learningState.corrections).size}</strong></div>
              </div>
              <div className="button-row">
                <a className="download-link" download="compassai_verified_learning.json" href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(learningState, null, 2))}`}><Download size={16} /> Export corrections</a>
                <label className="file-button"><Upload size={16} /> Import corrections<input type="file" accept=".json,application/json" onChange={(event) => importLearningFile(event.target.files?.[0] ?? null)} /></label>
                <button className="text-danger" disabled={!learningState.corrections.length} onClick={() => { if (window.confirm("Delete every verified correction from this browser?")) void persistLearning(emptyLearningState()); }}><Trash2 size={16} /> Reset learning</button>
              </div>
              {learningConflicts(learningState.corrections).size > 0 && <div className="learning-conflict" role="alert"><TriangleAlert size={17} /><span>Conflicting corrections are withheld from grading until one is edited, disabled, or deleted.</span></div>}
              <div className="learning-list">
                {learningState.corrections.map((correction) => {
                  const conflicted = learningConflicts(learningState.corrections).has(correction.id);
                  return <article key={correction.id} className={`${correction.enabled ? "" : "disabled"} ${conflicted ? "conflicted" : ""}`}>
                    <div className="learning-item-head"><div><strong>{correction.criterion}</strong><span>{correction.client} · {correction.scorecardName}</span></div><div className="learning-badges"><span>{correction.workflow.replaceAll("_", " ")}</span><span>{correction.scope}</span>{conflicted && <span className="danger">Conflict</span>}</div></div>
                    <p><strong>Correct answer:</strong> {correction.correctedAnswer}</p>
                    {correction.evidence && <blockquote>{correction.evidence}</blockquote>}
                    <p className="learning-rule"><strong>Reviewer rule:</strong> {correction.rule}</p>
                    <small>Used {correction.usageCount} time{correction.usageCount === 1 ? "" : "s"}{correction.lastUsedAt ? ` · Last used ${new Date(correction.lastUsedAt).toLocaleDateString()}` : ""} · Revision {correction.revision}</small>
                    <div className="button-row">
                      <button onClick={() => setLearningEditDraft({ id: correction.id, workflow: correction.workflow, scope: correction.scope, client: correction.client, scorecardId: correction.scorecardId, scorecardName: correction.scorecardName, criterion: correction.criterion, originalAnswer: correction.originalAnswer, correctedAnswer: correction.correctedAnswer, evidence: correction.evidence, rule: correction.rule, transcript: correction.evidence, model: correction.model, enabled: correction.enabled })}><Pencil size={15} /> Edit</button>
                      <button onClick={() => void toggleLearningCorrection(correction)}>{correction.enabled ? "Disable" : "Enable"}</button>
                      <button className="text-danger" onClick={() => { if (window.confirm(`Delete the correction for ${correction.criterion}?`)) void deleteLearningCorrection(correction.id); }}><Trash2 size={15} /> Delete</button>
                    </div>
                  </article>;
                })}
                {!learningState.corrections.length && <div className="learning-empty"><Brain size={22} /><span>Flag an answer in Review to create the first verified correction.</span></div>}
              </div>
            </div>
            <div className="api-key-box setting-card browser-data-card">
              <div className="setting-card-title"><Trash2 size={19} /><div><h4>Browser data</h4><p>Jobs, scorecards, preferences, and verified corrections are stored locally in this browser.</p></div></div>
              <button onClick={clearJobs} disabled={busy || !jobs.length}><Trash2 size={16} /> Clear local jobs and reports</button>
            </div>
            </div>
            <div className="settings-grid">
              <div><strong>Web based, CompassAi</strong><p>No downloads, quick, secure, quality.</p></div>
              <div><strong>{transcriptionModel}</strong><p>Used for audio transcription through CompassAi's same-origin relay.</p></div>
              <div><strong>{qaModelLabel(qaModel)}</strong><p>Used for {analysisMode === "qa" ? "QA grading and evidence review" : "missed-opportunity context analysis"}.</p></div>
              <div><span>Cloud LLM Status</span><strong>{cloudStatus}</strong><p>{cloudCheckedAt ? `Last checked ${cloudCheckedAt}.` : "Use Test OpenAI connection for live API status."}</p></div>
              <div><span>Appearance</span><strong>{theme === "dark" ? "Dark mode" : "Light mode"}</strong><p>Saved locally for this browser.</p></div>
            </div>
          </section>
        )}
      </main>
      {learningEditDraft && <LearningCorrectionDialog draft={learningEditDraft} busy={busy} onClose={() => setLearningEditDraft(null)} onSave={async (draft) => { await saveVerifiedCorrection(draft); setLearningEditDraft(null); }} />}
    </div>
  );
}

function JobList({
  jobs,
  selectedResultId,
  openReview,
  removeJob,
  removeResult,
  mirrorLeads,
  clearJobs,
  busy,
  analysisMode,
}: {
  jobs: Job[];
  selectedResultId: string;
  openReview: (id: string) => void;
  removeJob: (id: string) => void;
  removeResult: (jobId: string, resultId: string) => void;
  mirrorLeads: MirrorLead[];
  clearJobs: () => void;
  busy: boolean;
  analysisMode: AnalysisMode;
}) {
  const processing = jobs.filter((job) => job.status === "queued" || job.status === "running");
  const failed = jobs.filter((job) => job.status === "failed");
  const completed = jobs.flatMap((job) => job.results.map((result) => ({ job, result })));

  return (
    <div className="job-workspace">
      {processing.length > 0 && (
        <section className="panel queue-section" aria-labelledby="processing-heading">
          <div className="section-heading compact">
            <div className="section-icon live"><Gauge size={19} /></div>
            <div><h3 id="processing-heading">Processing</h3><p>{processing.length} active batch{processing.length === 1 ? "" : "es"}</p></div>
          </div>
          <div className="processing-list">
            {processing.map((job) => (
              <article key={job.job_id} className="job-card processing-card">
                <div className="job-head">
                  <div><span className="status-chip running">{job.status}</span><strong>{job.message}</strong></div>
                  <button className="icon-button danger-button" aria-label="Remove processing job" title="Remove job" onClick={() => removeJob(job.job_id)}><Trash2 size={17} /></button>
                </div>
                <div className="progress-row"><progress value={job.progress} max={1} /><strong>{job.percent}%</strong></div>
                <div className="job-metrics">
                  <span><Clock3 size={15} /> Elapsed <strong>{fmtSeconds(job.elapsed_seconds)}</strong></span>
                  <span><Gauge size={15} /> ETA <strong>{job.eta_seconds ? fmtSeconds(job.eta_seconds) : "Calculating"}</strong></span>
                  <span><FileAudio size={15} /> Files <strong>{job.results.length}/{job.source_files?.length ?? job.results.length}</strong></span>
                </div>
                <div className="source-files">{(job.source_files ?? []).map((file) => <small key={file}>{file}</small>)}</div>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="panel queue-section" aria-labelledby="completed-heading">
        <div className="section-heading compact queue-heading">
          <div className="section-icon"><CheckCircle2 size={19} /></div>
          <div><h3 id="completed-heading">Completed calls</h3><p>{completed.length} call{completed.length === 1 ? "" : "s"} ready for {analysisMode === "qa" ? "QA review" : "opportunity review"}</p></div>
          <button onClick={clearJobs} disabled={busy || !jobs.length}><Trash2 size={16} /> Clear all</button>
        </div>
        {completed.length === 0 ? (
          <div className="empty-state"><FileAudio size={28} /><strong>No completed calls yet</strong><p>Processed calls will appear here as individual {analysisMode === "qa" ? "QA" : "opportunity"} cards.</p></div>
        ) : (
          <div className="completed-grid">
            {completed.map(({ job, result }) => {
              const meta = callMeta(result, mirrorLeads);
              const score = result.metrics?.qa_score ?? 0;
              const outcome = result.metrics?.outcome || "Needs review";
              const opportunity = result.missed_opportunity_analysis;
              const opportunityCount = opportunity?.summary.total ?? 0;
              const highCount = opportunity?.summary.highSeverityCount ?? 0;
              return (
                <article key={result.result_id} data-testid={`completed-call-${result.result_id}`} className={`completed-card ${selectedResultId === result.result_id ? "selected" : ""}`}>
                  <button className="completed-card-main" onClick={() => openReview(result.result_id)} aria-label={`Review ${analysisMode === "qa" ? "QA" : "missed opportunities"} for ${result.file_name}`}>
                    <div className="completed-card-top">
                      {analysisMode === "qa"
                        ? <span className={`score-orb ${score >= 80 ? "pass" : score >= 60 ? "review" : "fail"}`}>{score}%</span>
                        : <span className={`score-orb ${highCount ? "fail" : opportunityCount ? "review" : "pass"}`}>{opportunity ? opportunityCount : "–"}</span>}
                      <div className="completed-title"><strong>{result.file_name}</strong><span>{analysisMode === "qa" ? `${result.analysis.client || "Unknown client"} · ${result.analysis.scorecard_name || "No scorecard"}` : opportunity ? `${opportunity.disposition.value.replaceAll("_", " ")} · ${opportunity.selectedModel}` : "Ready for opportunity analysis"}</span></div>
                      <ChevronRight size={20} />
                    </div>
                    <div className="card-tags">{analysisMode === "qa" ? <span>{outcome}</span> : <><span>{opportunityCount} supported finding{opportunityCount === 1 ? "" : "s"}</span>{highCount > 0 && <span className="severity-high">{highCount} high severity</span>}</>}{meta.clover && <span className="matched">Clover matched</span>}</div>
                    <dl className="call-facts">
                      <div><dt>Agent</dt><dd>{meta.agent || "Not detected"}</dd></div>
                      <div><dt>Customer</dt><dd>{meta.customer || "Not matched"}</dd></div>
                      <div><dt>Phone</dt><dd>{meta.phone ? formatPhone(meta.phone) : "Not matched"}</dd></div>
                      <div><dt>Call time</dt><dd>{fmtSeconds(result.duration_seconds)}</dd></div>
                      <div><dt>Grading</dt><dd>{fmtSeconds(result.grading_seconds)}</dd></div>
                    </dl>
                    <span className="review-cta">Review {analysisMode === "qa" ? "QA" : "opportunities"} <ChevronRight size={16} /></span>
                  </button>
                  <div className="completed-card-actions">
                    {meta.clover && <a href={meta.clover} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open Clover</a>}
                    <button className="text-danger" onClick={() => removeResult(job.job_id, result.result_id)}><Trash2 size={15} /> Remove</button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {failed.length > 0 && (
        <section className="panel queue-section" aria-labelledby="failed-heading">
          <div className="section-heading compact"><div className="section-icon failed"><X size={19} /></div><div><h3 id="failed-heading">Failed</h3><p>{failed.length} job{failed.length === 1 ? "" : "s"} need attention</p></div></div>
          <div className="processing-list">{failed.map((job) => <article key={job.job_id} className="job-card failed-card"><div className="job-head"><strong>{job.message}</strong><button onClick={() => removeJob(job.job_id)}><Trash2 size={15} /> Remove</button></div>{job.error_report && <textarea className="error-report" readOnly value={job.error_report} />}</article>)}</div>
        </section>
      )}
    </div>
  );
}

function MissedOpportunityReviewPanel({
  item,
  allResults,
  select,
  headingRef,
  mirrorLeads,
  busy,
  analyze,
  updateFinding,
  saveCorrection,
}: {
  item?: { job: Job; result: JobResult };
  allResults: { job: Job; result: JobResult }[];
  select: (id: string) => void;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  mirrorLeads: MirrorLead[];
  busy: boolean;
  analyze: (jobId: string, resultId: string, options?: boolean | LearningReanalysisOptions) => Promise<boolean>;
  updateFinding: (jobId: string, resultId: string, findingId: string, patch: Partial<Pick<MissedOpportunity, "status" | "reviewerNotes">>) => void;
  saveCorrection: (draft: LearningCorrectionDraft) => Promise<LearningStoreState>;
}) {
  const [typeFilter, setTypeFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [confidenceFilter, setConfidenceFilter] = useState(.78);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const [correctionDraft, setCorrectionDraft] = useState<LearningCorrectionDraft | null>(null);

  useEffect(() => {
    setTypeFilter("");
    setSeverityFilter("");
    setStatusFilter("");
    setSearch("");
    setActive(0);
    setCorrectionDraft(null);
  }, [item?.result.result_id, item?.result.missed_opportunity_revision]);

  const matches = useMemo(() => {
    if (!item || !search.trim()) return [] as number[];
    const haystack = item.result.transcript_text.toLowerCase();
    const needle = search.toLowerCase();
    const positions: number[] = [];
    let index = 0;
    while ((index = haystack.indexOf(needle, index)) >= 0) {
      positions.push(index);
      index += Math.max(needle.length, 1);
    }
    return positions;
  }, [item, search]);

  if (!item) return <section className="panel"><h3>Missed opportunity review</h3><p>No completed calls yet.</p></section>;
  const result = item.result;
  const analysis = result.missed_opportunity_analysis;
  const meta = callMeta(result, mirrorLeads);
  const selectedIndex = Math.max(0, allResults.findIndex(({ result: candidate }) => candidate.result_id === result.result_id));
  const previous = allResults[selectedIndex - 1]?.result;
  const next = allResults[selectedIndex + 1]?.result;
  const findings = analysis ? filterMissedOpportunities(analysis.findings, {
    type: typeFilter,
    severity: severityFilter,
    status: statusFilter,
    minimumConfidence: confidenceFilter,
  }) : [];
  const handledObjections = analysis?.handledObjections ?? [];
  const types = Array.from(new Set(analysis?.findings.map((finding) => finding.type) ?? [])).sort();

  return (
    <section className="review-workstation opportunity-workstation">
      <aside className="review-rail" aria-label="Completed calls">
        <div className="review-rail-head"><div><strong>Opportunity queue</strong><span>{selectedIndex + 1} of {allResults.length}</span></div><div className="rail-nav"><button className="icon-button" aria-label="Previous call" disabled={!previous} onClick={() => previous && select(previous.result_id)}><ChevronLeft size={17} /></button><button className="icon-button" aria-label="Next call" disabled={!next} onClick={() => next && select(next.result_id)}><ChevronRight size={17} /></button></div></div>
        <div className="review-call-list">
          {allResults.map(({ result: candidate }) => {
            const candidateAnalysis = candidate.missed_opportunity_analysis;
            return <button key={candidate.result_id} data-testid={`opportunity-call-${candidate.result_id}`} className={candidate.result_id === result.result_id ? "active" : ""} onClick={() => select(candidate.result_id)}><div><strong>{candidate.file_name}</strong><span className="rail-score">{candidateAnalysis ? candidateAnalysis.summary.total : "–"}</span></div><span>{candidateAnalysis ? candidateAnalysis.disposition.value.replaceAll("_", " ") : "Not analyzed"}</span><small>{candidateAnalysis ? `${candidateAnalysis.summary.highSeverityCount} high severity` : "Open to analyze"}</small></button>;
          })}
        </div>
      </aside>
      <div className="review-main">
        <div className="review-toolbar">
          <div className="review-identity"><span className="eyebrow">Selected non-booked call</span><h3 ref={headingRef} tabIndex={-1} data-testid="opportunity-review-heading">{result.file_name}</h3><p>{meta.agent || "Agent not detected"} · {analysis ? analysis.disposition.reason : "No missed-opportunity analysis saved yet."}</p></div>
          <div className="review-toolbar-actions"><span className="save-state">Review changes save in this browser</span><button className="primary" data-testid="run-opportunity-analysis" disabled={busy} onClick={() => analyze(item.job.job_id, result.result_id, Boolean(analysis))}>{busy ? <><RefreshCw className="spinning" size={16} /> Analyzing...</> : <><Target size={16} /> {analysis ? "Re-run analysis" : "Analyze transcript"}</>}</button></div>
        </div>
        <div className="review-summary opportunity-summary">
          <div><span>Supported findings</span><strong>{analysis?.summary.total ?? "Not analyzed"}</strong></div>
          <div><span>Handled well</span><strong>{analysis ? handledObjections.length : "–"}</strong></div>
          <div><span>High severity</span><strong>{analysis?.summary.highSeverityCount ?? "–"}</strong></div>
          <div><span>Disposition</span><strong>{analysis?.disposition.value.replaceAll("_", " ") ?? "Pending"}</strong></div>
          <div><span>Agent</span><strong>{meta.agent || "Not detected"}</strong></div>
          <div><span>Model</span><strong>{analysis?.selectedModel || "Not run"}</strong></div>
          {meta.clover && <a href={meta.clover} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open Clover</a>}
        </div>
        {result.learning_audit && <LearningAuditPanel audit={result.learning_audit} />}
        {result.llm_error_report && <textarea className="error-report" readOnly value={result.llm_error_report} />}
        {!analysis ? <div className="opportunity-empty"><Target size={30} /><h4>Analyze the saved transcript</h4><p>CompassAi will inspect likely objection windows and return only transcript-supported missed opportunities. The recording will not be transcribed again.</p><button className="primary" disabled={busy} onClick={() => analyze(item.job.job_id, result.result_id)}><Target size={16} /> Analyze missed opportunities</button></div> : (
          <div className="opportunity-review-grid">
            <div className="opportunity-findings">
              <div className="opportunity-filters"><label>Type<select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}><option value="">All types</option>{types.map((type) => <option key={type} value={type}>{type.replaceAll("_", " ")}</option>)}</select></label><label>Severity<select value={severityFilter} onChange={(event) => setSeverityFilter(event.target.value)}><option value="">All severities</option>{["high", "medium", "low"].map((value) => <option key={value}>{value}</option>)}</select></label><label>Status<select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">All statuses</option>{["open", "reviewed", "dismissed", "coached"].map((value) => <option key={value}>{value}</option>)}</select></label><label>Confidence <span>{Math.round(confidenceFilter * 100)}%+</span><input type="range" min="0.5" max="1" step="0.01" value={confidenceFilter} onChange={(event) => setConfidenceFilter(Number(event.target.value))} /></label></div>
              <div className="finding-count"><strong>{findings.length}</strong> of {analysis.findings.length} findings shown · {analysis.candidateCount} candidate window{analysis.candidateCount === 1 ? "" : "s"} checked</div>
              {findings.length ? findings.map((finding) => <article className={`opportunity-card ${finding.severity}`} key={finding.id} data-testid={`opportunity-${finding.id}`}><header><div><span className="eyebrow">{finding.type.replaceAll("_", " ")}</span><h4>{finding.title}</h4></div><div className="opportunity-badges"><span>{finding.severity}</span><strong>{Math.round(finding.confidence * 100)}%</strong><button className="flag-answer" onClick={() => setCorrectionDraft({ workflow: "missed_opportunity", scope: "client", client: result.analysis.client || "Unknown client", scorecardId: "opportunity-analysis", scorecardName: "Missed Opportunities", criterion: finding.type, originalAnswer: finding.summary, correctedAnswer: "Remove false finding", evidence: finding.customerTrigger.text, rule: finding.reviewerNotes || "Explain why this should not be treated as a missed opportunity.", transcript: result.transcript_text, model: analysis.selectedModel })}><Flag size={14} /> Flag answer</button></div></header><p>{finding.summary}</p><div className="opportunity-evidence"><div><span>Customer trigger {finding.customerTrigger.startTime !== undefined ? `· ${reportTime(finding.customerTrigger.startTime)}` : ""}</span><blockquote>{finding.customerTrigger.text}</blockquote></div><div><span>Agent response {finding.agentResponse.startTime !== undefined ? `· ${reportTime(finding.agentResponse.startTime)}` : ""}</span><blockquote>{finding.agentResponse.text}</blockquote></div></div><div className="coaching-box"><strong>Expected action</strong><p>{finding.expectedAction}</p>{finding.suggestedResponse && <><strong>Example response</strong><p>{finding.suggestedResponse}</p></>}</div><div className="finding-review"><label>Review status<select value={finding.status} onChange={(event) => updateFinding(item.job.job_id, result.result_id, finding.id, { status: event.target.value as MissedOpportunity["status"] })}>{["open", "reviewed", "dismissed", "coached"].map((value) => <option key={value}>{value}</option>)}</select></label><label>Reviewer notes<textarea value={finding.reviewerNotes || ""} onChange={(event) => updateFinding(item.job.job_id, result.result_id, finding.id, { reviewerNotes: event.target.value })} placeholder="Why this was confirmed, dismissed, or coached..." /></label></div></article>) : <div className="opportunity-empty compact"><CheckCircle2 size={25} /><strong>No findings match these filters</strong><p>{analysis.summary.total ? "Adjust the filters to review other findings." : analysis.disposition.reason}</p></div>}
              <section className="handled-section" data-testid="handled-objections"><div className="handled-section-heading"><div><span className="eyebrow">Positive coaching</span><h4>Objections handled well</h4></div><strong>{handledObjections.length}</strong></div>{handledObjections.length ? handledObjections.map((handled) => <article className="handled-objection-card" key={handled.id}><header><div><span className="eyebrow">{handled.category.replaceAll("_", " ")}</span><h4>{handled.title}</h4></div><div className="opportunity-badges"><strong>{Math.round(handled.confidence * 100)}%</strong><button className="flag-answer" onClick={() => setCorrectionDraft({ workflow: "handled_objection", scope: "client", client: result.analysis.client || "Unknown client", scorecardId: "opportunity-analysis", scorecardName: "Missed Opportunities", criterion: handled.category, originalAnswer: handled.assessment, correctedAnswer: "Move to missed opportunity", evidence: handled.customerTrigger.text, rule: "Explain why the agent response did not handle this objection correctly.", transcript: result.transcript_text, model: analysis.selectedModel })}><Flag size={14} /> Flag answer</button></div></header><p>{handled.assessment}</p><div className="opportunity-evidence"><div><span>Customer objection {handled.customerTrigger.startTime !== undefined ? `· ${reportTime(handled.customerTrigger.startTime)}` : ""}</span><blockquote>{handled.customerTrigger.text}</blockquote></div><div><span>Effective agent response {handled.agentResponse.startTime !== undefined ? `· ${reportTime(handled.agentResponse.startTime)}` : ""}</span><blockquote>{handled.agentResponse.text}</blockquote></div></div><div className="handled-technique"><CheckCircle2 size={16} /><span><strong>Technique used</strong>{handled.technique}</span></div></article>) : <div className="handled-empty"><CheckCircle2 size={22} /><span>No positively supported objection handling was found in the analyzed windows.</span></div>}</section>
            </div>
            <section className="transcript-panel opportunity-transcript"><div className="pane-heading"><div><h4>Transcript</h4><p>{fmtSeconds(result.duration_seconds)} call time</p></div></div><div className="searchbar"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search transcript" /><button disabled={!matches.length} onClick={() => setActive((active + matches.length - 1) % matches.length)}>Previous</button><button disabled={!matches.length} onClick={() => setActive((active + 1) % matches.length)}>Next</button><span>{matches.length ? `${active + 1}/${matches.length}` : "0 matches"}</span></div><pre>{highlight(result.transcript_text, search, active)}</pre></section>
          </div>
        )}
      </div>
      {correctionDraft && <LearningCorrectionDialog draft={correctionDraft} busy={busy} onClose={() => setCorrectionDraft(null)} onSave={async (draft) => { await saveCorrection(draft); setCorrectionDraft(null); }} onSaveAndRegrade={async (draft) => { const nextState = await saveCorrection(draft); if (await analyze(item.job.job_id, result.result_id, { force: true, learningState: nextState })) setCorrectionDraft(null); }} />}
    </section>
  );
}

function ReviewPanel({
  item,
  allResults,
  select,
  headingRef,
  jobs,
  persistJobs,
  setError,
  mirrorLeads,
  scorecards,
  busy,
  regradeResult,
  saveCorrection,
}: {
  item?: { job: Job; result: JobResult };
  allResults: { job: Job; result: JobResult }[];
  select: (id: string) => void;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  jobs: Job[];
  persistJobs: (jobs: Job[]) => void;
  setError: (message: string) => void;
  mirrorLeads: MirrorLead[];
  scorecards: ScorecardLibrary | null;
  busy: boolean;
  regradeResult: (jobId: string, resultId: string, scorecardId: string, options?: LearningReanalysisOptions) => Promise<boolean>;
  saveCorrection: (draft: LearningCorrectionDraft) => Promise<LearningStoreState>;
}) {
  const [rows, setRows] = useState<EditorRow[]>([]);
  const [finalGrade, setFinalGrade] = useState("Approved");
  const [note, setNote] = useState("");
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const [mobileTab, setMobileTab] = useState<"checks" | "transcript">("checks");
  const [savedAt, setSavedAt] = useState("");
  const [regradeOpen, setRegradeOpen] = useState(false);
  const [regradeScorecardId, setRegradeScorecardId] = useState("");
  const [forceRegrade, setForceRegrade] = useState(false);
  const [correctionDraft, setCorrectionDraft] = useState<LearningCorrectionDraft | null>(null);

  useEffect(() => {
    setRows(item?.result.qa_overrides ?? []);
    setFinalGrade(item?.result.metrics?.final_grade ?? "Approved");
    setNote(item?.result.analysis?.notes ?? "");
    setSearch("");
    setActive(0);
    setMobileTab("checks");
    setSavedAt("");
    setRegradeOpen(false);
    setForceRegrade(false);
    setCorrectionDraft(null);
    const matchingScorecard = scorecards?.scorecards.find((entry) => entry.name === item?.result.analysis.scorecard_name);
    setRegradeScorecardId(matchingScorecard?.id || scorecards?.active_scorecard_id || scorecards?.scorecards[0]?.id || "");
  }, [item?.result.result_id, item?.result.grading_revision]);

  useEffect(() => {
    if (regradeScorecardId || !scorecards?.scorecards.length) return;
    const matchingScorecard = scorecards.scorecards.find((entry) => entry.name === item?.result.analysis.scorecard_name);
    setRegradeScorecardId(matchingScorecard?.id || scorecards.active_scorecard_id || scorecards.scorecards[0].id);
  }, [item?.result.analysis.scorecard_name, regradeScorecardId, scorecards]);

  const matches = useMemo(() => {
    if (!item || !search.trim()) return [] as number[];
    const haystack = item.result.transcript_text.toLowerCase();
    const needle = search.toLowerCase();
    const positions = [];
    let index = 0;
    while ((index = haystack.indexOf(needle, index)) >= 0) {
      positions.push(index);
      index += Math.max(needle.length, 1);
    }
    return positions;
  }, [item, search]);

  const dirty = Boolean(item) && (
    JSON.stringify(rows) !== JSON.stringify(item?.result.qa_overrides ?? [])
    || finalGrade !== (item?.result.metrics?.final_grade ?? "Approved")
    || note !== (item?.result.analysis?.notes ?? "")
  );

  function reset() {
    if (!item) return;
    setRows(item.result.qa_overrides ?? []);
    setFinalGrade(item.result.metrics?.final_grade ?? "Approved");
    setNote(item.result.analysis?.notes ?? "");
    setSavedAt("");
  }

  function save() {
    if (!item) return;
    try {
      const updatedJobs = jobs.map((job) => {
        if (job.job_id !== item.job.job_id) return job;
        return {
          ...job,
          results: job.results.map((result) =>
            result.result_id === item.result.result_id ? applyOverrides({ ...result, analysis: { ...result.analysis, notes: note } }, rows, finalGrade) : result,
          ),
        };
      });
      persistJobs(updatedJobs);
      setSavedAt(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  if (!item) return <section className="panel"><h3>QA review</h3><p>No completed calls yet.</p></section>;
  const result = item.result;
  const meta = callMeta(result, mirrorLeads);
  const regradeScorecard = scorecards?.scorecards.find((entry) => entry.id === regradeScorecardId);
  const regradeClient = regradeScorecard ? clientForScorecard(result.transcript_text, regradeScorecard) : "";
  const regradeRules = regradeScorecard ? rulesFor(regradeScorecard, regradeClient) : [];
  const regradeCriticalCount = regradeRules.filter((row) => isCriticalCategory(row.type || "")).length;
  const criticalIssues = rows.filter((row) => isCriticalCategory(row.Category) && row["Final status"] !== "Pass");
  const selectedIndex = Math.max(0, allResults.findIndex(({ result: candidate }) => candidate.result_id === result.result_id));
  const previous = allResults[selectedIndex - 1]?.result;
  const next = allResults[selectedIndex + 1]?.result;
  return (
    <section className="review-workstation">
      <aside className="review-rail" aria-label="Completed calls">
        <div className="review-rail-head">
          <div><strong>Review queue</strong><span>{selectedIndex + 1} of {allResults.length}</span></div>
          <div className="rail-nav"><button className="icon-button" aria-label="Previous call" disabled={!previous} onClick={() => previous && select(previous.result_id)}><ChevronLeft size={17} /></button><button className="icon-button" aria-label="Next call" disabled={!next} onClick={() => next && select(next.result_id)}><ChevronRight size={17} /></button></div>
        </div>
        <div className="review-call-list">
          {allResults.map(({ result: candidate }) => {
            const details = callMeta(candidate, mirrorLeads);
            return (
              <button key={candidate.result_id} data-testid={`review-call-${candidate.result_id}`} className={candidate.result_id === result.result_id ? "active" : ""} onClick={() => select(candidate.result_id)}>
                <div><strong>{candidate.file_name}</strong><span className="rail-score">{candidate.metrics?.qa_score ?? 0}%</span></div>
                <span>{candidate.analysis.client || "Unknown"} · {candidate.analysis.scorecard_name || "No scorecard"}</span>
                <small>{candidate.metrics?.outcome || "Needs review"}{details.clover ? " · Clover matched" : ""}</small>
              </button>
            );
          })}
        </div>
      </aside>

      <div className="review-main">
        <div className="review-toolbar">
          <div className="review-identity">
            <span className="eyebrow">Selected call</span>
            <h3 ref={headingRef} tabIndex={-1} data-testid="review-heading">{result.file_name}</h3>
            <p>{result.analysis.client || "Unknown client"} · {result.analysis.scorecard_name || "No scorecard"} · {result.analysis.source}</p>
          </div>
          <div className="review-toolbar-actions">
            <span className={`save-state ${dirty ? "dirty" : ""}`}>{dirty ? "Unsaved changes" : savedAt ? `Saved ${savedAt}` : "All changes saved"}</span>
            <label className="grade-control">Final grade<select value={finalGrade} onChange={(event) => setFinalGrade(event.target.value)}>{["Approved", "Needs coaching", "Reject / no credit", "Needs second review"].map((grade) => <option key={grade}>{grade}</option>)}</select></label>
            <button data-testid="open-regrade" onClick={() => setRegradeOpen(true)} disabled={busy || !scorecards?.scorecards.length}><RefreshCw size={16} /> Re-grade</button>
            <button onClick={reset} disabled={!dirty}>Reset</button>
            <button className="primary" data-testid="save-qa-overrides" onClick={save} disabled={!dirty}>Save overrides</button>
          </div>
        </div>

        <div className={`model-provenance ${result.qa_model_fallback ? "fallback" : ""}`}>
          <span>Requested model: <strong>{result.requested_qa_model || "Legacy result"}</strong></span>
          <span>Actual model: <strong>{result.actual_qa_model || "Not recorded"}</strong></span>
          {result.qa_model_fallback && <span>Fallback used because: <strong>{result.qa_model_fallback}</strong></span>}
          {result.grading_fingerprint && <span>Stable grade ID: <strong>{result.grading_fingerprint}</strong></span>}
        </div>
        {result.learning_audit && <LearningAuditPanel audit={result.learning_audit} />}

        <div className="review-summary">
          <div><span>QA score</span><strong>{result.metrics?.qa_score ?? 0}%</strong></div>
          <div><span>Outcome</span><strong>{result.metrics?.outcome || "Needs review"}</strong></div>
          <div><span>Agent</span><strong>{meta.agent || "Not detected"}</strong></div>
          <div><span>Customer</span><strong>{meta.customer || "Not matched"}</strong></div>
          <div><span>Phone</span><strong>{meta.phone ? formatPhone(meta.phone) : "Not matched"}</strong></div>
          {meta.clover && <a href={meta.clover} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open Clover</a>}
        </div>
        {criticalIssues.length > 0 && <div className="critical-review-alert" role="alert"><TriangleAlert size={20} /><div><strong>Critical review required</strong><span>{criticalIssues.length} critical criterion{criticalIssues.length === 1 ? " is" : " are"} unresolved or failed. This call cannot receive an automatic PASS.</span></div></div>}

        {result.llm_error_report && <textarea className="error-report" readOnly value={result.llm_error_report} />}
        <div className="mobile-review-tabs" role="tablist" aria-label="Review content">
          <button role="tab" data-testid="review-tab-checks" aria-selected={mobileTab === "checks"} className={mobileTab === "checks" ? "active" : ""} onClick={() => setMobileTab("checks")}>QA checks</button>
          <button role="tab" data-testid="review-tab-transcript" aria-selected={mobileTab === "transcript"} className={mobileTab === "transcript" ? "active" : ""} onClick={() => setMobileTab("transcript")}>Transcript</button>
        </div>
        <div className="review-grid">
          <div className={`qa-pane ${mobileTab === "checks" ? "mobile-active" : ""}`}>
            <div className="pane-heading"><div><h4>QA checks</h4><p>{rows.length} qualifier{rows.length === 1 ? "" : "s"}</p></div></div>
            <div className="qa-table-wrap">
              <table>
                <thead><tr><th>Qualifier</th><th>System</th><th>Final</th><th>Verified evidence</th><th>Reviewer note</th></tr></thead>
                <tbody>{rows.map((row, index) => (
                  <tr key={`${row.Qualifier}-${index}`}>
                    <td><strong>{row.Qualifier}</strong><small>{row.Category}</small><button className="flag-answer" data-testid={`flag-qa-${index}`} onClick={() => setCorrectionDraft({ workflow: "qa", scope: "client", client: result.analysis.client || "Unknown client", scorecardId: regradeScorecardId || "unknown-scorecard", scorecardName: result.analysis.scorecard_name || "Unknown scorecard", criterion: row.Qualifier, originalAnswer: `${row["System status"]}: ${row.Evidence}`, correctedAnswer: row["Final status"], evidence: row.Evidence, rule: row["Reviewer note"], transcript: result.transcript_text, model: result.actual_qa_model || result.requested_qa_model || "gpt-4o-mini" })}><Flag size={13} /> Flag answer</button></td>
                    <td><span className="pill">{row["System status"]}</span></td>
                    <td><select value={row["Final status"]} onChange={(event) => setRows((current) => current.map((r, i) => i === index ? { ...r, "Final status": event.target.value } : r))}>{(isCriticalCategory(row.Category) ? ["Pass", "Fail", "Needs review"] : ["Pass", "Fail", "Needs review", "Not applicable"]).map((status) => <option key={status}>{status}</option>)}</select></td>
                    <td><textarea value={row.Evidence} onChange={(event) => setRows((current) => current.map((r, i) => i === index ? { ...r, Evidence: event.target.value } : r))} /></td>
                    <td><textarea value={row["Reviewer note"]} onChange={(event) => setRows((current) => current.map((r, i) => i === index ? { ...r, "Reviewer note": event.target.value } : r))} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
          <section className={`transcript-panel ${mobileTab === "transcript" ? "mobile-active" : ""}`}>
            <div className="pane-heading transcript-heading"><div><h4>Transcript</h4><p>{fmtSeconds(result.duration_seconds)} call time</p></div></div>
            <div className="searchbar"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search transcript" /><button disabled={!matches.length} onClick={() => setActive((active + matches.length - 1) % matches.length)}>Previous</button><button disabled={!matches.length} onClick={() => setActive((active + 1) % matches.length)}>Next</button><span>{matches.length ? `${active + 1}/${matches.length}` : "0 matches"}</span></div>
            {result.analysis.transfer?.occurred && <div className="transfer-alert"><ArrowRightLeft size={18} /><div><strong>{result.analysis.transfer.status}</strong><span>{result.analysis.transfer.snippet || result.analysis.transfer.notes || "The AI identified a call handoff."}</span></div></div>}
            {freeAlerts(result.transcript_text).map((alert) => <div className="free-alert" key={alert}>{alert}</div>)}
            <pre>{highlight(result.transcript_text, search, active)}</pre>
          </section>
        </div>
        <div className="review-footer"><label>Overall reviewer note<textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Coaching notes, override reasoning, or follow-up needed..." /></label></div>
      </div>
      {regradeOpen && <div className="dialog-backdrop">
        <section className="regrade-dialog" role="dialog" aria-modal="true" aria-labelledby="regrade-title">
          <header>
            <div className="dialog-icon"><RefreshCw size={20} /></div>
            <div><span className="eyebrow">Re-run cloud QA</span><h3 id="regrade-title">Re-grade this call</h3><p>The saved transcript will be graded again without retranscribing the recording.</p></div>
            <button className="icon-button" aria-label="Close re-grade dialog" onClick={() => setRegradeOpen(false)} disabled={busy}><X size={18} /></button>
          </header>
          <div className="dialog-body">
            <label>Choose scorecard<select data-testid="regrade-scorecard" value={regradeScorecardId} onChange={(event) => setRegradeScorecardId(event.target.value)}>{scorecards?.scorecards.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
            {regradeScorecard && <div className="scorecard-preview"><div><span>Client rules</span><strong>{regradeClient || regradeScorecard.name}</strong></div><div><span>QA criteria</span><strong>{regradeRules.length}</strong></div><div><span>Critical checks</span><strong>{regradeCriticalCount}</strong></div></div>}
            <div className="regrade-warning"><TriangleAlert size={18} /><div><strong>Current grading will be replaced</strong><span>Automated decisions, evidence, reviewer overrides, and the final grade will be reset using the selected scorecard. The transcript and call details will remain unchanged.</span></div></div>
            <label className="force-regrade"><input type="checkbox" checked={forceRegrade} onChange={(event) => setForceRegrade(event.target.checked)} /><span><strong>Force re-grade</strong><small>Run the selected model again even when the transcript, scorecard, and learning revision are unchanged.</small></span></label>
          </div>
          <footer><button onClick={() => setRegradeOpen(false)} disabled={busy}>Cancel</button><button className="primary" data-testid="confirm-regrade" disabled={busy || !regradeScorecardId} onClick={async () => { if (await regradeResult(item.job.job_id, result.result_id, regradeScorecardId, { force: forceRegrade })) setRegradeOpen(false); }}>{busy ? <><RefreshCw className="spinning" size={16} /> Re-grading...</> : <><RefreshCw size={16} /> {forceRegrade ? "Force re-grade" : "Re-grade transcript"}</>}</button></footer>
        </section>
      </div>}
      {correctionDraft && <LearningCorrectionDialog draft={correctionDraft} busy={busy} onClose={() => setCorrectionDraft(null)} onSave={async (draft) => { await saveCorrection(draft); setCorrectionDraft(null); }} onSaveAndRegrade={async (draft) => { const nextState = await saveCorrection(draft); if (await regradeResult(item.job.job_id, result.result_id, regradeScorecardId, { force: true, learningState: nextState })) setCorrectionDraft(null); }} />}
    </section>
  );
}

function LearningAuditPanel({ audit }: { audit: LearningAudit }) {
  return <details className="learning-audit" data-testid="learning-audit">
    <summary><Brain size={16} /><strong>{audit.suppliedIds.length ? `Learned from ${audit.suppliedIds.length} verified correction${audit.suppliedIds.length === 1 ? "" : "s"}` : "No verified corrections applied"}</strong><span>Learning revision {audit.revision}</span></summary>
    <div>
      <p>{audit.consideredIds.length} considered · {audit.suppliedIds.length} supplied to the model · {audit.conflicts.length} withheld for conflict</p>
      {audit.suppliedIds.map((id) => <code key={id}>{id} · {audit.matchReasons[id] || "Applicable verified correction"}</code>)}
      {audit.conflicts.length > 0 && <p className="danger-text"><TriangleAlert size={15} /> Conflicting corrections withheld: {audit.conflicts.join(", ")}</p>}
    </div>
  </details>;
}

function LearningCorrectionDialog({ draft, busy, onClose, onSave, onSaveAndRegrade }: {
  draft: LearningCorrectionDraft;
  busy: boolean;
  onClose: () => void;
  onSave: (draft: LearningCorrectionDraft) => Promise<void>;
  onSaveAndRegrade?: (draft: LearningCorrectionDraft) => Promise<void>;
}) {
  const [value, setValue] = useState(draft);
  const [dialogError, setDialogError] = useState("");
  const [saving, setSaving] = useState<"save" | "regrade" | "">("");
  useEffect(() => { setValue(draft); setDialogError(""); }, [draft]);
  const answers = value.workflow === "qa"
    ? ["Pass", "Fail", "Needs review", "Not applicable"]
    : value.workflow === "missed_opportunity"
      ? ["Remove false finding", "Keep as missed opportunity", "Handled well"]
      : ["Handled well", "Move to missed opportunity", "Remove unsupported handled result"];
  async function submit(kind: "save" | "regrade") {
    setDialogError("");
    setSaving(kind);
    try {
      if (kind === "regrade" && onSaveAndRegrade) await onSaveAndRegrade(value);
      else await onSave(value);
    } catch (caught) {
      setDialogError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving("");
    }
  }
  return <div className="dialog-backdrop">
    <section className="regrade-dialog learning-dialog" role="dialog" aria-modal="true" aria-labelledby="learning-dialog-title" data-testid="learning-correction-dialog">
      <header><div className="dialog-icon"><Brain size={20} /></div><div><span className="eyebrow">Verified reviewer learning</span><h3 id="learning-dialog-title">{draft.id ? "Edit correction" : "Flag this answer"}</h3><p>Save a compact, transcript-backed example for future grading. No audio or full transcript is stored.</p></div><button className="icon-button" aria-label="Close correction dialog" onClick={onClose} disabled={busy || Boolean(saving)}><X size={18} /></button></header>
      <div className="dialog-body correction-form">
        <div className="correction-context"><span>{value.client}</span><span>{value.scorecardName}</span><span>{value.criterion}</span></div>
        <label>What was wrong<textarea value={value.originalAnswer} onChange={(event) => setValue({ ...value, originalAnswer: event.target.value })} /></label>
        <label>Corrected answer<select value={value.correctedAnswer} onChange={(event) => setValue({ ...value, correctedAnswer: event.target.value })}>{answers.map((answer) => <option key={answer}>{answer}</option>)}</select></label>
        <label>Exact verified evidence<textarea value={value.evidence} onChange={(event) => setValue({ ...value, evidence: event.target.value })} placeholder="Paste a short exact quote from this transcript." /><small>Evidence is rejected when it cannot be found in the transcript. Names and phone numbers are masked before storage.</small></label>
        <label>Concise interpretation rule<textarea value={value.rule} onChange={(event) => setValue({ ...value, rule: event.target.value })} placeholder="Example: When the customer clearly confirms ownership, grade Homeowner confirmed as Pass." /></label>
        <label>Scope<select value={value.scope} onChange={(event) => setValue({ ...value, scope: event.target.value as LearningScope })}><option value="client">This client only</option><option value="universal">Universal across clients</option></select><small>Universal corrections can affect other clients. Promote only rules that truly apply everywhere.</small></label>
        {dialogError && <div className="learning-conflict" role="alert"><TriangleAlert size={17} /><span>{dialogError}</span></div>}
      </div>
      <footer><button onClick={onClose} disabled={busy || Boolean(saving)}>Cancel</button><button onClick={() => void submit("save")} disabled={busy || Boolean(saving)}>{saving === "save" ? <><RefreshCw className="spinning" size={16} /> Saving...</> : "Save correction"}</button>{onSaveAndRegrade && <button className="primary" data-testid="save-correction-regrade" onClick={() => void submit("regrade")} disabled={busy || Boolean(saving)}>{saving === "regrade" ? <><RefreshCw className="spinning" size={16} /> Re-grading...</> : "Save correction and re-grade"}</button>}</footer>
    </section>
  </div>;
}

function highlight(text: string, needle: string, active: number) {
  if (!needle.trim()) return text;
  const lower = text.toLowerCase();
  const search = needle.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let match = 0;
  let index = lower.indexOf(search);
  while (index >= 0) {
    if (index > cursor) parts.push(text.slice(cursor, index));
    parts.push(<mark className={match === active ? "active" : ""} key={`${index}-${match}`}>{text.slice(index, index + needle.length)}</mark>);
    cursor = index + needle.length;
    match += 1;
    index = lower.indexOf(search, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}
