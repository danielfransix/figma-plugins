import { Fragment, useId, useState } from "react";
import type { ReactElement } from "react";
import { Badge } from "@ds/ui/badge";
import { ArrowLeftIcon } from "@ds/ui/icons";
import { Button } from "@ds/ui/button";
import { IconButton } from "@ds/ui/icon-button";
import { InfoLabel } from "@/components/InfoLabel.tsx";
import { Checkbox } from "@ds/ui/checkbox";
import { Input } from "@ds/ui/input";
import { DisclosureSummary } from "@ds/ui/disclosure";
import { Radio, RadioGroup } from "@ds/ui/radio-group";
import { chatActions, useStore } from "../../host/useStore.ts";
import type { PermissionRequest, QuestionRequest } from "../../host/store.ts";
import { buildAnswers, emptyDraft, summarizeToolInput, truncate } from "./logic.ts";
import type { Draft, PromptQuestion } from "./logic.ts";

const OTHER = "\u0000other";

function Expandable({ text, code, maxChars, maxLines }: { text: string; code?: boolean; maxChars?: number; maxLines?: number }): ReactElement {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const t = truncate(text, maxChars, maxLines);
  return (
    <div className="min-w-0">
      <div
        id={contentId}
        className={`min-w-0 rounded-md bg-muted/60 px-3 py-[var(--ds-vspace-2)] text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] ${code ? "font-mono" : ""} ${open ? "max-h-60 overflow-auto" : ""}`}
      >
        {open || !t.truncated ? text : `${t.text}…`}
      </div>
      {t.truncated && (
        <button type="button" aria-expanded={open} aria-controls={contentId} className="mt-0.5 cursor-pointer rounded-sm px-1 py-1 text-muted-foreground text-xs underline underline-offset-2 hover:text-[var(--ds-text)] active:text-[var(--ds-text)]" onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

function ToolSummary({ tool, input }: { tool: string; input: unknown }): ReactElement | null {
  const s = summarizeToolInput(tool, input);
  if (s.kind === "command") return <Expandable text={s.command} code />;
  if (s.kind === "file") {
    return (
      <div className="flex min-w-0 flex-col gap-x-1 gap-y-[var(--ds-vspace-1)]">
        <div className="break-all font-mono text-xs">{s.path}</div>
        {s.preview !== undefined && (
          <>
            <div className="text-muted-foreground text-xs">{s.previewLabel}</div>
            <Expandable text={s.preview} code maxLines={5} />
          </>
        )}
      </div>
    );
  }
  if (!s.pairs.length) return null;
  return (
    <dl className="grid min-w-0 grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-2 gap-y-[var(--ds-vspace-1)] text-xs">
      {s.pairs.map((p) => (
        <Fragment key={p.key}>
          <dt className="py-[var(--ds-vspace-2)] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{p.key}</dt>
          <dd className="min-w-0">
            <Expandable text={p.value} maxChars={120} maxLines={3} />
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

function PermissionCard({ request }: { request: PermissionRequest }): ReactElement {
  const [done, setDone] = useState(false);
  const [denying, setDenying] = useState(false);
  const [reason, setReason] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const connected = useStore((s) => s.connection === "connected");
  const titleId = useId();
  const reasonId = useId();
  const blocked = done || !connected;
  const answer = (allow: boolean, message?: string) => {
    if (blocked) return;
    const sent = chatActions().respondPermission(request.requestId, allow, message);
    setDone(sent);
    setSendError(sent ? null : "Response not sent. Try again while connected. Your reason is still shown below.");
  };
  return (
    <section className="ds-section flex min-h-0 min-w-0 flex-col gap-y-[var(--ds-vspace-3)]" aria-labelledby={titleId}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-[var(--ds-vspace-1)]">
        <InfoLabel label={<span id={titleId} className="font-medium text-xs">Review tool request</span>}>
          Approve this tool call once, or deny it and tell the agent what to change.
        </InfoLabel>
        <Badge variant="warning" className="max-w-[60%] truncate" title={request.tool}>{request.tool}</Badge>
      </div>
      <div className="min-h-0 overflow-y-auto">
        <div className="ds-stack ds-stack--related">
          <ToolSummary tool={request.tool} input={request.input} />
          {request.description && <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">{request.description}</p>}
          {request.input !== undefined && (
            <details className="min-w-0 text-xs">
              <DisclosureSummary>Full tool input</DisclosureSummary>
              <div className="mt-[var(--ds-vspace-2)]"><Expandable text={JSON.stringify(request.input, null, 2) ?? String(request.input)} code maxLines={12} maxChars={1200} /></div>
            </details>
          )}
          {denying && (
            <div className="flex flex-col gap-y-[var(--ds-vspace-1)]">
              <label className="text-xs font-medium" htmlFor={reasonId}>Reason for denying (optional)</label>
              <Input
                id={reasonId}
                size="sm"
                autoFocus
                placeholder="Reason (optional)"
                value={reason}
                disabled={done}
                onChange={(e) => setReason(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") answer(false, reason.trim() || undefined);
                }}
              />
            </div>
          )}
          {!connected && <p className="m-0 text-muted-foreground text-xs" role="status">The host is disconnected. This tool call cannot be approved.</p>}
          {sendError && <p className="m-0 text-destructive-foreground text-xs" role="alert">{sendError}</p>}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-x-2 gap-y-[var(--ds-vspace-2)]">
        {denying ? (
          <>
            <IconButton label="Back" disabled={done} onClick={() => setDenying(false)}><ArrowLeftIcon /></IconButton>
            <Button size="sm" variant="destructive" disabled={blocked} onClick={() => answer(false, reason.trim() || undefined)}>Deny this call</Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="secondary" disabled={done} onClick={() => setDenying(true)}>Deny</Button>
            <Button size="sm" disabled={blocked} onClick={() => answer(true)}>Approve once</Button>
          </>
        )}
      </div>
    </section>
  );
}

function OptionRow({ control, label, description, disabled = false }: { control: ReactElement; label: string; description?: string; disabled?: boolean }): ReactElement {
  return (
    <label className={`flex min-w-0 items-start gap-x-2 gap-y-[var(--ds-vspace-2)] rounded-sm px-1 py-1 text-xs ${disabled ? "cursor-default" : "cursor-pointer hover:opacity-80 active:opacity-70"}`}>
      <span className="mt-0.5">{control}</span>
      <span className={`min-w-0 [overflow-wrap:anywhere] ${disabled ? "text-muted-foreground" : ""}`}>
        <span className="block font-medium">{label}</span>
        {description && <span className="block text-muted-foreground">{description}</span>}
      </span>
    </label>
  );
}

function QuestionBlock({ q, draft, disabled, onChange }: { q: PromptQuestion; draft: Draft; disabled: boolean; onChange: (d: Draft) => void }): ReactElement {
  const questionId = useId();
  const otherInput = (
    <Input
      size="sm"
      placeholder="Type your answer"
      aria-labelledby={questionId}
      value={draft.other}
      disabled={disabled}
      onFocus={() => !draft.otherOn && onChange({ ...draft, otherOn: true, selected: q.multiSelect ? draft.selected : [] })}
      onChange={(e) => onChange({ ...draft, other: e.target.value, otherOn: true, selected: q.multiSelect ? draft.selected : [] })}
    />
  );
  return (
    <div className="flex min-w-0 flex-col gap-x-2 gap-y-[var(--ds-vspace-2)]" role="group" aria-labelledby={questionId}>
      <div className="flex min-w-0 flex-col items-start gap-x-2 gap-y-[var(--ds-vspace-2)]">
        {q.header && <Badge variant="secondary" size="sm" className="max-w-full truncate" title={q.header}>{q.header}</Badge>}
        <p id={questionId} className="min-w-0 font-medium text-sm [overflow-wrap:anywhere]">
          {q.multiSelect && q.options.length > 0 ? (
            <InfoLabel label={<span className="min-w-0">{q.question}</span>}>Choose all that apply.</InfoLabel>
          ) : q.question}
        </p>
      </div>
      {q.options.length === 0 ? otherInput : q.multiSelect ? (
        <div className="flex flex-col gap-x-2 gap-y-[var(--ds-vspace-2)]">
          {q.options.map((o) => (
            <OptionRow
              key={o.label}
              label={o.label}
              description={o.description}
              disabled={disabled}
              control={
                <Checkbox
                  disabled={disabled}
                  checked={draft.selected.includes(o.label)}
                  onCheckedChange={(c) =>
                    onChange({ ...draft, selected: c ? [...draft.selected, o.label] : draft.selected.filter((l) => l !== o.label) })
                  }
                />
              }
            />
          ))}
          <OptionRow
            label="Other"
            disabled={disabled}
            control={<Checkbox disabled={disabled} checked={draft.otherOn} onCheckedChange={(c) => onChange({ ...draft, otherOn: c })} />}
          />
          {draft.otherOn && otherInput}
        </div>
      ) : (
        <RadioGroup
          aria-labelledby={questionId}
          className="gap-x-2 gap-y-[var(--ds-vspace-2)]"
          disabled={disabled}
          value={draft.otherOn ? OTHER : (draft.selected[0] ?? "")}
          onValueChange={(v) => {
            const val = String(v);
            onChange(val === OTHER ? { ...draft, otherOn: true, selected: [] } : { ...draft, otherOn: false, selected: [val] });
          }}
        >
          {q.options.map((o) => (
            <OptionRow key={o.label} label={o.label} description={o.description} disabled={disabled} control={<Radio value={o.label} />} />
          ))}
          <OptionRow label="Other" disabled={disabled} control={<Radio value={OTHER} />} />
          {draft.otherOn && otherInput}
        </RadioGroup>
      )}
    </div>
  );
}

function QuestionCard({ request }: { request: QuestionRequest }): ReactElement {
  const questions = request.questions as PromptQuestion[];
  const [drafts, setDrafts] = useState<Draft[]>(() => questions.map(emptyDraft));
  const [done, setDone] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const connected = useStore((s) => s.connection === "connected");
  const answers = buildAnswers(questions, drafts);
  const submit = () => {
    if (done || !answers || !connected) return;
    const sent = chatActions().respondQuestion(request.requestId, answers);
    setDone(sent);
    setSendError(sent ? null : "Answers not sent. Try again while connected. Your answers are still shown below.");
  };
  return (
    <section className="ds-section flex min-w-0 flex-col gap-x-4 gap-y-[var(--ds-vspace-4)]" aria-label="Question from the agent">
      <InfoLabel label={<span className="font-medium text-muted-foreground text-xs">Question from the agent</span>}>
        Answer each question to continue.
      </InfoLabel>
      {questions.map((q, i) => (
        <QuestionBlock
          key={`${i}:${q.question}`}
          q={q}
          draft={drafts[i] ?? emptyDraft()}
          disabled={done}
          onChange={(d) => setDrafts((all) => all.map((x, j) => (j === i ? d : x)))}
        />
      ))}
      {!connected && <p className="m-0 text-muted-foreground text-xs" role="status">The host is disconnected. These answers cannot be sent.</p>}
      {sendError && <p className="m-0 text-destructive-foreground text-xs" role="alert">{sendError}</p>}
      <div className="flex justify-end">
        <Button size="sm" disabled={done || !answers || !connected} onClick={submit}>{questions.length > 1 ? "Send answers" : "Send answer"}</Button>
      </div>
    </section>
  );
}

export function PromptStack(): ReactElement | null {
  const permissions = useStore((s) => s.permissionRequests);
  const questions = useStore((s) => s.questionRequests);
  const total = permissions.length + questions.length;
  if (total === 0) return null;
  const singlePermission = total === 1 && permissions.length === 1;
  return (
    <div className={`flex flex-col gap-y-[var(--ds-vspace-3)] ${singlePermission ? "min-h-0" : "shrink-0"}`}>
      {total > 1 && <div className="px-1 text-muted-foreground text-xs">{total} requests pending</div>}
      {permissions.map((r) => <PermissionCard key={r.requestId} request={r} />)}
      {questions.map((r) => <QuestionCard key={r.requestId} request={r} />)}
    </div>
  );
}
