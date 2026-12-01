"use client";

// Задачи по сделка със срок (0067) — списък в прозореца на сделката и малък
// знак „какво следва“ върху картите в „Продажби“.

import { useState } from "react";
import { useStore } from "./store";
import { Icon } from "./Icon";
import { leadNext, relDay, type Lead, type LeadTask } from "@/lib/data";

const fmtDue = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const toISO = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return toISO(d); };

// Готови задачи за хората преди офертата — един клик вместо писане.
const QUICK = ["Насрочи discovery call", "Проучи бизнеса и конкурентите", "Изпрати примери от наши видеа", "Подготви оферта", "Обади се за отговор"];

export function LeadNextChip({ lead, now }: { lead: Lead; now: number }) {
  const { leadTasks } = useStore();
  const n = leadNext(lead, leadTasks, now);
  return (
    <div className={"ld-next ld-next--" + n.tone} title={n.label + (n.when ? " · " + n.when : "")}>
      <span className="ld-next__dot" />
      <span className="ld-next__label">{n.label}</span>
      {n.when && <span className="ld-next__when">{n.when}</span>}
    </div>
  );
}

export function LeadTasks({ leadId }: { leadId: string }) {
  const { leadTasks, addLeadTask, toggleLeadTask, deleteLeadTask } = useStore();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [now] = useState(() => Date.now());
  const mine = leadTasks.filter((t) => t.lead_id === leadId);
  const open = mine.filter((t) => !t.done).sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999"));
  const done = mine.filter((t) => t.done);
  const add = (t = title) => { if (!t.trim()) return; addLeadTask(leadId, t, due); setTitle(""); setDue(""); };
  const used = new Set(mine.map((t) => t.title));

  const row = (t: LeadTask) => {
    const late = !t.done && !!t.due_date && t.due_date < toISO(new Date(now));
    return (
      <li key={t.id} className={"ld-task" + (t.done ? " ld-task--done" : "") + (late ? " ld-task--late" : "")}>
        <input type="checkbox" checked={t.done} onChange={() => toggleLeadTask(t.id)} aria-label={t.done ? "Върни като несвършена" : "Отбележи като готова"} />
        <span className="ld-task__title">{t.title}</span>
        {t.due_date && <span className="ld-task__due" title={t.due_date}>{t.done ? fmtDue(t.due_date) : `${fmtDue(t.due_date)} · ${relDay(t.due_date, now)}`}</span>}
        <button type="button" className="ld-task__x" onClick={() => deleteLeadTask(t.id)} aria-label="Изтрий задачата"><Icon name="close" /></button>
      </li>
    );
  };

  return (
    <div className="ld-tasks">
      <div className="ld-add">
        <input className="bm-input" value={title} placeholder="Какво трябва да се направи?" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <input className="bm-input ld-add__date" type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Срок" />
        <button type="button" className="bm-btn bm-btn--secondary" disabled={!title.trim()} onClick={() => add()}>Добави</button>
      </div>
      <div className="ld-quick">
        <span className="ld-quick__l">Срок:</span>
        {[["днес", 0], ["утре", 1], ["след 3 дни", 3], ["след седмица", 7]].map(([l, n]) => (
          <button key={l} type="button" className={due === inDays(n as number) ? "is-on" : ""} onClick={() => setDue(inDays(n as number))}>{l}</button>
        ))}
      </div>
      {QUICK.some((q) => !used.has(q)) && (
        <div className="ld-quick">
          <span className="ld-quick__l">Бързо:</span>
          {QUICK.filter((q) => !used.has(q)).map((q) => <button key={q} type="button" onClick={() => add(q)}>+ {q}</button>)}
        </div>
      )}
      {mine.length === 0
        ? <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Още няма задачи. Избери срок и натисни някоя от готовите, или напиши своя.</span>
        : <ul className="ld-list">{open.map(row)}{done.map(row)}</ul>}
    </div>
  );
}
