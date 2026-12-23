import { useState, type FormEvent } from "react";
import type { Outcome } from "@malleabo/ai";
import type { MalleaboUI } from "./index.js";

/** A plain sentence for each outcome. Write your own if you like: this is a starting point. */
export function says(outcome: Outcome): string {
  if (outcome.kind === "do") return `${outcome.label}.${outcome.unsure ? ` This part wasn't clear: ${outcome.unsure.join(", ")}.` : ""}`;
  if (outcome.kind === "same") return "It's already like that.";
  if (outcome.kind === "ask") return outcome.options.length > 1 ? "Did you mean one of these?" : "Would this help?";
  if (outcome.reason === "locked") return "That can't be changed here.";
  if (outcome.reason === "no-room") return "With these widths, they can't be placed like that. Try another size first.";
  if (outcome.reason === "missing") return "That isn't available here.";
  return outcome.reason === "absent" ? "That isn't on your screen." : "That isn't something this screen can do.";
}

export interface AskBarProps {
  /** What `useMalleabo` returned. */
  ui: MalleaboUI;
  placeholder?: string;
  className?: string;
  /** Show changes while the user types. Each pause in typing is a request to your model, so it costs about three times as much. Defaults to false. */
  live?: boolean;
}

/** A box to type in, with suggestions and undo. It has no styles of its own: use `className` and the `data-` attributes. */
export function AskBar({ ui, placeholder = "Ask to change this screen", className, live = false }: AskBarProps) {
  const [text, setText] = useState(""), [asked, setAsked] = useState(""), [outcome, setOutcome] = useState<Outcome | null>(null), [note, setNote] = useState(""), [busy, setBusy] = useState(false);
  const type = (value: string) => {
    setText(value);
    setOutcome(null); // the last reply says nothing about what is being typed now
    setNote("");
    if (live) ui.preview(value);
  };
  const run = async (action: () => Promise<Outcome | string>) => {
    setBusy(true);
    setOutcome(null);
    setNote("");
    try {
      const result = await action();
      if (typeof result === "string") setNote(result);
      else setOutcome(result);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const request = text.trim();
    if (!request || busy) return;
    void run(async () => {
      setAsked(request);
      const result = await ui.ask(request);
      setText("");
      return result;
    });
  };
  const draft = ui.previewing;
  return (
    <div className={className} data-ask-bar="">
      <form onSubmit={submit}>
        <input value={text} maxLength={500} autoComplete="off" aria-label={placeholder} placeholder={placeholder} onChange={(e) => type(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") type(""); }} />
        <button disabled={busy || !ui.ready}>Ask</button>
        <button type="button" disabled={busy || !ui.deltas.length} onClick={() => void run(async () => { await ui.undo(); return "Undone."; })}>Undo</button>
      </form>
      <p role="status" data-ask-reply="">{draft?.kind === "do" ? `Preview: ${says(draft)} Press Enter to keep it.` : outcome ? says(outcome) : note}</p>
      {outcome?.kind === "ask" && (
        <div data-ask-options="">
          {outcome.options.map((option) => (
            <button key={option.label} type="button" disabled={busy} onClick={() => void run(async () => { await ui.choose(option, asked); return `${option.label}.`; })}>{option.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
