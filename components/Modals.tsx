"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Icon } from "./Icon";
import { Avatar } from "./Avatar";
import { Money } from "./MoneyLock";
import { LeadTasks } from "./LeadTasks";
import { useStore } from "./store";
import { CommentThread } from "./CommentThread";
import { CONTENT_TYPES, POST_STAGES, stagesForType, defaultStages, VIDEO_PACKAGES, ONBOARDING_TASKS, monthKey, monthLabel, HOOK_TYPES, approvalStatusMeta, clientReviewMeta, visibleClientsFor, driveThumbnailSrc, PIPELINE_STAGES, LEAD_SOURCES, todayISO, type ContentType } from "@/lib/data";
import { clientSchema, taskSchema, invoiceSchema, leadSchema, contentItemSchema, onboardSchema, cycleSchema, brandAnswersSchema, type ClientForm, type TaskForm, type InvoiceForm, type LeadForm, type ContentItemForm, type OnboardForm, type CycleForm } from "@/lib/schemas";
import { BRAND_SECTIONS, hasBrandValue, type BrandAnswers, type BrandColor, type BrandLink, type BrandQuestion } from "@/lib/brand";
import { BrandSectionsView } from "./BrandTab";
import { NewClientWizard, PackageModal } from "./NewClientWizard";
import { VideoFlow } from "./VideoFlow";
import { BrandImportBox, BrandImportSummary, type BrandImportData } from "./BrandImport";

function Shell({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="bm-modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bm-modal">
        <div className="bm-modal__header">
          <h3>{title}</h3>
          <button className="bm-btn bm-btn--ghost bm-btn--icon" onClick={onClose}><Icon name="close" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Err({ msg }: { msg?: string }) {
  return msg ? <span className="bm-error">{msg}</span> : null;
}

export function Modals() {
  const store = useStore();
  const { modal, closeModal } = store;
  if (!modal) return null;

  if (modal.kind === "confirm") {
    return (
      <Shell title={modal.title} onClose={closeModal}>
        <div className="bm-modal__body bm-text-muted">{modal.message}</div>
        <div className="bm-modal__footer">
          <button className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
          <button className="bm-btn bm-btn--danger" onClick={() => { modal.onConfirm(); closeModal(); }}>{modal.confirmLabel}</button>
        </div>
      </Shell>
    );
  }

  if (modal.kind === "newClient") return <NewClientWizard />;
  if (modal.kind === "package") return <PackageModal key={modal.clientId} clientId={modal.clientId} />;
  if (modal.kind === "client" && modal.mode === "create") return <NewClientWizard />;
  if (modal.kind === "client") return <ClientModal />;
  if (modal.kind === "task") return <TaskModal />;
  if (modal.kind === "lead") return <LeadModal />;
  if (modal.kind === "onboard") return <OnboardModal />;
  if (modal.kind === "content") return <ContentModal />;
  if (modal.kind === "importScripts") return <ScriptImportModal />;
  if (modal.kind === "createPosts") return <PostsCreateModal />;
  if (modal.kind === "password") return <PasswordModal />;
  if (modal.kind === "cycle") return <CycleModal />;
  if (modal.kind === "brand") return <BrandProfileModal />;
  if (modal.kind === "brandView") return <BrandViewModal />;
  return <InvoiceModal />;
}

// Read-only бранд профил за работниците (от Продукция) — те нямат достъп до
// /clients/[id] (там има пари), но трябва да спазват бранда на клиента.
function BrandViewModal() {
  const { modal, closeModal, clients, brandProfiles } = useStore();
  const clientId = modal?.kind === "brandView" ? modal.clientId : "";
  const client = clients.find((c) => c.id === clientId);
  const answers = brandProfiles.find((p) => p.client_id === clientId)?.answers;

  return (
    <Shell title={`Бранд профил — ${client?.name || ""}`} onClose={closeModal}>
      <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)", maxHeight: "70dvh", overflowY: "auto" }}>
        {answers ? (
          <BrandSectionsView answers={answers} />
        ) : (
          <div className="bm-alert bm-alert--info">Бранд профилът на този клиент още не е попълнен. Питай админа/мениджъра да импортира въпросника.</div>
        )}
      </div>
      <div className="bm-modal__footer">
        <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Затвори</button>
      </div>
    </Shell>
  );
}

// Няколко цвята от поставен текст: „#0090B5 син, #111 тъмен“ → всеки с името си.
function pastedColors(text: string): BrandColor[] {
  const out: BrandColor[] = [];
  for (const part of text.split(/(?=#[0-9a-fA-F]{3,6}\b)/)) {
    const m = part.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/);
    if (!m) continue;
    const hex = (m[0].length === 4 ? "#" + [...m[0].slice(1)].map((c) => c + c).join("") : m[0]).toLowerCase();
    const name = part.replace(m[0], "").replace(/[()\[\],;:—–-]/g, " ").replace(/\s+/g, " ").trim();
    if (!out.some((c) => c.hex === hex)) out.push(name ? { hex, name: name.slice(0, 80) } : { hex });
  }
  return out;
}

// Бранд въпросникът на клиент: ръчна редакция на всички секции + импорт на
// попълнения .docx шаблон (/api/import/brand разчита отговорите по номера).
// Полетата са динамични по BRAND_SECTIONS — затова useState, не react-hook-form.
function BrandProfileModal() {
  const { modal, closeModal, clients, brandProfiles, saveBrandAnswers } = useStore();
  const clientId = modal?.kind === "brand" ? modal.clientId : "";
  const clientName = clients.find((c) => c.id === clientId)?.name || "";
  const existing = brandProfiles.find((p) => p.client_id === clientId)?.answers;
  const [answers, setAnswers] = useState<BrandAnswers>(() => ({ ...(existing || {}) }));
  const [pendingImport, setPendingImport] = useState<BrandImportData | null>(null);
  const [lastImport, setLastImport] = useState<BrandImportData | null>(null);
  const [error, setError] = useState("");

  const set = (key: string, v: BrandAnswers[string]) => setAnswers((a) => ({ ...a, [key]: v }));
  const hasFilled = Object.values(answers).some((v) => hasBrandValue(v));

  // Импортът допълва: полетата, които ги няма във файла, остават както са.
  const applyImport = (imp: BrandImportData) => {
    setAnswers((a) => ({ ...a, ...imp.answers }));
    setLastImport(imp);
    setPendingImport(null);
    setError("");
  };
  // Ако файлът би сменил вече попълнено поле — питаме; иначе прилагаме направо.
  const onParsed = (imp: BrandImportData) => {
    const clash = Object.keys(imp.answers).some((k) => hasBrandValue(answers[k]) && JSON.stringify(answers[k]) !== JSON.stringify(imp.answers[k]));
    if (hasFilled && clash) setPendingImport(imp);
    else applyImport(imp);
  };

  const save = () => {
    const parsed = brandAnswersSchema.safeParse(answers);
    if (!parsed.success) { setError("Провери полетата: " + (parsed.error.issues[0]?.message || "невалидна стойност")); return; }
    // Чисти празните стойности, за да не пълним jsonb-а с боклук.
    const clean: BrandAnswers = {};
    for (const [k, v] of Object.entries(answers)) if (hasBrandValue(v)) clean[k] = v;
    saveBrandAnswers(clientId, clean);
  };

  const colorField = (q: BrandQuestion) => {
    const list = (answers[q.key] as BrandColor[] | undefined) || [];
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-2)" }}>
        {list.map((c, i) => (
          <div key={i} style={{ display: "flex", gap: "var(--bm-space-2)", alignItems: "center" }}>
            <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(c.hex) ? c.hex : "#000000"} onChange={(e) => set(q.key, list.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)))} style={{ width: 36, height: 32, padding: 2, border: "1px solid var(--bm-border)", borderRadius: "var(--bm-radius-sm)", background: "none", cursor: "pointer" }} />
            <input className="bm-input" style={{ width: 110, fontFamily: "var(--bm-font-mono)" }} value={c.hex} onChange={(e) => set(q.key, list.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)))} placeholder="#0090B5" />
            <input className="bm-input" style={{ flex: 1 }} value={c.name || ""} onChange={(e) => set(q.key, list.map((x, j) => (j === i ? { ...x, name: e.target.value || undefined } : x)))} placeholder="име / къде се ползва (по избор)" />
            <button type="button" className="bm-btn bm-btn--ghost bm-btn--icon" onClick={() => set(q.key, list.filter((_, j) => j !== i))}><Icon name="close" size={14} /></button>
          </div>
        ))}
        <div style={{ display: "flex", gap: "var(--bm-space-2)", flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className="bm-btn bm-btn--secondary bm-btn--sm" onClick={() => set(q.key, [...list, { hex: "#0090B5" }])}>+ Цвят</button>
          <input className="bm-input" style={{ flex: 1, minWidth: 200 }} aria-label="Постави няколко цвята наведнъж" placeholder="или постави няколко наведнъж: #0090B5 син, #111827 тъмен"
            onPaste={(e) => {
              const found = pastedColors(e.clipboardData.getData("text"));
              if (!found.length) return;
              e.preventDefault();
              const have = new Set(list.map((c) => c.hex.toLowerCase()));
              set(q.key, [...list, ...found.filter((c) => !have.has(c.hex))]);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              const el = e.currentTarget;
              const found = pastedColors(el.value);
              if (!found.length) return;
              const have = new Set(list.map((c) => c.hex.toLowerCase()));
              set(q.key, [...list, ...found.filter((c) => !have.has(c.hex))]);
              el.value = "";
            }} />
        </div>
      </div>
    );
  };

  const linkField = (q: BrandQuestion) => {
    const list = (answers[q.key] as BrandLink[] | undefined) || [];
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-2)" }}>
        {list.map((l, i) => (
          <div key={i} style={{ display: "flex", gap: "var(--bm-space-2)", alignItems: "center" }}>
            <input className="bm-input" style={{ flex: 2 }} value={l.url} onChange={(e) => set(q.key, list.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} placeholder="https://…" />
            <input className="bm-input" style={{ flex: 1 }} value={l.label || ""} onChange={(e) => set(q.key, list.map((x, j) => (j === i ? { ...x, label: e.target.value || undefined } : x)))} placeholder="описание (по избор)" />
            <button type="button" className="bm-btn bm-btn--ghost bm-btn--icon" onClick={() => set(q.key, list.filter((_, j) => j !== i))}><Icon name="close" size={14} /></button>
          </div>
        ))}
        <button type="button" className="bm-btn bm-btn--secondary bm-btn--sm" style={{ alignSelf: "flex-start" }} onClick={() => set(q.key, [...list, { url: "" }])}>+ Линк</button>
      </div>
    );
  };

  const field = (q: BrandQuestion) => {
    if (q.type === "colors") return colorField(q);
    if (q.type === "links") return linkField(q);
    if (q.type === "tags") {
      const list = (answers[q.key] as string[] | undefined) || [];
      return <input className="bm-input" value={list.join(", ")} onChange={(e) => set(q.key, e.target.value.split(",").map((t) => t.trim()).filter(Boolean))} placeholder="разделени със запетая" />;
    }
    if (q.type === "select") {
      return (
        <select className="bm-select" value={(answers[q.key] as string) || ""} onChange={(e) => set(q.key, e.target.value)}>
          <option value="">— не е избрано —</option>
          {(q.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    }
    if (q.type === "textarea") return <textarea className="bm-input" rows={3} value={(answers[q.key] as string) || ""} onChange={(e) => set(q.key, e.target.value)} />;
    return <input className="bm-input" value={(answers[q.key] as string) || ""} onChange={(e) => set(q.key, e.target.value)} />;
  };

  return (
    <Shell title={`Бранд профил — ${clientName}`} onClose={closeModal}>
      <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)", maxHeight: "65dvh", overflowY: "auto" }}>
        <BrandImportBox clientName={clientName} onParsed={onParsed} />
        {pendingImport && (
          <div className="bm-alert bm-alert--danger" style={{ display: "flex", gap: "var(--bm-space-3)", alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ flex: 1 }}>Файлът съдържа {Object.keys(pendingImport.answers).length} полета и ще смени част от вече попълнените. Останалите не се пипат.</span>
            <button type="button" className="bm-btn bm-btn--danger bm-btn--sm" onClick={() => applyImport(pendingImport)}>Смени ги</button>
            <button type="button" className="bm-btn bm-btn--secondary bm-btn--sm" onClick={() => setPendingImport(null)}>Отказ</button>
          </div>
        )}
        {lastImport && <BrandImportSummary data={lastImport} />}
        {lastImport && <div className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Прегледай полетата по-долу и натисни „Запази профила“.</div>}

        {BRAND_SECTIONS.map((s) => (
          <div key={s.key} style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-3)" }}>
            <div style={{ fontWeight: 700, fontSize: "var(--bm-text-sm)", color: "var(--bm-primary)", borderBottom: "1px solid var(--bm-border)", paddingBottom: 4 }}>{s.title}</div>
            {s.questions.map((q) => (
              <div key={q.key} className="bm-field">
                <label className="bm-label">{q.num}. {q.label}</label>
                {q.hint && <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)", marginBottom: 4 }}>{q.hint}</span>}
                {field(q)}
              </div>
            ))}
          </div>
        ))}
        <Err msg={error} />
      </div>
      <div className="bm-modal__footer">
        <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
        <button type="button" className="bm-btn bm-btn--primary" onClick={save}>Запази профила</button>
      </div>
    </Shell>
  );
}

function CycleModal() {
  const { closeModal, clients: allClients, cycles, startCycle } = useStore();
  const clients = allClients.filter((c) => !c.archived_at);
  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = useForm<CycleForm>({
    resolver: zodResolver(cycleSchema),
    // Бройката идва от договореното с клиента, не от твърда стойност.
    defaultValues: { client: clients[0]?.id ?? "", month: monthKey(), target_count: clients[0]?.videos_per_month || 0 },
  });
  const onSubmit = (f: CycleForm) => startCycle(f.client, f.month, f.target_count);
  const selClient = watch("client");
  const selMonth = watch("month");
  const existing = cycles.find((c) => c.client === selClient && c.month === selMonth);
  // Смяна на клиент/месец → показваме вече зададената бройка за месеца, иначе договорената.
  useEffect(() => {
    const cy = cycles.find((c) => c.client === selClient && c.month === selMonth);
    setValue("target_count", cy?.target_count || clients.find((c) => c.id === selClient)?.videos_per_month || 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selClient, selMonth]);

  return (
    <Shell title="Нов месечен цикъл" onClose={closeModal}>
      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)" }}>
          <div className="bm-alert bm-alert--info">{existing ? `За ${monthLabel(selMonth)} вече има цикъл — ще се смени само бройката му.` : "Това ще започне цикъл за месеца и ще уведоми стратега да започне идеи и сценарии."}</div>
          <div className="bm-field"><label className="bm-label">Клиент</label><select className="bm-select" {...register("client")}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select><Err msg={errors.client?.message} /></div>
          <div className="bm-form-row">
            <div className="bm-field"><label className="bm-label">Месец</label><input className="bm-input" type="month" {...register("month")} /><Err msg={errors.month?.message} /></div>
            <div className="bm-field"><label className="bm-label">Брой видеа</label><input className="bm-input" type="number" {...register("target_count", { valueAsNumber: true })} /><Err msg={errors.target_count?.message} /></div>
          </div>
        </div>
        <div className="bm-modal__footer">
          <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
          <button type="submit" className="bm-btn bm-btn--primary" disabled={isSubmitting}>{existing ? "Запази бройката" : "Започни цикъл"}</button>
        </div>
      </form>
    </Shell>
  );
}

function ClientModal() {
  const { modal, closeModal, addClient, updateClient, team, currentUser } = useStore();
  const editing = modal?.kind === "client" && modal.mode === "edit" ? modal.client : null;
  const ownerOpts = Array.from(new Set([currentUser.initials, ...team.map((m) => m.initials)]));
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<ClientForm>({
    resolver: zodResolver(clientSchema),
    defaultValues: editing
      ? { name: editing.name, industry: editing.industry, status: editing.status, mrr: editing.mrr, owner: editing.owner, health: editing.health, note: editing.note, editor: editing.editor ?? "", analysis_status: editing.analysis_status ?? "not_started", analysis_notes: editing.analysis_notes ?? "", brand_voice: editing.brand_voice ?? "", target_audience: editing.target_audience ?? "", brand_assets_url: editing.brand_assets_url ?? "", videos_per_month: editing.videos_per_month ?? 0, payment_terms_days: editing.payment_terms_days ?? 7, billing_email: editing.billing_email ?? "" }
      : { name: "", industry: "", status: "Active", mrr: 0, owner: currentUser.initials, health: "good", note: "", editor: "", analysis_status: "not_started", analysis_notes: "", brand_voice: "", target_audience: "", brand_assets_url: "", videos_per_month: 0, payment_terms_days: 7, billing_email: "" },
  });
  const onSubmit = (f: ClientForm) => (editing ? updateClient(editing.id, f) : addClient(f));

  return (
    <Shell title={editing ? "Редакция на клиент" : "Нов клиент"} onClose={closeModal}>
      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)" }}>
          <div className="bm-field"><label className="bm-label">Име на фирма</label><input className="bm-input" {...register("name")} placeholder="напр. Фирма ООД" /><Err msg={errors.name?.message} /></div>
          <div className="bm-form-row">
            <div className="bm-field"><label className="bm-label">Индустрия</label><input className="bm-input" {...register("industry")} placeholder="напр. Търговия" /><Err msg={errors.industry?.message} /></div>
            <div className="bm-field"><label className="bm-label">Месечно (EUR)</label><Money block><input className="bm-input" type="number" {...register("mrr", { valueAsNumber: true })} /></Money><Err msg={errors.mrr?.message} /></div>
          </div>
          <div className="bm-form-row bm-form-row--3">
            <div className="bm-field"><label className="bm-label">Видеа на месец</label><input className="bm-input" type="number" min={0} list="bm-video-packages" {...register("videos_per_month", { valueAsNumber: true })} /><datalist id="bm-video-packages">{VIDEO_PACKAGES.map((n) => <option key={n} value={n} />)}</datalist><span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Колкото е договорено с този клиент. Важи от текущия месец; 0 = не е зададена.</span><Err msg={errors.videos_per_month?.message} /></div>
            <div className="bm-field"><label className="bm-label">Срок за плащане (дни)</label><input className="bm-input" type="number" min={0} {...register("payment_terms_days", { valueAsNumber: true })} /><span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Дни след издаване на фактурата.</span><Err msg={errors.payment_terms_days?.message} /></div>
            <div className="bm-field"><label className="bm-label">Имейл за фактури</label><input className="bm-input" type="email" {...register("billing_email")} placeholder="office@firma.bg" /><Err msg={errors.billing_email?.message} /></div>
          </div>
          <div className="bm-form-row bm-form-row--3">
            <div className="bm-field"><label className="bm-label">Статус</label><select className="bm-select" {...register("status")}><option value="Active">Активен</option><option value="At risk">Риск</option><option value="Onboarding">Включване</option><option value="Churned">Напуснал</option></select></div>
            <div className="bm-field"><label className="bm-label">Състояние</label><select className="bm-select" {...register("health")}><option value="good">Стабилен</option><option value="watch">Наблюдение</option><option value="risk">Риск</option></select></div>
            <div className="bm-field"><label className="bm-label">Отговорник</label><select className="bm-select" {...register("owner")}>{ownerOpts.map((k) => <option key={k} value={k}>{k}</option>)}</select></div>
          </div>
          <div className="bm-field"><label className="bm-label">Видео монтажист (за продукция)</label><select className="bm-select" {...register("editor")}><option value="">— няма —</option>{ownerOpts.map((k) => <option key={k} value={k}>{k}</option>)}</select></div>
          <div className="bm-field"><label className="bm-label">Бележки</label><textarea className="bm-textarea" {...register("note")} placeholder="Контекст за акаунта…" /></div>
          <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: "var(--bm-space-4)", display: "flex", flexDirection: "column", gap: "var(--bm-space-3)" }}>
            <div className="bm-label" style={{ fontWeight: 700 }}>Бранд профил</div>
            <div className="bm-field"><label className="bm-label">Тон на гласа</label><textarea className="bm-textarea" {...register("brand_voice")} placeholder="напр. неформален, забавен, експертен…" /></div>
            <div className="bm-field"><label className="bm-label">Целева аудитория</label><textarea className="bm-textarea" {...register("target_audience")} placeholder="напр. жени 25-40, интересуващи се от…" /></div>
            <div className="bm-field"><label className="bm-label">Линк към бранд материали</label><input className="bm-input" {...register("brand_assets_url")} placeholder="Drive / Notion линк с лого, цветове…" /></div>
          </div>
          <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: "var(--bm-space-4)", display: "flex", flexDirection: "column", gap: "var(--bm-space-3)" }}>
            <div className="bm-field"><label className="bm-label">Бизнес анализ (преди старт на видеата)</label><select className="bm-select" {...register("analysis_status")}><option value="not_started">Не е започнат</option><option value="in_progress">В процес</option><option value="done">Готов</option></select></div>
            <div className="bm-field"><label className="bm-label">Бележки от анализа</label><textarea className="bm-textarea" {...register("analysis_notes")} placeholder="Изводи, целева аудитория, послания…" /></div>
          </div>
        </div>
        <div className="bm-modal__footer">
          <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
          <button type="submit" className="bm-btn bm-btn--primary" disabled={isSubmitting}>{editing ? "Запази" : "Добави клиент"}</button>
        </div>
      </form>
    </Shell>
  );
}

function TaskModal() {
  const { modal, closeModal, addTask, updateTask, deleteTask, openModal, currentUser, team, visibleClients } = useStore();
  const editing = modal?.kind === "task" && modal.mode === "edit" ? modal.task : null;
  const canAssign = currentUser.isAdmin || currentUser.level === "manager";
  const assigneeOpts = Array.from(new Set([currentUser.initials, ...team.map((m) => m.initials)]));
  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = useForm<TaskForm>({
    resolver: zodResolver(taskSchema),
    defaultValues: editing
      ? { title: editing.title, client: editing.client, priority: editing.priority, due: editing.due, estimate_hours: editing.estimate_hours ?? 0, assignee: editing.assignee, team_visible: (editing.visibility ?? "team") === "team" }
      : { title: "", client: visibleClients[0]?.id ?? "", priority: "medium", due: "Soon", estimate_hours: 0, assignee: currentUser.initials, team_visible: !currentUser.isAdmin },
  });
  // The client dropdown only offers what the CHOSEN assignee may see — a worker
  // must never receive a task for a client outside their access (Екип → достъп).
  const assignee = watch("assignee");
  const assigneeMember = team.find((m) => m.initials === assignee);
  const allowedClients = assigneeMember ? visibleClientsFor(assigneeMember.role, assigneeMember.client_ids, visibleClients) : visibleClients;
  const clientValue = watch("client");
  useEffect(() => {
    if (allowedClients.length && !allowedClients.some((c) => c.id === clientValue)) setValue("client", allowedClients[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignee]);
  const onSubmit = (f: TaskForm) => (editing ? updateTask(editing.id, f) : addTask(f));

  return (
    <Shell title={editing ? "Редакция на задача" : "Нова задача"} onClose={closeModal}>
      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)" }}>
          <div className="bm-field"><label className="bm-label">Заглавие на задача</label><input className="bm-input" {...register("title")} placeholder="напр. Изготви бюлетин за август" /><Err msg={errors.title?.message} /></div>
          <div className="bm-form-row">
            <div className="bm-field">
              <label className="bm-label">Клиент</label>
              <select className="bm-select" {...register("client")} disabled={allowedClients.length === 0}>{allowedClients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              {allowedClients.length === 0 && <span className="bm-error">Този изпълнител няма достъп до клиенти — задай му от Екип → достъп до клиенти.</span>}
              <Err msg={errors.client?.message} />
            </div>
            <div className="bm-field"><label className="bm-label">Приоритет</label><select className="bm-select" {...register("priority")}><option value="high">Висок</option><option value="medium">Среден</option><option value="low">Нисък</option></select></div>
          </div>
          {canAssign && (
            <div className="bm-field">
              <label className="bm-label">Изпълнител</label>
              <select className="bm-select" {...register("assignee")}>
                {assigneeOpts.map((k) => <option key={k} value={k}>{k === currentUser.initials ? `${k} (аз)` : `${k} — ${team.find((m) => m.initials === k)?.name || ""}`}</option>)}
              </select>
            </div>
          )}
          <div className="bm-form-row">
            <div className="bm-field"><label className="bm-label">Краен срок</label><input className="bm-input" {...register("due")} placeholder="напр. 15 юли" /></div>
            <div className="bm-field"><label className="bm-label">Оценка (часове)</label><input className="bm-input" type="number" step="0.5" {...register("estimate_hours", { valueAsNumber: true })} /><Err msg={errors.estimate_hours?.message} /></div>
          </div>
          {currentUser.isAdmin && (
            <>
              <label className="bm-checkbox" title="Изключено = виждате я само ти и изпълнителят">
                <input type="checkbox" {...register("team_visible")} /> Видима за целия екип
              </label>
            </>
          )}
          {editing && (
            <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: "var(--bm-space-4)" }}>
              <div className="bm-label" style={{ marginBottom: "var(--bm-space-2)" }}>Коментари</div>
              <CommentThread entityType="task" entityId={editing.id} />
            </div>
          )}
        </div>
        <div className="bm-modal__footer" style={{ justifyContent: editing && currentUser.isAdmin ? "space-between" : "flex-end" }}>
          {editing && currentUser.isAdmin && (
            <button
              type="button"
              className="bm-btn bm-btn--ghost"
              onClick={() => openModal({ kind: "confirm", title: "Изтриване на задача?", message: `Изтрий „${editing.title}“? Действието е необратимо.`, confirmLabel: "Изтрий", onConfirm: () => deleteTask(editing.id) })}
            >
              Delete
            </button>
          )}
          <div style={{ display: "flex", gap: "var(--bm-space-3)" }}>
            <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
            <button type="submit" className="bm-btn bm-btn--primary" disabled={isSubmitting || allowedClients.length === 0}>{editing ? "Запази" : "Добави задача"}</button>
          </div>
        </div>
      </form>
    </Shell>
  );
}

// ISO → стойност за <input type="datetime-local"> в местно време.
const toLocalInput = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

function LeadModal() {
  const { modal, closeModal, addLead, updateLead, deleteLead, openModal, currentUser, team, clients } = useStore();
  const editing = modal?.kind === "lead" && modal.mode === "edit" ? modal.lead : null;
  const ownerOpts = Array.from(new Set([currentUser.initials, ...team.map((m) => m.initials)]));
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = useForm<LeadForm>({
    resolver: zodResolver(leadSchema),
    defaultValues: editing
      ? { name: editing.name, contact: editing.contact, value: editing.value, stage: editing.stage, owner: editing.owner, source: editing.source ?? "cold", referred_by_client_id: editing.referred_by_client_id ?? "", referred_by_name: editing.referred_by_name ?? "", videos_per_month: editing.videos_per_month ?? 0, monthly_fee: editing.monthly_fee ?? 0, discovery_at: toLocalInput(editing.discovery_at), notes: editing.notes ?? "" }
      : { name: "", contact: "", value: 0, stage: "new", owner: currentUser.initials, source: "cold", referred_by_client_id: "", referred_by_name: "", videos_per_month: 0, monthly_fee: 0, discovery_at: "", notes: "" },
  });
  const onSubmit = (f: LeadForm) => (editing ? updateLead(editing.id, f) : addLead(f));
  const isReferral = watch("source") === "referral";

  return (
    <Shell title={editing ? "Редакция на сделка" : "Нова сделка"} onClose={closeModal}>
      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)" }}>
          <div className="bm-field"><label className="bm-label">Сделка / фирма</label><input className="bm-input" {...register("name")} placeholder="напр. Халсион Хотели" /><Err msg={errors.name?.message} /></div>
          <div className="bm-field"><label className="bm-label">Контакт</label><input className="bm-input" {...register("contact")} placeholder="напр. Иван Петров" /></div>
          <div className="bm-form-row bm-form-row--3">
            <div className="bm-field"><label className="bm-label">Стойност (EUR)</label><Money block><input className="bm-input" type="number" {...register("value", { valueAsNumber: true })} /></Money><Err msg={errors.value?.message} /></div>
            <div className="bm-field"><label className="bm-label">Етап</label><select className="bm-select" {...register("stage")}>{PIPELINE_STAGES.map((s) => <option key={s.key} value={s.key}>{s.title}</option>)}</select></div>
            <div className="bm-field"><label className="bm-label">Отговорник</label><select className="bm-select" {...register("owner")}>{ownerOpts.map((k) => <option key={k} value={k}>{k}</option>)}</select></div>
          </div>
          <div className="bm-form-row">
            <div className="bm-field"><label className="bm-label">Видеа на месец</label><input className="bm-input" type="number" min={0} placeholder="напр. 10" {...register("videos_per_month", { valueAsNumber: true })} /><span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Пренася се в клиента, когато сделката се спечели.</span><Err msg={errors.videos_per_month?.message} /></div>
            <div className="bm-field"><label className="bm-label">Месечна такса (EUR)</label><Money block><input className="bm-input" type="number" min={0} step="0.01" {...register("monthly_fee", { valueAsNumber: true })} /></Money><Err msg={errors.monthly_fee?.message} /></div>
          </div>
          <div className="bm-form-row">
            <div className="bm-field"><label className="bm-label">Източник</label><select className="bm-select" {...register("source")}>{LEAD_SOURCES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></div>
            {isReferral && (
              <div className="bm-field"><label className="bm-label">Препоръчан от (клиент)</label><select className="bm-select" {...register("referred_by_client_id")}><option value="">— външен / впиши име —</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            )}
          </div>
          {isReferral && (
            <div className="bm-field"><label className="bm-label">…или име на препоръчител (ако не е клиент)</label><input className="bm-input" {...register("referred_by_name")} placeholder="напр. Мария Георгиева" /></div>
          )}

          <div className="ld-sec">
            <div className="ld-sec__t">Discovery call</div>
            <div className="bm-field"><label className="bm-label">Кога е разговорът</label><input className="bm-input" type="datetime-local" step={900} {...register("discovery_at")} /><span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Показва се върху картата и в „Преди офертата“. Празно = още не е насрочен.</span></div>
            <div className="bm-field"><label className="bm-label">Бележки от разговора</label><textarea className="bm-textarea" style={{ minHeight: 90 }} {...register("notes")} placeholder="Какво продават · какъв е проблемът · бюджет · кой взема решението · кога искат да започнат" /></div>
          </div>

          <div className="ld-sec">
            <div className="ld-sec__t">Задачи със срок</div>
            {editing
              ? <LeadTasks leadId={editing.id} />
              : <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Първо добави сделката — после я отвори и сложи задачите със срок.</span>}
          </div>
        </div>
        <div className="bm-modal__footer" style={{ justifyContent: editing && currentUser.isAdmin ? "space-between" : "flex-end" }}>
          {editing && currentUser.isAdmin && (
            <button type="button" className="bm-btn bm-btn--ghost" onClick={() => openModal({ kind: "confirm", title: "Изтриване на сделка?", message: `Изтрий ${editing.name}? Действието е необратимо.`, confirmLabel: "Изтрий", onConfirm: () => deleteLead(editing.id) })}>Изтрий</button>
          )}
          <div style={{ display: "flex", gap: "var(--bm-space-3)" }}>
            <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
            {editing && editing.stage === "won" && !editing.client_id && (
              <button type="button" className="bm-btn bm-btn--secondary" onClick={() => openModal({ kind: "onboard", lead: editing })}>Включи като клиент</button>
            )}
            <button type="submit" className="bm-btn bm-btn--primary" disabled={isSubmitting}>{editing ? "Запази" : "Добави сделка"}</button>
          </div>
        </div>
      </form>
    </Shell>
  );
}

function OnboardModal() {
  const { modal, closeModal, onboardLead, team, currentUser } = useStore();
  const lead = modal?.kind === "onboard" ? modal.lead : null;
  const ownerOpts = Array.from(new Set([currentUser.initials, ...team.map((m) => m.initials)]));
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = useForm<OnboardForm>({
    resolver: zodResolver(onboardSchema),
    // Бройката и таксата идват от сделката. Няма подразбиране за бройката —
    // ако не е попълнена в сделката, трябва да се избере тук.
    defaultValues: { name: lead?.name ?? "", industry: "", mrr: lead?.monthly_fee || lead?.value || 0, owner: lead?.owner ?? currentUser.initials, editor: "", videos_per_month: lead?.videos_per_month || 0 },
  });
  if (!lead) return null;
  const selCount = watch("videos_per_month") || 0;
  const onSubmit = (f: OnboardForm) => onboardLead(lead.id, f);

  return (
    <Shell title="Включване на нов клиент" onClose={closeModal}>
      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)" }}>
          <div className="bm-alert bm-alert--info">Това ще създаде клиент, чеклист за включване и съдържателен план. Прегледай преди да потвърдиш.</div>
          <div className="bm-field"><label className="bm-label">Име на клиент</label><input className="bm-input" {...register("name")} /><Err msg={errors.name?.message} /></div>
          <div className="bm-form-row">
            <div className="bm-field"><label className="bm-label">Индустрия</label><input className="bm-input" {...register("industry")} placeholder="напр. Търговия" /><Err msg={errors.industry?.message} /></div>
            <div className="bm-field"><label className="bm-label">Месечно (EUR)</label><Money block><input className="bm-input" type="number" {...register("mrr", { valueAsNumber: true })} /></Money><Err msg={errors.mrr?.message} /></div>
          </div>
          <div className="bm-form-row">
            <div className="bm-field"><label className="bm-label">Отговорник</label><select className="bm-select" {...register("owner")}>{ownerOpts.map((k) => <option key={k} value={k}>{k}</option>)}</select></div>
            <div className="bm-field"><label className="bm-label">Видео монтажист</label><select className="bm-select" {...register("editor")}><option value="">— няма —</option>{ownerOpts.map((k) => <option key={k} value={k}>{k}</option>)}</select></div>
          </div>
          <div className="bm-field"><label className="bm-label">Видеа на месец</label><input className="bm-input" type="number" min={1} placeholder="напр. 10" {...register("videos_per_month", { valueAsNumber: true })} /><Err msg={errors.videos_per_month?.message} /></div>

          <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: "var(--bm-space-4)", display: "flex", flexDirection: "column", gap: "var(--bm-space-2)" }}>
            <div className="bm-label" style={{ fontWeight: 700 }}>Какво ще се създаде</div>
            <div className="bm-text-muted" style={{ fontSize: "var(--bm-text-sm)" }}>{ONBOARDING_TASKS.length} задачи за включване + месечен цикъл за {monthLabel(monthKey())}{selCount ? ` с ${selCount} видеа` : ""}. Всеки следващ месец се отваря автоматично със същата бройка.</div>
            <ul style={{ margin: 0, paddingLeft: "1.1rem", display: "flex", flexDirection: "column", gap: 2 }}>
              {ONBOARDING_TASKS.map((t) => <li key={t.title} style={{ fontSize: "var(--bm-text-xs)", color: "var(--bm-text-subtle)" }}>{t.title}</li>)}
            </ul>
          </div>
        </div>
        <div className="bm-modal__footer">
          <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
          <button type="submit" className="bm-btn bm-btn--primary" disabled={isSubmitting}>Включи клиента</button>
        </div>
      </form>
    </Shell>
  );
}


// Резултати от публикувано видео (гледания, харесвания…) — админът ги въвежда
// ръчно или ги дърпа автоматично (/api/metrics/fetch, където платформата
// позволява). Клиентът ги вижда в публичния си портал (/portal/<token>).
function MetricsEditor({ itemId }: { itemId: string }) {
  const { videoMetrics, saveVideoMetrics } = useStore();
  const existing = videoMetrics.find((m) => m.content_item_id === itemId);
  const [f, setF] = useState({
    platform: existing?.platform || "",
    url: existing?.url || "",
    views: existing?.views || 0,
    likes: existing?.likes || 0,
    comments: existing?.comments || 0,
    shares: existing?.shares || 0,
  });
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [msg, setMsg] = useState("");
  const num = (v: string) => Math.max(0, parseInt(v || "0", 10) || 0);

  const autoFetch = async () => {
    if (!f.url.trim()) { setMsg("Първо постави линк към публикацията."); return; }
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/metrics/fetch?url=" + encodeURIComponent(f.url.trim()));
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Грешка при дърпане.");
      setF((p) => ({
        ...p,
        platform: j.platform || p.platform,
        views: typeof j.views === "number" ? j.views : p.views,
        likes: typeof j.likes === "number" ? j.likes : p.likes,
        comments: typeof j.comments === "number" ? j.comments : p.comments,
      }));
      setMsg(j.note || "Данните са дръпнати — прегледай и запази.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Грешка при дърпане.");
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    saveVideoMetrics(itemId, f);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: "var(--bm-space-4)", display: "flex", flexDirection: "column", gap: "var(--bm-space-3)" }}>
      <div className="bm-label">Резултати от публикацията (вижда ги клиентът в портала си)</div>
      <div className="bm-form-row">
        <div className="bm-field">
          <label className="bm-label">Платформа</label>
          <select className="bm-select" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })}>
            <option value="">—</option>
            <option>Instagram</option><option>TikTok</option><option>YouTube</option><option>Facebook</option>
          </select>
        </div>
        <div className="bm-field">
          <label className="bm-label">Линк към публикацията</label>
          <input className="bm-input" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://…" />
        </div>
      </div>
      <div className="bm-form-row">
        <div className="bm-field"><label className="bm-label">Гледания</label><input className="bm-input" type="number" min={0} value={f.views} onChange={(e) => setF({ ...f, views: num(e.target.value) })} /></div>
        <div className="bm-field"><label className="bm-label">Харесвания</label><input className="bm-input" type="number" min={0} value={f.likes} onChange={(e) => setF({ ...f, likes: num(e.target.value) })} /></div>
      </div>
      <div className="bm-form-row">
        <div className="bm-field"><label className="bm-label">Коментари</label><input className="bm-input" type="number" min={0} value={f.comments} onChange={(e) => setF({ ...f, comments: num(e.target.value) })} /></div>
        <div className="bm-field"><label className="bm-label">Споделяния</label><input className="bm-input" type="number" min={0} value={f.shares} onChange={(e) => setF({ ...f, shares: num(e.target.value) })} /></div>
      </div>
      {msg && <div className="bm-alert bm-alert--info" style={{ fontSize: "var(--bm-text-xs)" }}>{msg}</div>}
      <div style={{ display: "flex", gap: "var(--bm-space-2)", flexWrap: "wrap" }}>
        <button type="button" className="bm-btn bm-btn--secondary bm-btn--sm" disabled={busy} onClick={autoFetch}>{busy ? "Дърпам…" : "Дръпни автоматично"}</button>
        <button type="button" className="bm-btn bm-btn--primary bm-btn--sm" onClick={save}>{saved ? "✓ Запазено" : "Запази резултатите"}</button>
      </div>
    </div>
  );
}

function ContentModal() {
  const { modal, closeModal, addContentItem, updateContentItem, deleteContentItem, openModal, currentUser, team, clients, contentItems, approvals, requestApproval, dismissSuggestion, setStageAssignee, setStageStatus, saveCorrections, setCorrectionsDone, sendToClientReview, withdrawClientReview, getPortalLink, cycles } = useStore();
  const editing = modal?.kind === "content" && modal.mode === "edit" ? modal.item : null;
  const live = editing ? contentItems.find((c) => c.id === editing.id) : null;
  const stages = live?.stages || [];
  // Admins AND managers distribute the production work (кой какво прави).
  const canAssignStages = currentUser.isAdmin || currentUser.level === "manager";
  // Датите и „Публикувано“ са само за Публикуващия кръг — иначе полето Дата
  // е заден вход към насрочване покрай заключения календар.
  const canPublish = canAssignStages || (team.find((m) => m.initials === currentUser.initials)?.roles || []).includes("review");
  // Корекции: пише ги този, който е на етап „Преглед“; отмята ги монтажистът
  // (при пост — този на „Дизайн“). Админ/мениджър могат и двете.
  const editStageKey = ((live?.type ?? editing?.type) === "post") ? "design" : "edit";
  const stageOwner = (key: string) => stages.find((x) => x.key === key)?.assignee;
  const canWriteCorrections = canAssignStages || stageOwner("review") === currentUser.initials;
  const canResolveCorrections = canAssignStages || stageOwner(editStageKey) === currentUser.initials;
  const liveCorrections = live?.corrections ?? "";
  const corrDone = live?.corrections_done ?? false;
  const [corrDraft, setCorrDraft] = useState(liveCorrections);
  useEffect(() => { setCorrDraft(liveCorrections); }, [liveCorrections]);
  const assigneeOpts = Array.from(new Set([currentUser.initials, ...team.map((m) => m.initials)]));
  const createCtx = modal?.kind === "content" && modal.mode === "create" ? modal : null;
  // Преглед от клиента в портала: праща го отговорникът на „Преглед“ (или
  // админ/мениджър), когато видеото е стигнало този етап.
  const canSendReview = canAssignStages || stageOwner("review") === currentUser.initials;
  const crStatus = live?.client_review_status ?? "";
  const crMeta = clientReviewMeta(crStatus);
  const showClientReview = !!editing && (crStatus !== "" || (live?.current_stage ?? editing.current_stage) === "review");
  const [portalCopied, setPortalCopied] = useState(false);
  const fmtWhen = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("bg-BG", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
  const copyPortalLink = async () => {
    if (!live) return;
    const token = await getPortalLink(live.client);
    if (!token) return;
    try { await navigator.clipboard.writeText(`${window.location.origin}/portal/${token}`); setPortalCopied(true); setTimeout(() => setPortalCopied(false), 2500); } catch { /* clipboard отказан */ }
  };
  const clientId = editing ? (live?.client ?? "") : (createCtx?.clientId ?? "");
  const client = clients.find((c) => c.id === clientId);
  const { register, handleSubmit, getValues, setValue, watch, formState: { errors, isSubmitting } } = useForm<ContentItemForm>({
    resolver: zodResolver(contentItemSchema),
    defaultValues: editing
      ? { date: editing.date ?? "", publish_time: (editing.publish_time ?? "").slice(0, 5), type: editing.type, title: editing.title, notes: editing.notes, hook: editing.hook ?? "", hook_type: editing.hook_type ?? "", script: editing.script ?? "", cta: editing.cta ?? "", caption: editing.caption ?? "", footage_url: editing.footage_url ?? "", thumbnail_url: editing.thumbnail_url ?? "", final_url: editing.final_url ?? "", published: editing.published ?? false, cycle_month: cycles.find((c) => c.id === (live?.cycle_id ?? editing.cycle_id))?.month ?? "" }
      : { date: createCtx?.date ?? "", publish_time: "", type: "promo", title: "", notes: "", hook: "", hook_type: "", script: "", cta: "", caption: "", footage_url: "", thumbnail_url: "", final_url: "", published: false, cycle_month: "" },
  });
  const onSubmit = (f: ContentItemForm) => (editing ? updateContentItem(editing.id, f) : addContentItem(createCtx!.clientId, f));
  // Постът има различни полета: без Кука/Сценарий/CTA, с „Текст на поста“.
  const isPost = watch("type") === "post";

  // ---- AI helpers ----
  interface ScriptVariant { hook: string; hook_type: string; body: string; payoff: string; cta: string }
  const [aiBusy, setAiBusy] = useState<"" | "script" | "caption">("");
  const [aiError, setAiError] = useState("");
  const [variants, setVariants] = useState<ScriptVariant[]>([]);
  const brandCtx = { clientName: client?.name, industry: client?.industry, brandVoice: client?.brand_voice, targetAudience: client?.target_audience };

  const genScript = async () => {
    const title = getValues("title").trim();
    if (!title) { setAiError("Първо напиши заглавие/тема."); return; }
    setAiBusy("script"); setAiError(""); setVariants([]);
    try {
      const res = await fetch("/api/ai/script", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, notes: getValues("notes"), type: getValues("type"), ...brandCtx }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Грешка при генериране.");
      setVariants(data.variants as ScriptVariant[]);
    } catch (e) { setAiError(e instanceof Error ? e.message : "Грешка при генериране."); }
    finally { setAiBusy(""); }
  };

  const applyVariant = (v: ScriptVariant) => {
    setValue("hook", v.hook);
    setValue("hook_type", HOOK_TYPES.some((h) => h.id === v.hook_type) ? v.hook_type : "");
    setValue("script", [v.body, v.payoff].filter(Boolean).join("\n\n"));
    setValue("cta", v.cta);
    setVariants([]);
  };

  const genCaption = async () => {
    const title = getValues("title").trim();
    if (!title) { setAiError("Първо напиши заглавие/тема."); return; }
    setAiBusy("caption"); setAiError("");
    try {
      const res = await fetch("/api/ai/caption", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, script: getValues("script"), ...brandCtx }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Грешка при генериране.");
      // Полето „Хаштагове“ отпадна — закачаме ги на нов ред под caption-а.
      const tags = (data.hashtags as string[]).map((h) => "#" + h.replace(/^#/, "")).join(" ");
      setValue("caption", [data.caption as string, tags].filter(Boolean).join("\n\n"));
    } catch (e) { setAiError(e instanceof Error ? e.message : "Грешка при генериране."); }
    finally { setAiBusy(""); }
  };

  // ---- Client approval (magic link) ----
  const approval = editing ? approvals.find((a) => a.content_item_id === editing.id) : null;
  const [reviewUrl, setReviewUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const makeLink = async () => {
    if (!editing) return;
    const token = await requestApproval(editing.id);
    if (!token) { setAiError("Линкът не можа да бъде създаден."); return; }
    const url = `${window.location.origin}/review/${token}`;
    setReviewUrl(url);
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); }
  };

  return (
    <Shell title={editing ? "Редакция на съдържание" : "Ново съдържание"} onClose={closeModal}>
      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)" }}>
          {aiError && <div className="bm-alert bm-alert--danger">{aiError}</div>}
          <div className="bm-form-row bm-form-row--3">
            <div className="bm-field"><label className="bm-label">Дата</label><input className="bm-input" type="date" disabled={!canPublish} title={canPublish ? "" : "Датите се насрочват от админ, мениджър или Публикуващ"} {...register("date")} /><Err msg={errors.date?.message} /></div>
            <div className="bm-field"><label className="bm-label">Час на публикуване</label><input className="bm-input" type="time" step={300} disabled={!canPublish} title={canPublish ? "Празно = 18:00. Ако видеото вече е насрочено, смяната го мести навсякъде (FB, IG, TikTok)." : "Часът се насрочва от админ, мениджър или Публикуващ"} {...register("publish_time")} /></div>
            <div className="bm-field"><label className="bm-label">Тип</label><select className="bm-select" {...register("type")}>{CONTENT_TYPES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
          </div>
          {!isPost && (
            <div className="bm-form-row">
              <div className="bm-field">
                <label className="bm-label">Месец на пакета</label>
                <input className="bm-input" type="month" disabled={!canAssignStages} title={canAssignStages ? "" : "Месецът се сменя от админ или мениджър"} {...register("cycle_month")} />
                <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Към бройката на кой месец се брои видеото. Празно = месецът на датата, иначе текущият.</span>
              </div>
              <div className="bm-field">
                <label className="bm-label">Предадено на</label>
                <div className="bm-input" style={{ display: "flex", alignItems: "center", background: "var(--bm-surface-2, transparent)", color: live?.delivered_at ? "var(--bm-text)" : "var(--bm-text-subtle)" }}>{live?.delivered_at ? new Date(live.delivered_at).toLocaleDateString("bg-BG", { day: "2-digit", month: "long", year: "numeric" }) : "още не е готово"}</div>
                <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Записва се само, когато видеото стигне „Публикуване“.</span>
              </div>
            </div>
          )}
          <div className="bm-field"><label className="bm-label">Заглавие</label><input className="bm-input" {...register("title")} placeholder="напр. промо продукт" /><Err msg={errors.title?.message} /></div>
          <div className="bm-field"><label className="bm-label">{isPost ? "Задание" : "Бележки"}</label><textarea className="bm-textarea" {...register("notes")} placeholder={isPost ? "Какво да казва постът, акценти, визия…" : "Бриф, референции, бележки…"} /></div>

          {/* Корекции — всичко за поправка на едно място, за да го чете монтажистът.
              Записва се отделно от формата (собствен бутон), защото правата и
              жизненият му цикъл са различни от останалите полета. */}
          {editing && (
            <div
              className="bm-field"
              style={liveCorrections && !corrDone
                ? { border: "1px solid var(--bm-warning-500)", background: "var(--bm-warning-50)", borderRadius: "var(--bm-radius-md)", padding: "var(--bm-space-3)", gap: "var(--bm-space-2)" }
                : { border: "1px solid var(--bm-border)", borderRadius: "var(--bm-radius-md)", padding: "var(--bm-space-3)", gap: "var(--bm-space-2)" }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--bm-space-2)" }}>
                <label className="bm-label" style={{ fontWeight: 700, margin: 0 }}>✂️ Корекции</label>
                {liveCorrections && (
                  <span className={"bm-badge " + (corrDone ? "bm-badge--success" : "bm-badge--warning")}>{corrDone ? "Отстранени" : "За поправка"}</span>
                )}
              </div>
              {liveCorrections && live?.corrections_by && (
                <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>
                  от {team.find((m) => m.initials === live.corrections_by)?.name || live.corrections_by}
                  {live.corrections_at ? " · " + new Date(live.corrections_at).toLocaleString("bg-BG", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : ""}
                </span>
              )}
              <textarea
                className="bm-textarea"
                style={{ minHeight: 120 }}
                value={corrDraft}
                readOnly={!canWriteCorrections}
                onChange={(e) => setCorrDraft(e.target.value)}
                placeholder={canWriteCorrections ? "Какво да се поправи — по точки, с таймкодове…" : "Корекциите се пишат от отговорника на етап Преглед."}
              />
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--bm-space-2)", flexWrap: "wrap" }}>
                <label className="bm-checkbox" title={canResolveCorrections ? "" : "Отмята се от монтажиста по видеото"}>
                  <input
                    type="checkbox"
                    checked={corrDone}
                    disabled={!canResolveCorrections || !liveCorrections}
                    onChange={(e) => setCorrectionsDone(editing.id, e.target.checked)}
                  /> Отстранени
                </label>
                {canWriteCorrections && (
                  <button
                    type="button"
                    className="bm-btn bm-btn--secondary bm-btn--sm"
                    disabled={corrDraft === liveCorrections}
                    onClick={() => saveCorrections(editing.id, corrDraft)}
                  >Запази корекциите</button>
                )}
              </div>
            </div>
          )}

          {!isPost && (
          <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: "var(--bm-space-4)", display: "flex", flexDirection: "column", gap: "var(--bm-space-3)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div className="bm-label" style={{ fontWeight: 700 }}>Сценарий (Hook → Стойност → CTA)</div>
              <button type="button" className="bm-btn bm-btn--secondary bm-btn--sm" disabled={aiBusy !== ""} onClick={genScript}>{aiBusy === "script" ? "Генерирам…" : "✨ Генерирай с AI"}</button>
            </div>
            {variants.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-2)" }}>
                {variants.map((v, i) => (
                  <div key={i} style={{ border: "1px solid var(--bm-border)", borderRadius: "var(--bm-radius-md)", padding: "var(--bm-space-3)", display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: "var(--bm-space-2)", alignItems: "flex-start" }}>
                      <div style={{ fontWeight: 600, fontSize: "var(--bm-text-sm)" }}>🪝 {v.hook}</div>
                      <button type="button" className="bm-btn bm-btn--primary bm-btn--sm" onClick={() => applyVariant(v)}>Използвай</button>
                    </div>
                    <div className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)", whiteSpace: "pre-wrap", maxHeight: 72, overflow: "hidden" }}>{v.body}</div>
                  </div>
                ))}
              </div>
            )}
            <div className="bm-form-row bm-form-row--hook">
              <div className="bm-field"><label className="bm-label">Кука (първите 2-3 сек)</label><input className="bm-input" {...register("hook")} placeholder="Изречението, което спира скрола…" /></div>
              <div className="bm-field"><label className="bm-label">Тип кука</label><select className="bm-select" {...register("hook_type")}><option value="">—</option>{HOOK_TYPES.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}</select></div>
            </div>
            <div className="bm-field"><label className="bm-label">Тяло на сценария</label><textarea className="bm-textarea" style={{ minHeight: 140 }} {...register("script")} placeholder="Стойностните точки на видеото (импортира се от .docx или се пише тук)…" /></div>
            <div className="bm-field"><label className="bm-label">CTA (призив към действие)</label><input className="bm-input" {...register("cta")} placeholder="напр. Последвай ни за още / Пиши ни в direct…" /></div>
          </div>
          )}

          <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: "var(--bm-space-4)", display: "flex", flexDirection: "column", gap: "var(--bm-space-3)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div className="bm-label" style={{ fontWeight: 700 }}>{isPost ? "Съдържание на поста" : "Публикуване"}</div>
              <button type="button" className="bm-btn bm-btn--secondary bm-btn--sm" disabled={aiBusy !== ""} onClick={genCaption}>{aiBusy === "caption" ? "Генерирам…" : "✨ AI caption + хаштагове"}</button>
            </div>
            <div className="bm-field"><label className="bm-label">{isPost ? "Текст на поста" : "Caption"}</label><textarea className="bm-textarea" style={isPost ? { minHeight: 140 } : undefined} {...register("caption")} placeholder={isPost ? "Пълният текст на поста — кука в първия ред…" : "Описанието на публикацията — кука в първия ред…"} /></div>
            <div className="bm-field">
              <label className="bm-label">{isPost ? "Визия / материали (линк)" : "Суров материал (линк)"}</label>
              <input className="bm-input" {...register("footage_url")} placeholder="https://drive.google.com/…" />
              {(live?.footage_url || editing?.footage_url) && (
                <a href={live?.footage_url || editing?.footage_url} target="_blank" rel="noreferrer" style={{ fontSize: "var(--bm-text-sm)", color: "var(--bm-brand-600)", fontWeight: 600, marginTop: 4 }}>{isPost ? "Отвори визиите ↗" : "Отвори суровия материал ↗"}</a>
              )}
            </div>
            {/* Снимка на видеото (Drive линк) — всеки може да добавя/сменя. Ако сочи
                към конкретен Drive файл, показваме и вградена картинка-преглед. */}
            <div className="bm-field">
              <label className="bm-label">Линк за снимка на видеото</label>
              <input className="bm-input" {...register("thumbnail_url")} placeholder="https://drive.google.com/…" />
              {(() => {
                const url = watch("thumbnail_url")?.trim();
                if (!url) return null;
                const src = driveThumbnailSrc(url);
                return (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
                    {src && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={src} alt="Thumbnail преглед" style={{ maxWidth: 200, width: "100%", borderRadius: "var(--bm-radius-md)", border: "1px solid var(--bm-border)" }} />
                    )}
                    <a href={url} target="_blank" rel="noreferrer" style={{ fontSize: "var(--bm-text-sm)", color: "var(--bm-brand-600)", fontWeight: 600 }}>Отвори в Drive ↗</a>
                    {!src && <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>За вграден преглед подай линк към конкретен файл, споделен с „всеки с линка“.</span>}
                  </div>
                );
              })()}
            </div>
            {/* Готов вариант — линк към финалната (монтирана) версия. Слага се след
                преглед; оттам се тегли готовият клип за публикуване. */}
            <div className="bm-field" style={{ border: "1px solid var(--bm-brand-500)", borderRadius: "var(--bm-radius-md)", padding: "var(--bm-space-3)", background: "var(--bm-brand-50)" }}>
              <label className="bm-label" style={{ fontWeight: 700 }}>🎬 Готов вариант (линк)</label>
              <input className="bm-input" {...register("final_url")} placeholder="Линк към финалното видео (Drive / WeTransfer…)" />
              {(() => {
                const url = watch("final_url")?.trim();
                return url ? (
                  <a href={url} target="_blank" rel="noreferrer" style={{ display: "inline-block", fontSize: "var(--bm-text-sm)", color: "var(--bm-brand-700)", fontWeight: 700, marginTop: 6 }}>Отвори / изтегли готовото видео ↗</a>
                ) : <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)", display: "block", marginTop: 4 }}>След преглед постави тук линка към готовата версия.</span>;
              })()}
            </div>
            {/* Преглед от клиента — видеото става видимо в портала му чак след
                „Изпрати на клиента“. Той одобрява с клик или пише какво да се
                промени; решението се връща тук и като известие. */}
            {showClientReview && editing && (
              <div className="bm-field" style={{ border: "1px solid var(--bm-border)", borderRadius: "var(--bm-radius-md)", padding: "var(--bm-space-3)", gap: "var(--bm-space-2)" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--bm-space-2)" }}>
                  <label className="bm-label" style={{ fontWeight: 700, margin: 0 }}>👀 Преглед от клиента (в портала)</label>
                  {crMeta && <span className={"bm-badge " + crMeta.cls}>{crMeta.label}</span>}
                </div>
                {crStatus === "" && (
                  <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Клиентът ще види готовия вариант в портала си и ще го одобри с един клик или ще напише какво да се промени — без чат.</span>
                )}
                {crStatus === "sent" && (
                  <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Изпратено {fmtWhen(live?.client_review_sent_at)} · чака решение от клиента.</span>
                )}
                {crStatus === "approved" && (
                  <div className="bm-alert bm-alert--success">Клиентът одобри видеото{live?.client_review_decided_at ? " · " + fmtWhen(live.client_review_decided_at) : ""}. Може да се качва.</div>
                )}
                {crStatus === "changes" && (
                  <div className="bm-alert bm-alert--warning" style={{ display: "block" }}>
                    <div style={{ fontWeight: 700, marginBottom: 4 }}>Клиентът иска промени{live?.client_review_decided_at ? " · " + fmtWhen(live.client_review_decided_at) : ""}</div>
                    <div style={{ whiteSpace: "pre-wrap" }}>{live?.client_review_feedback}</div>
                  </div>
                )}
                <div style={{ display: "flex", gap: "var(--bm-space-2)", flexWrap: "wrap", alignItems: "center" }}>
                  {canSendReview && crStatus !== "sent" && crStatus !== "approved" && (() => {
                    const url = watch("final_url")?.trim();
                    return (
                      <button
                        type="button"
                        className="bm-btn bm-btn--primary bm-btn--sm"
                        disabled={!url}
                        title={url ? "Клиентът ще види линка от „Готов вариант“" : "Първо сложи линк в „Готов вариант“"}
                        onClick={() => sendToClientReview(editing.id, url || "")}
                      >{crStatus === "changes" ? "Изпрати новата версия" : "Изпрати на клиента"}</button>
                    );
                  })()}
                  {crStatus === "changes" && canWriteCorrections && live?.client_review_feedback && (
                    <button
                      type="button"
                      className="bm-btn bm-btn--secondary bm-btn--sm"
                      disabled={liveCorrections.includes(live.client_review_feedback)}
                      title="Добавя бележките на клиента в „Корекции“ и известява монтажиста"
                      onClick={() => saveCorrections(editing.id, [liveCorrections, "От клиента: " + live.client_review_feedback].filter(Boolean).join("\n\n"))}
                    >{liveCorrections.includes(live.client_review_feedback) ? "✓ В корекциите" : "Прехвърли в Корекции"}</button>
                  )}
                  {crStatus !== "" && (
                    <button type="button" className="bm-btn bm-btn--secondary bm-btn--sm" onClick={copyPortalLink}>{portalCopied ? "✓ Копиран" : "Копирай линк към портала"}</button>
                  )}
                  {canSendReview && crStatus === "sent" && (
                    <button type="button" className="bm-btn bm-btn--ghost bm-btn--sm" title="Скрива видеото от портала на клиента" onClick={() => withdrawClientReview(editing.id)}>Оттегли</button>
                  )}
                </div>
                {canSendReview && crStatus === "" && !watch("final_url")?.trim() && (
                  <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Сложи линк в „Готов вариант“ по-горе, за да го изпратиш.</span>
                )}
              </div>
            )}
            <label className="bm-checkbox" title={canPublish ? "" : "Отбелязва се от админ, мениджър или Публикуващ"}><input type="checkbox" disabled={!canPublish} {...register("published")} /> Публикувано</label>
          </div>

          {editing && (
            <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: "var(--bm-space-4)", display: "flex", flexDirection: "column", gap: "var(--bm-space-2)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--bm-space-2)" }}>
                <div className="bm-label" style={{ fontWeight: 700 }}>Одобрение на сценария от клиента</div>
                {approval && <span className={"bm-badge " + approvalStatusMeta(approval.status).cls}>{approvalStatusMeta(approval.status).label}</span>}
              </div>
              {approval?.status === "changes_requested" && approval.feedback && (
                <div className="bm-alert bm-alert--warning">Обратна връзка: „{approval.feedback}“</div>
              )}
              {approval?.status === "changes_requested" && approval.suggested_script && (
                <div style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-2)" }}>
                  <div className="bm-label">Предложен сценарий от клиента</div>
                  <div style={{ whiteSpace: "pre-wrap", fontSize: "var(--bm-text-sm)", background: "var(--bm-warning-50)", border: "1px solid var(--bm-warning-500)", padding: "var(--bm-space-3)", borderRadius: "var(--bm-radius-md)", maxHeight: 220, overflowY: "auto" }}>
                    {approval.suggested_script}
                  </div>
                  <div style={{ display: "flex", gap: "var(--bm-space-2)" }}>
                    <button
                      type="button"
                      className="bm-btn bm-btn--primary bm-btn--sm"
                      onClick={() => { setValue("script", approval.suggested_script || ""); dismissSuggestion(approval.id); }}
                      title="Пълни полето Сценарий с редакцията — прегледай я и натисни Запази"
                    >Приеми редакцията</button>
                    <button type="button" className="bm-btn bm-btn--secondary bm-btn--sm" onClick={() => dismissSuggestion(approval.id)}>Отхвърли</button>
                  </div>
                </div>
              )}
              {reviewUrl ? (
                <div style={{ display: "flex", gap: "var(--bm-space-2)", alignItems: "center" }}>
                  <input className="bm-input" readOnly value={reviewUrl} onFocus={(e) => e.target.select()} />
                  {copied && <span className="bm-badge bm-badge--success">Копиран</span>}
                </div>
              ) : (
                <div>
                  <button type="button" className="bm-btn bm-btn--secondary bm-btn--sm" onClick={makeLink}>
                    {approval?.status === "pending" ? "Покажи линка за одобрение" : "Създай линк за одобрение"}
                  </button>
                  <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)", marginLeft: 8 }}>Клиентът одобрява или иска промени — без логин.</span>
                </div>
              )}
            </div>
          )}

          {editing && stages.length > 0 && (
            <div style={{ borderTop: "1px solid var(--bm-border)", paddingTop: "var(--bm-space-4)", display: "flex", flexDirection: "column", gap: "var(--bm-space-2)" }}>
              <div className="bm-label">Продукция — кой какво прави</div>
              {stagesForType((live?.type ?? editing?.type) as ContentType).map((st) => {
                const s = stages.find((x) => x.key === st.key) || { assignee: "", status: "todo" as const };
                return (
                  <div key={st.key} className="bm-stage-row">
                    <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "var(--bm-text-sm)" }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: st.dot }} />{st.label}</span>
                    {canAssignStages ? (
                      <select className="bm-select" style={{ minHeight: 32, fontSize: "var(--bm-text-xs)" }} value={s.assignee} onChange={(e) => setStageAssignee(editing.id, st.key, e.target.value)}>
                        <option value="">—</option>
                        {assigneeOpts.map((a) => <option key={a} value={a}>{a}</option>)}
                      </select>
                    ) : (
                      <span style={{ fontSize: "var(--bm-text-xs)", color: "var(--bm-text-muted)", display: "flex", alignItems: "center", gap: 6 }} title={team.find((m) => m.initials === s.assignee)?.name || ""}>
                        {s.assignee ? <Avatar initials={s.assignee} style={{ width: 20, height: 20, fontSize: 9 }} /> : "—"}
                        {team.find((m) => m.initials === s.assignee)?.name || ""}
                      </span>
                    )}
                    {/* Състоянието НЕ се въвежда — то е позицията на етапа спрямо
                        текущия. Второ копие на същия факт само се разсинхронизираше.
                        Остава единственото полезно действие: „Готово“ на текущия етап,
                        което придвижва видеото (и е единственият път на телефон,
                        където бордът Продукция не поддържа влачене). */}
                    {(() => {
                      const order = stagesForType((live?.type ?? editing?.type) as ContentType).map((x) => x.key);
                      const cur = (live?.current_stage ?? editing.current_stage) || order[0];
                      const published = live?.published ?? editing.published;
                      const pos = order.indexOf(st.key) - order.indexOf(cur);
                      if (published || pos < 0) {
                        return <span className="bm-badge bm-badge--success">Готово</span>;
                      }
                      if (pos > 0) {
                        return <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>предстои</span>;
                      }
                      // текущият етап
                      return (canAssignStages || s.assignee === currentUser.initials) ? (
                        <button type="button" className="bm-btn bm-btn--primary bm-btn--sm"
                          onClick={() => setStageStatus(editing.id, st.key, "done")}
                          title="Отбелязва етапа готов и придвижва видеото нататък">
                          Готово
                        </button>
                      ) : (
                        <span className="bm-badge bm-badge--warning">В процес</span>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          )}

          {editing && live && !isPost && (
            <VideoFlow item={live} canEdit={canAssignStages || stageOwner(live.current_stage || "strategy") === currentUser.initials} />
          )}

          {editing && currentUser.isAdmin && (live?.published ?? editing.published) && (
            <MetricsEditor itemId={editing.id} />
          )}
        </div>
        <div className="bm-modal__footer" style={{ justifyContent: editing && currentUser.isAdmin ? "space-between" : "flex-end" }}>
          {editing && currentUser.isAdmin && (
            <button type="button" className="bm-btn bm-btn--ghost" onClick={() => openModal({ kind: "confirm", title: "Изтриване на съдържание?", message: `Изтрий „${editing.title}“? Действието е необратимо.`, confirmLabel: "Изтрий", onConfirm: () => deleteContentItem(editing.id) })}>Изтрий</button>
          )}
          <div style={{ display: "flex", gap: "var(--bm-space-3)" }}>
            <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
            <button type="submit" className="bm-btn bm-btn--primary" disabled={isSubmitting}>{editing ? "Запази" : "Добави"}</button>
          </div>
        </div>
      </form>
    </Shell>
  );
}

// Смяна на собствената парола: изисква текущата (защита срещу чужд достъп
// до отключена сесия), нова 8+ знака, потвърждение.
function PasswordModal() {
  const { closeModal, changePassword } = useStore();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const submit = async () => {
    setError("");
    if (next.length < 8) { setError("Новата парола трябва да е поне 8 знака."); return; }
    if (next !== again) { setError("Новата парола и повторението не съвпадат."); return; }
    setBusy(true);
    const err = await changePassword(current, next);
    setBusy(false);
    if (err) { setError(err); return; }
    setDone(true);
    setTimeout(closeModal, 1600);
  };

  return (
    <Shell title="Смяна на парола" onClose={closeModal}>
      <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)" }}>
        {done ? (
          <div className="bm-alert bm-alert--success">Паролата е сменена успешно.</div>
        ) : (
          <>
            <div className="bm-field"><label className="bm-label">Текуща парола</label><input className="bm-input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></div>
            <div className="bm-field"><label className="bm-label">Нова парола (мин. 8 знака)</label><input className="bm-input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></div>
            <div className="bm-field"><label className="bm-label">Повтори новата парола</label><input className="bm-input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></div>
            {error && <div className="bm-alert bm-alert--danger">{error}</div>}
          </>
        )}
      </div>
      {!done && (
        <div className="bm-modal__footer">
          <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
          <button type="button" className="bm-btn bm-btn--primary" disabled={busy || !current || !next || !again} onClick={submit}>{busy ? "Записване…" : "Смени паролата"}</button>
        </div>
      )}
    </Shell>
  );
}

// Постовете не се импортват от docx — създават се направо: по един на ред,
// с общо задание, линк към визиите и (за админ) разпределение по пост етапите.
function PostsCreateModal() {
  const { closeModal, visibleClients: clients, importScripts, cycles, currentUser, team } = useStore();
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [titlesText, setTitlesText] = useState("");
  const [notes, setNotes] = useState("");
  const [materialsUrl, setMaterialsUrl] = useState("");
  const [startStage, setStartStage] = useState("copy");
  // Дефолтите по роли + ръчните промени на админа отгоре им; смяната на
  // клиент чисти ръчните промени (дефолтите се преизчисляват сами).
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [error, setError] = useState("");

  const titles = titlesText.split("\n").map((t) => t.trim()).filter(Boolean);
  const client = clients.find((c) => c.id === clientId);
  const openCycle = cycles.find((c) => c.client === clientId && c.phase !== "published");
  const stageAssign: Record<string, string> = {
    ...Object.fromEntries(defaultStages(team, client?.editor || "", currentUser.initials, "post").map((st) => [st.key, st.assignee])),
    ...overrides,
  };

  // Изпълнител без достъп до клиента няма да види поста в Продукция.
  const noAccess = Array.from(new Set(Object.values(stageAssign))).filter((ini) => {
    if (!ini) return false;
    const m = team.find((x) => x.initials === ini);
    return !!m && m.role === "worker" && !(m.client_ids || []).includes(clientId);
  });

  const create = () => {
    if (!clientId) { setError("Избери клиент."); return; }
    if (!titles.length) { setError("Напиши поне едно заглавие — по един пост на ред."); return; }
    importScripts(clientId, "post", startStage, titles.map((title) => ({ title, script: "" })), openCycle?.id, materialsUrl, currentUser.isAdmin ? stageAssign : undefined, notes);
  };

  return (
    <Shell title="Нови постове" onClose={closeModal}>
      <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)" }}>
        <div className="bm-form-row">
          <div className="bm-field"><label className="bm-label">Клиент</label><select className="bm-select" value={clientId} onChange={(e) => { setClientId(e.target.value); setOverrides({}); }}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div className="bm-field"><label className="bm-label">Започни от етап</label><select className="bm-select" value={startStage} onChange={(e) => setStartStage(e.target.value)}>{POST_STAGES.filter((st) => st.key === "strategy" || st.key === "copy").map((st) => <option key={st.key} value={st.key}>{st.label}</option>)}</select></div>
        </div>
        <div className="bm-field">
          <label className="bm-label">Постове — по един на ред</label>
          <textarea className="bm-textarea" style={{ minHeight: 120 }} value={titlesText} onChange={(e) => setTitlesText(e.target.value)} placeholder={"5 причини да изберете нас\nПромоция за юли\nЗапознай се с екипа"} />
          {titles.length > 0 && <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>{titles.length} {titles.length === 1 ? "пост" : "поста"} ще бъдат създадени.</span>}
        </div>
        <div className="bm-field"><label className="bm-label">Задание / бележки (общо за всички, по избор)</label><textarea className="bm-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Тон, акценти, какво да се вижда на визията…" /></div>
        <div className="bm-field"><label className="bm-label">Линк към материали/визии (по избор)</label><input className="bm-input" value={materialsUrl} onChange={(e) => setMaterialsUrl(e.target.value)} placeholder="https://drive.google.com/…" /></div>
        {currentUser.isAdmin && (
          <div style={{ border: "1px solid var(--bm-border)", borderRadius: "var(--bm-radius-md)", padding: "var(--bm-space-3)", display: "flex", flexDirection: "column", gap: "var(--bm-space-2)" }}>
            <div className="bm-label">Кой какво прави за тези постове</div>
            {POST_STAGES.map((st) => (
              <div key={st.key} className="bm-stage-row">
                <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "var(--bm-text-sm)" }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: st.dot }} />{st.label}</span>
                <select className="bm-select" style={{ minHeight: 32, fontSize: "var(--bm-text-xs)", gridColumn: "2 / -1" }} value={stageAssign[st.key] || ""} onChange={(e) => setOverrides((cur) => ({ ...cur, [st.key]: e.target.value }))}>
                  <option value="">—</option>
                  {team.map((m) => <option key={m.id} value={m.initials}>{m.initials} — {m.name}</option>)}
                </select>
              </div>
            ))}
          </div>
        )}
        {noAccess.length > 0 && (
          <div className="bm-alert bm-alert--warning" style={{ fontSize: "var(--bm-text-xs)" }}>
            {noAccess.join(", ")} {noAccess.length === 1 ? "няма" : "нямат"} достъп до този клиент и няма да виждат постовете в Продукция (таскът пак ще стигне). Дай достъп от Екип → достъп до клиенти.
          </div>
        )}
        <Err msg={error} />
      </div>
      <div className="bm-modal__footer">
        <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
        <button type="button" className="bm-btn bm-btn--primary" disabled={!titles.length} onClick={create}>Създай {titles.length || ""} {titles.length === 1 ? "пост" : "поста"}</button>
      </div>
    </Shell>
  );
}

interface ImportRow { title: string; script: string; hook?: string; cta?: string; include: boolean }

function ScriptImportModal() {
  const { closeModal, visibleClients: clients, importScripts, cycles, currentUser, team } = useStore();
  const [step, setStep] = useState<"upload" | "preview">("upload");
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [type, setType] = useState<ContentType>("reel");
  const [startStage, setStartStage] = useState("shoot");
  const [file, setFile] = useState<File | null>(null);
  const [footageUrl, setFootageUrl] = useState("");
  const [rows, setRows] = useState<ImportRow[]>([]);
  // Админът разпределя КОЙ какво прави за цялата партида още при импорта.
  const [stageAssign, setStageAssign] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const analyze = async () => {
    if (!file) { setError("Избери .docx файл."); return; }
    setLoading(true); setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/import/scripts", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) { setError(data.error || "Грешка при анализа."); return; }
      setRows((data.videos as { title: string; script: string; hook?: string; cta?: string }[]).map((v) => ({ ...v, include: true })));
      const cl = clients.find((c) => c.id === clientId);
      setStageAssign(Object.fromEntries(defaultStages(team, cl?.editor || "", currentUser.initials, type).map((st) => [st.key, st.assignee])));
      setStep("preview");
    } catch {
      setError("Файлът не можа да бъде качен.");
    } finally {
      setLoading(false);
    }
  };

  const kept = rows.filter((r) => r.include && r.title.trim());
  const openCycle = cycles.find((c) => c.client === clientId && c.phase !== "published");
  const create = () => {
    if (!clientId || kept.length === 0) return;
    importScripts(clientId, type, startStage, kept.map((r) => ({ title: r.title.trim(), script: r.script, hook: r.hook, cta: r.cta })), openCycle?.id, footageUrl, currentUser.isAdmin ? stageAssign : undefined);
  };

  return (
    <Shell title="Импортирай сценарии от .docx" onClose={closeModal}>
      <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)" }}>
        {step === "upload" ? (
          <>
            <div className="bm-alert bm-alert--info">{type === "post" ? "Всеки пост трябва да започва със заглавие — Heading стил или удебелен ред. Текстът след заглавието става „Текст на поста“." : "Всяко видео трябва да започва със заглавие — Heading стил, изцяло удебелен ред или ред „Видео 1 – …“. Текстът след заглавието става сценарий на това видео."}</div>
            <div className="bm-form-row">
              <div className="bm-field"><label className="bm-label">Клиент</label><select className="bm-select" value={clientId} onChange={(e) => setClientId(e.target.value)}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
              <div className="bm-field"><label className="bm-label">Тип съдържание</label><select className="bm-select" value={type} onChange={(e) => { const t = e.target.value as ContentType; setType(t); if (!stagesForType(t).some((st) => st.key === startStage)) setStartStage(stagesForType(t)[1].key); }}>{CONTENT_TYPES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
            </div>
            <div className="bm-field"><label className="bm-label">Започни от етап</label><select className="bm-select" value={startStage} onChange={(e) => setStartStage(e.target.value)}>{stagesForType(type).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></div>
            <div className="bm-field"><label className="bm-label">Файл (.docx)</label><input className="bm-input" type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
            <div className="bm-field">
              <label className="bm-label">Линк към суровия материал (по избор)</label>
              <input className="bm-input" value={footageUrl} onChange={(e) => setFootageUrl(e.target.value)} placeholder="https://drive.google.com/…" />
              <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Записва се на всички видеа от този импорт — монтажистът го отваря от модала на видеото.</span>
            </div>
            <Err msg={error} />
          </>
        ) : (
          <>
            <div className="bm-text-muted" style={{ fontSize: "var(--bm-text-sm)" }}>Намерени {rows.length} видеа. Махни отметката на тези, които не искаш да създаваш.</div>
            {currentUser.isAdmin && (
              <div style={{ border: "1px solid var(--bm-border)", borderRadius: "var(--bm-radius-md)", padding: "var(--bm-space-3)", display: "flex", flexDirection: "column", gap: "var(--bm-space-2)" }}>
                <div className="bm-label">Кой какво прави за тези видеа</div>
                {stagesForType(type).map((st) => (
                  <div key={st.key} className="bm-stage-row">
                    <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "var(--bm-text-sm)" }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: st.dot }} />{st.label}</span>
                    <select
                      className="bm-select"
                      style={{ minHeight: 32, fontSize: "var(--bm-text-xs)", gridColumn: "2 / -1" }}
                      value={stageAssign[st.key] || ""}
                      onChange={(e) => setStageAssign((cur) => ({ ...cur, [st.key]: e.target.value }))}
                    >
                      <option value="">—</option>
                      {team.map((m) => <option key={m.id} value={m.initials}>{m.initials} — {m.name}</option>)}
                    </select>
                  </div>
                ))}
                <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Важи за всички видеа от импорта; после може да се променя на всяко видео поотделно.</span>
              </div>
            )}
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-3)", maxHeight: 360, overflowY: "auto" }}>
              {rows.map((r, i) => (
                <div key={i} style={{ border: "1px solid var(--bm-border)", borderRadius: "var(--bm-radius-md)", padding: "var(--bm-space-3)", display: "flex", flexDirection: "column", gap: "var(--bm-space-2)", opacity: r.include ? 1 : 0.5 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--bm-space-2)" }}>
                    <input type="checkbox" checked={r.include} onChange={(e) => setRows((list) => list.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)))} />
                    <input className="bm-input" style={{ fontWeight: 600 }} value={r.title} onChange={(e) => setRows((list) => list.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
                  </div>
                  {r.hook && <div style={{ fontSize: "var(--bm-text-xs)", fontWeight: 600 }}>Кука: {r.hook.slice(0, 140)}{r.hook.length > 140 ? "…" : ""}</div>}
                  <div className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)", whiteSpace: "pre-wrap", maxHeight: 64, overflow: "hidden" }}>{r.script.slice(0, 280) || "(празен сценарий)"}{r.script.length > 280 ? "…" : ""}</div>
                </div>
              ))}
            </div>
            <Err msg={error} />
          </>
        )}
      </div>
      <div className="bm-modal__footer" style={{ justifyContent: "space-between" }}>
        {step === "preview"
          ? <button type="button" className="bm-btn bm-btn--ghost" onClick={() => setStep("upload")}>Назад</button>
          : <span />}
        <div style={{ display: "flex", gap: "var(--bm-space-3)" }}>
          <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
          {step === "upload"
            ? <button type="button" className="bm-btn bm-btn--primary" disabled={loading || !file} onClick={analyze}>{loading ? "Анализирам…" : "Анализирай файла"}</button>
            : <button type="button" className="bm-btn bm-btn--primary" disabled={kept.length === 0} onClick={create}>Създай {kept.length} видеа</button>}
        </div>
      </div>
    </Shell>
  );
}

function InvoiceModal() {
  const { modal, closeModal, addInvoice, updateInvoice, clients } = useStore();
  const editing = modal?.kind === "invoice" && modal.mode === "edit" ? modal.invoice : null;
  const presetClient = modal?.kind === "invoice" && modal.mode === "create" ? modal.clientId : undefined;
  const prefill = modal?.kind === "invoice" && modal.mode === "create" ? modal.prefill : undefined;
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = useForm<InvoiceForm>({
    resolver: zodResolver(invoiceSchema),
    defaultValues: editing
      ? { client: editing.client, amount: editing.amount, status: editing.status, issued: editing.issued, due: editing.due, due_date: editing.due_date || "", paid_at: editing.paid_at || todayISO(), period: editing.period || (editing.issued || "").slice(0, 7) }
      : { client: presetClient ?? clients[0]?.id ?? "", amount: 0, status: "draft", issued: todayISO(), due: "—", due_date: "", paid_at: todayISO(), period: todayISO().slice(0, 7), ...prefill },
  });
  // Датата на плащане има смисъл само за платена фактура — тя движи месечните сметки.
  const isPaid = watch("status") === "paid";
  const onSubmit = (f: InvoiceForm) => (editing ? updateInvoice(editing.id, f) : addInvoice(f));

  return (
    <Shell title={editing ? "Редакция на фактура" : "Нова фактура"} onClose={closeModal}>
      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="bm-modal__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-4)" }}>
          <div className="bm-field"><label className="bm-label">Клиент</label><select className="bm-select" {...register("client")}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select><Err msg={errors.client?.message} /></div>
          <div className="bm-form-row">
            <div className="bm-field"><label className="bm-label">Сума (EUR)</label><Money block><input className="bm-input" type="number" step="0.01" {...register("amount", { valueAsNumber: true })} placeholder="0.00" /></Money><Err msg={errors.amount?.message} /></div>
            <div className="bm-field"><label className="bm-label">Падеж</label><input className="bm-input" type="date" {...register("due_date")} /><span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>Празно = издаване + срока на клиента.</span></div>
          </div>
          <div className="bm-form-row">
            <div className="bm-field"><label className="bm-label">Издадена на</label><input className="bm-input" type="date" {...register("issued")} /><Err msg={errors.issued?.message} /></div>
            <div className="bm-field"><label className="bm-label">Статус</label><select className="bm-select" {...register("status")}><option value="draft">Чернова</option><option value="pending">Чакаща</option><option value="overdue">Просрочена</option><option value="paid">Платена</option></select></div>
          </div>
          <div className="bm-field">
            <label className="bm-label">За месец</label>
            <input className="bm-input" type="month" {...register("period")} />
            <small className="bm-text-subtle">За кой месец е плащането — по него се смята кой колко още дължи. Закъсняло плащане се записва към месеца, за който е.</small>
          </div>
          {isPaid && (
            <div className="bm-field">
              <label className="bm-label">Платена на</label>
              <input className="bm-input" type="date" {...register("paid_at")} />
              <small className="bm-text-subtle">По тази дата се смятат „Платени този месец“ и приходът по месеци.</small>
            </div>
          )}
        </div>
        <div className="bm-modal__footer">
          <button type="button" className="bm-btn bm-btn--secondary" onClick={closeModal}>Отказ</button>
          <button type="submit" className="bm-btn bm-btn--primary" disabled={isSubmitting}>{editing ? "Запази" : "Създай фактура"}</button>
        </div>
      </form>
    </Shell>
  );
}
