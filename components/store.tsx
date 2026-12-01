"use client";

import type { ReminderLogRow, ReminderStage } from "@/lib/reminders";
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { ymNow, type PipelineRow, type QuickClientForm, type ClientPackage } from "@/lib/crm";
import { type MonthTarget,
  clients as seedClients,
  invoices as seedInvoices,
  tasks as seedTasks,
  seedTeam,
  seedLeads,
  seedContentItems,
  defaultStages,
  stagesForType,
  stageMeta,
  ROLE_LABELS,
  ONBOARDING_TASKS,
  cyclePhaseMeta,
  monthKey,
  monthLabel,
  todayISO,
  addDaysISO,
  visibleClientsFor,
  activeClients,
  type Approval,
  type ShootBooking,
  type AccessRole,
  type StageStatus,
  type Client,
  type Invoice,
  type Task,
  type TaskStatus,
  type TeamMember,
  type Comment,
  type Lead,
  type LeadTask,
  type LeadStage,
  type ContentItem,
  type ContentType,
  type ContentCycle,
  type WaitingOn,
  type StageEvent,
  type CyclePhase,
  type ClientConnection,
  type ChannelProvider,
  type VideoMetric,
  PAY_ROLES_FALLBACK,
  type PayRole,
  type VideoEarning,
  type WorkerPackage,
  type PackageProgress,
  type SettlementLine,
  type SettlementCheck,
  type WorkerOwed,
  type Payout,
  type VideoRate,
} from "@/lib/data";
import type { ClientForm, TaskForm, InvoiceForm, LeadForm, ContentItemForm, OnboardForm } from "@/lib/schemas";
import { createClient, supabaseConfigured } from "@/lib/supabase/client";
import { brandValueToText, type BrandAnswers, type BrandProfile } from "@/lib/brand";

// Смалява избраната снимка до центриран квадрат size×size и я връща като
// base64 JPEG data-URI (~няколко KB). Прави се изцяло в браузъра; резултатът
// се пази направо в profiles.avatar_url, така че НЕ ползваме Supabase Storage —
// снимката идва с обичайната заявка за профилите (без egress и рикуести на кадър).
async function resizeToSquareDataUrl(file: File, size: number): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - side) / 2;
  const sy = (bitmap.height - side) / 2;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Браузърът не поддържа обработка на изображения.");
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
  bitmap.close?.();
  const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
  if (!dataUrl.startsWith("data:image/jpeg")) throw new Error("Снимката не можа да се обработи.");
  return dataUrl;
}

// `id` е profile_id (uuid) — по него върви плащането по видео (0046).
export interface CurrentUser { id: string; name: string; initials: string; role: string; isAdmin: boolean; level: AccessRole }
export interface ActivityItem { id: string; actor_name: string; actor_initials: string; action: string; created_at: string; audience?: "team" | "admin" }
// Колоните на clients без парите. Изрично изброени, защото след 0068 колоната mrr
// не се чете директно от таблицата (select("*") би върнал „permission denied“).
const CLIENT_COLS = "id, name, initials, industry, status, owner, health, note, created_at, editor, analysis_status, analysis_notes, brand_voice, target_audience, brand_assets_url, churned_at, archived_at, videos_per_month, payment_terms_days, billing_email, contract_start, platforms, services, contract_months, website, onboarding, engagement";

export interface NotificationItem { id: string; recipient: string; actor_name: string; actor_initials: string; body: string; link: string; entity_type: string; entity_id: string; read: boolean; created_at: string }

export type Modal =
  | { kind: "task"; mode: "create" }
  | { kind: "task"; mode: "edit"; task: Task }
  | { kind: "invoice"; mode: "create"; clientId?: string; prefill?: Partial<InvoiceForm> }
  | { kind: "invoice"; mode: "edit"; invoice: Invoice }
  | { kind: "client"; mode: "create" }
  | { kind: "newClient" }
  | { kind: "package"; clientId: string }
  | { kind: "client"; mode: "edit"; client: Client }
  | { kind: "lead"; mode: "create" }
  | { kind: "lead"; mode: "edit"; lead: Lead }
  | { kind: "onboard"; lead: Lead }
  | { kind: "content"; mode: "create"; clientId: string; date: string }
  | { kind: "content"; mode: "edit"; item: ContentItem }
  | { kind: "importScripts" }
  | { kind: "brand"; clientId: string }
  | { kind: "brandView"; clientId: string }
  | { kind: "createPosts" }
  | { kind: "password" }
  | { kind: "cycle" }
  | { kind: "confirm"; title: string; message: string; confirmLabel: string; onConfirm: () => void }
  | null;

const DEFAULT_USER: CurrentUser = { id: "", name: "Georgi D.", initials: "GD", role: "Администратор", isAdmin: true, level: "admin" };

// Кратък двутонов сигнал при ново известие (камбанката). Web Audio — без
// аудио файл; браузърът може да го заглуши, ако страницата няма нито едно
// взаимодействие (autoplay policy) — тогава просто мълчи.
function playChime() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const t = ctx.currentTime;
    const tone = (freq: number, start: number) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t + start);
      g.gain.exponentialRampToValueAtTime(0.12, t + start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + 0.45);
      o.connect(g).connect(ctx.destination);
      o.start(t + start);
      o.stop(t + start + 0.5);
    };
    tone(880, 0);
    tone(1174.66, 0.12);
    setTimeout(() => { ctx.close().catch(() => {}); }, 900);
  } catch { /* блокиран звук — тихо известие */ }
}

interface Store {
  clients: Client[];
  invoices: Invoice[];
  tasks: Task[];
  // ---- Плащане по видео (0046) ----
  payRoles: PayRole[];
  videoEarnings: VideoEarning[];      // v_earning_full — обогатени начисления
  workerPackages: WorkerPackage[];    // суровата таблица (за пакетната логика)
  packageProgress: PackageProgress[]; // v_package_progress — прогрес и премии
  workerOwed: WorkerOwed[];           // v_worker_owed — ЕДИНСТВЕНИЯТ източник за „дължимо“
  payouts: Payout[];
  videoRates: VideoRate[];
  activity: ActivityItem[];
  notifications: NotificationItem[];
  team: TeamMember[];
  comments: Comment[];
  leads: Lead[];
  leadTasks: LeadTask[];
  addLeadTask: (leadId: string, title: string, due: string) => void;
  toggleLeadTask: (id: string) => void;
  deleteLeadTask: (id: string) => void;
  contentItems: ContentItem[];
  cycles: ContentCycle[];
  approvals: Approval[];
  bookings: ShootBooking[];
  // ---- CRM v2 ----
  pipeline: PipelineRow[];
  createClientQuick: (f: QuickClientForm) => Promise<string | null>;
  saveClientPackage: (clientId: string, pkg: ClientPackage) => void;
  setClientStatus: (clientId: string, status: Client["status"]) => void;
  setOnboardingCheck: (clientId: string, key: string, done: boolean) => void;
  setClientEngagement: (clientId: string, engagement: "retainer" | "project") => void;
  setWaiting: (itemId: string, reason: WaitingOn, note?: string) => void;
  loadStageEvents: (itemId: string) => Promise<StageEvent[]>;
  loadReminderLog: () => Promise<ReminderLogRow[]>;
  logReminder: (invoiceId: string, stage: ReminderStage, channel: string) => Promise<ReminderLogRow | null>;
  startStrategy: (clientId: string) => Promise<boolean>;
  addBooking: (clientId: string, date: string, start: string, end: string, note: string) => void;
  deleteBooking: (id: string) => void;
  approveBooking: (id: string) => void;
  declineBooking: (id: string) => void;
  getBookingFeedUrl: () => Promise<string | null>;
  clientConnections: ClientConnection[];
  currentUser: CurrentUser;
  loading: boolean;
  usingMock: boolean;
  signOut: () => Promise<void>;
  addContentItem: (clientId: string, f: ContentItemForm) => void;
  updateContentItem: (id: string, f: ContentItemForm) => void;
  deleteContentItem: (id: string) => void;
  importScripts: (clientId: string, type: ContentType, startStage: string, videos: { title: string; script: string; hook?: string; cta?: string }[], cycleId?: string, footageUrl?: string, stageAssignees?: Record<string, string>, notes?: string) => void;
  requestApproval: (contentItemId: string) => Promise<string | null>;
  requestBatchApproval: (itemIds: string[]) => Promise<string | null>;
  dismissSuggestion: (approvalId: string) => void;
  startCycle: (clientId: string, month: string, targetCount: number, dbOpens?: boolean) => void; // ако цикълът за месеца съществува — сменя само бройката му
  advanceCycle: (cycleId: string, toPhase: CyclePhase) => void;
  scheduleContent: (id: string, date: string | null) => void;
  setClientConnection: (clientId: string, provider: ChannelProvider, connected: boolean) => void;
  advanceStage: (itemId: string, toStage: string) => void;
  completeVideo: (itemId: string) => void;
  setStageAssignee: (itemId: string, stageKey: string, assignee: string) => void;
  setStageStatus: (itemId: string, stageKey: string, status: StageStatus) => void;
  saveCorrections: (itemId: string, text: string) => void;
  setCorrectionsDone: (itemId: string, done: boolean) => void;
  monthTargets: MonthTarget[];
  setMonthTarget: (clientId: string, month: string, amount: number | null, note?: string) => void;
  sendToClientReview: (itemId: string, url: string) => boolean;
  withdrawClientReview: (itemId: string) => void;
  updateMemberRoles: (memberId: string, roles: string[]) => void;
  updateMemberRole: (memberId: string, role: AccessRole) => void;
  updateMemberClients: (memberId: string, clientIds: string[]) => void;
  uploadMemberAvatar: (memberId: string, file: File) => Promise<void>;
  removeMemberAvatar: (memberId: string) => void;
  deleteMember: (memberId: string) => void;
  approveMember: (memberId: string) => void;
  changePassword: (current: string, next: string) => Promise<string | null>;
  visibleClients: Client[];
  videoMetrics: VideoMetric[];
  saveVideoMetrics: (contentItemId: string, m: { platform: string; url: string; views: number; likes: number; comments: number; shares: number; source?: "manual" | "auto" }) => void;
  getPortalLink: (clientId: string) => Promise<string | null>;
  brandProfiles: BrandProfile[];
  saveBrandAnswers: (clientId: string, answers: BrandAnswers) => void;
  addComment: (entityType: "client" | "task", entityId: string, body: string) => void;
  notify: (recipient: string, body: string, opts?: { link?: string; entity_type?: string; entity_id?: string }) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  registerPush: (sub: PushSubscriptionJSON) => void;
  addLead: (f: LeadForm) => void;
  updateLead: (id: string, f: LeadForm) => void;
  deleteLead: (id: string) => void;
  moveLead: (id: string, stage: LeadStage) => void;
  onboardLead: (leadId: string, f: OnboardForm) => void;
  modal: Modal;
  openModal: (m: Modal) => void;
  closeModal: () => void;
  // clients
  addClient: (f: ClientForm) => void;
  updateClient: (id: string, f: ClientForm) => void;
  deleteClient: (id: string) => void;   // архивира (0048)
  restoreClient: (id: string) => void;
  // invoices
  addInvoice: (f: InvoiceForm) => void;
  updateInvoice: (id: string, f: InvoiceForm) => void;
  deleteInvoice: (id: string) => void;
  markPaid: (id: string) => void;
  // tasks
  addTask: (f: TaskForm) => void;
  updateTask: (id: string, f: TaskForm) => void;
  deleteTask: (id: string) => void;
  moveTask: (id: string, status: TaskStatus) => void;
  toggleDone: (id: string) => void;
  markWorkerPaid: (initials: string) => void;
  setTaskPay: (taskId: string, amount: number) => void;
  setMemberRate: (profileId: string, rate: number) => void;
  // ---- Плащане по видео (0046) ----
  setVideoPrice: (earningId: number, price: number) => void;
  setVideoRate: (profileId: string, price: number, roleKey?: string | null, clientId?: string | null) => void;
  payVideos: (profileId: string, earningIds: number[], packageIds: number[], method?: string, reference?: string) => void;
  payAllFor: (profileId: string, method?: string, reference?: string) => void;
  undoPayout: (payoutId: string) => void;
  createPackage: (profileId: string, target: number, total: number, label?: string, roleKey?: string | null, clientId?: string | null, basePrice?: number | null, bonusPerVideo?: number, earningIds?: number[], autoFill?: boolean) => void;
  addToPackage: (earningId: number, packageId: number) => void;
  loadSettlement: (month: string | null) => Promise<{ lines: SettlementLine[]; checks: SettlementCheck[] } | null>;
  removeFromPackage: (earningId: number) => void;
  // ---- срокове и премии (0050) ----
  submitVideo: (earningId: number) => void;      // работникът: „готово“
  acceptVideo: (earningId: number) => void;      // админът приема, премията се решава
  returnVideo: (earningId: number, reason: string) => void;
  grantBonus: (earningId: number, reason: string) => void;
  waiveBonus: (earningId: number, reason?: string) => void;
  setDue: (earningId: number, due: string) => void;
  setBonus: (earningId: number, amount: number) => void;
}

const StoreContext = createContext<Store | null>(null);

type InvoiceRow = Omit<Invoice, "client"> & { client_id: string };
type TaskRow = Omit<Task, "client"> & { client_id: string };

const initialsFrom = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (name.trim().slice(0, 2) || "?").toUpperCase();
};

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [clients, setClients] = useState<Client[]>(seedClients);
  const [invoices, setInvoices] = useState<Invoice[]>(seedInvoices);
  const [tasks, setTasks] = useState<Task[]>(seedTasks);
  const [payRoles, setPayRoles] = useState<PayRole[]>(PAY_ROLES_FALLBACK);
  const [videoEarnings, setVideoEarnings] = useState<VideoEarning[]>([]);
  const [workerPackages, setWorkerPackages] = useState<WorkerPackage[]>([]);
  const [packageProgress, setPackageProgress] = useState<PackageProgress[]>([]);
  const [workerOwed, setWorkerOwed] = useState<WorkerOwed[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [videoRates, setVideoRates] = useState<VideoRate[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [monthTargets, setMonthTargets] = useState<MonthTarget[]>([]);
  const [team, setTeam] = useState<TeamMember[]>(seedTeam);
  const [comments, setComments] = useState<Comment[]>([]);
  const [leads, setLeads] = useState<Lead[]>(seedLeads);
  const [leadTasks, setLeadTasks] = useState<LeadTask[]>([]);
  const [contentItems, setContentItems] = useState<ContentItem[]>(seedContentItems);
  const [cycles, setCycles] = useState<ContentCycle[]>([]);
  const [pipeline, setPipeline] = useState<PipelineRow[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [bookings, setBookings] = useState<ShootBooking[]>([]);
  const [clientConnections, setClientConnections] = useState<ClientConnection[]>([]);
  const [videoMetrics, setVideoMetrics] = useState<VideoMetric[]>([]);
  const [brandProfiles, setBrandProfiles] = useState<BrandProfile[]>([]);
  const [currentUser, setCurrentUser] = useState<CurrentUser>(DEFAULT_USER);
  const [loading, setLoading] = useState(supabaseConfigured);
  const [modal, setModal] = useState<Modal>(null);
  // Failed saves surface as toasts — console-only errors made the optimistic UI
  // look flaky (e.g. "Платено" reverting on reload while the DB write had failed).
  const [toasts, setToasts] = useState<{ id: string; msg: string }[]>([]);
  const notifyError = useCallback((msg: string) => {
    const id = "e-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
    setToasts((list) => [...list, { id, msg }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 8000);
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) return;
    let cancelled = false;
    (async () => {
      try {
        const sb = createClient();
        const [c, iv, t, act, tm, cm, ld, ci, cc, auth, cyc, apv, vm, bk, tp, wr] = await Promise.all([
          sb.from("clients").select(CLIENT_COLS).order("created_at"),
          sb.from("invoices").select("*").order("created_at"),
          sb.from("tasks").select("*").order("created_at"),
          sb.from("activity").select("*").order("created_at", { ascending: false }).limit(20),
          sb.from("profiles").select("id, name, initials, role, roles, client_ids, approved, email, avatar_url").order("created_at"),
          sb.from("comments").select("*").order("created_at"),
          sb.from("leads").select("*").order("created_at"),
          sb.from("content_items").select("*").order("date"),
          sb.from("client_connections").select("*"),
          sb.auth.getUser(),
          sb.from("content_cycles").select("*").order("created_at", { ascending: false }),
          sb.from("approvals").select("*").order("created_at", { ascending: false }),
          sb.from("video_metrics").select("*"),
          sb.from("shoot_bookings").select("*").order("date"),
          sb.from("task_pay").select("*"),      // RLS: админ вижда всички, работник — само своите
          sb.from("worker_rates").select("*"),  // RLS: админ + себе си
        ]);
        // Плащане по видео (0046). Ако миграцията още не е пусната, таблиците
        // липсват — тогава просто остават празни и екранът пада обратно към
        // старите task_pay суми, без да чупи останалото зареждане.
        const [pr, ve, wp, po, vr, pp, wo] = await Promise.all([
          sb.from("pay_roles").select("*").order("sort"),
          sb.from("v_earning_full").select("*"),      // RLS вътре в изгледа: админ всички, работник — своите
          sb.from("worker_packages").select("*"),
          sb.from("payouts").select("*").order("paid_at", { ascending: false }),
          sb.from("video_rates").select("*").order("valid_from", { ascending: false }),
          sb.from("v_package_progress").select("*"),
          sb.from("v_worker_owed").select("*").order("owed", { ascending: false }),
        ]);
        if (!cancelled) {
          if (pr.data && pr.data.length) setPayRoles(pr.data as PayRole[]);
          if (ve.data) setVideoEarnings(ve.data as VideoEarning[]);
          if (wp.data) setWorkerPackages(wp.data as WorkerPackage[]);
          if (po.data) setPayouts(po.data as Payout[]);
          if (vr.data) setVideoRates(vr.data as VideoRate[]);
          if (pp.data) setPackageProgress(pp.data as PackageProgress[]);
          if (wo.data) setWorkerOwed(wo.data as WorkerOwed[]);
        }

        // Липсваща таблица (миграция 0029 още не е пусната) просто оставя
        // празни бранд профили — грешката не пипа останалите данни.
        // Корекции на очакваното по месец (0058) — RLS: само админ; за останалите
        // (или без миграцията) остава празно.
        const mt = await sb.from("client_month_targets").select("client_id, month, amount, note");
        if (mt.data && !cancelled) setMonthTargets((mt.data as MonthTarget[]).map((t) => ({ ...t, amount: Number(t.amount) || 0 })));

        const bp = await sb.from("brand_profiles").select("*");
        if (bp.data && !cancelled) setBrandProfiles(bp.data as BrandProfile[]);
        // Задачи по сделките (0067). RLS: само админ; без миграцията остава празно.
        const lt = await sb.from("lead_tasks").select("*").order("created_at");
        if (lt.data && !cancelled) setLeadTasks(lt.data as LeadTask[]);
        // Агентският поток (стратегия → оферта → …). RLS: само админ го вижда.
        const pl = await sb.from("client_pipeline").select("id, client_id, name, status, updated_at").order("created_at", { ascending: false });
        if (pl.data && !cancelled) setPipeline(pl.data as PipelineRow[]);
        if (cancelled) return;
        if (c.error) console.error("[BrandMotion] clients load failed:", c.error);
        if (c.data) {
          // Месечната такса (mrr) се чете отделно: v_client_money връща редове само
          // за админ (0068). Преди миграцията изгледът липсва → старият път.
          let money = await sb.from("v_client_money").select("id, mrr");
          if (money.error) money = await sb.from("clients").select("id, mrr");
          const mrrOf = new Map<string, number>(((money.data || []) as { id: string; mrr: number }[]).map((r) => [r.id, Number(r.mrr) || 0]));
          setClients((c.data as unknown as Omit<Client, "mrr">[]).map((r) => ({ ...r, mrr: mrrOf.get(r.id) ?? 0 })) as Client[]);
        }
        if (iv.data) setInvoices((iv.data as InvoiceRow[]).map(({ client_id, ...r }) => ({ ...r, client: client_id })));
        // Заплащането идва от приватната task_pay (RLS я филтрира). Сливаме го в
        // задачите, за да работи целият код (payoutFor и т.н.) непроменен; не-админ
        // получава pay само за своите задачи → приватност по конструкция.
        const payByTask = Object.fromEntries((tp.data as { task_id: string; amount: number; paid: boolean; paid_at: string | null }[] || []).map((p) => [p.task_id, p]));
        if (t.data) setTasks((t.data as TaskRow[]).map(({ client_id, ...r }) => {
          const p = payByTask[r.id];
          return { ...r, client: client_id, pay_amount: p?.amount ?? 0, paid: p?.paid ?? false, paid_at: p?.paid_at ?? null };
        }));
        if (act.data) setActivity(act.data as ActivityItem[]);
        // Ставките (worker_rates) — по profile_id; сливаме в екипа като pay_rate.
        const rateById = Object.fromEntries((wr.data as { profile_id: string; rate: number }[] || []).map((r) => [r.profile_id, r.rate]));
        if (tm.data && tm.data.length) setTeam((tm.data as TeamMember[]).map((m) => ({ ...m, pay_rate: rateById[m.id] })));
        if (cm.data) setComments(cm.data as Comment[]);
        if (ld.data) setLeads(ld.data as Lead[]);
        if (ci.data) setContentItems((ci.data as (Omit<ContentItem, "client"> & { client_id: string })[]).map(({ client_id, ...r }) => ({ ...r, client: client_id })));
        if (cyc.data) setCycles((cyc.data as (Omit<ContentCycle, "client"> & { client_id: string })[]).map(({ client_id, ...r }) => ({ ...r, client: client_id })));
        if (cc.data) setClientConnections(cc.data as ClientConnection[]);
        if (apv.data) setApprovals(apv.data as Approval[]);
        if (vm.data) setVideoMetrics(vm.data as VideoMetric[]);
        if (bk.data) setBookings(bk.data as ShootBooking[]);
        const uid = auth.data.user?.id;
        if (uid) {
          const me = (tm.data as (TeamMember & { role?: string })[] | null)?.find((p) => p.id === uid);
          if (me && !cancelled) {
            const lvl: AccessRole = me.role === "admin" ? "admin" : me.role === "manager" ? "manager" : "worker";
            setCurrentUser({
              id: uid,
              name: me.name || auth.data.user?.email || "User",
              initials: (me.initials || "U").toUpperCase(),
              role: ROLE_LABELS[lvl],
              isAdmin: lvl === "admin",
              level: lvl,
            });
          }
        }
      } catch (e) {
        console.error("[BrandMotion] Supabase load failed, keeping mock data:", e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const sb = () => (supabaseConfigured ? createClient() : null);

  // Realtime auth: supabase-js подава access token-а към realtime сокета само
  // при SIGNED_IN / TOKEN_REFRESHED. При зареждане на страница с възстановена
  // сесия (INITIAL_SESSION) сокетът остава с anon ключа и RLS блокира всички
  // postgres_changes събития — затова "live" изглеждаше мъртво. Освен това
  // postgres_changes абонамент, създаден ПРЕДИ токена, остава анонимен —
  // затова каналите по-долу се (пре)абонират чак когато rtToken е наличен.
  const [rtToken, setRtToken] = useState<string | null>(null);
  useEffect(() => {
    if (!supabaseConfigured) return;
    const client = createClient();
    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      const token = session?.access_token ?? null;
      client.realtime.setAuth(token);
      setRtToken(token);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Per-user notifications: load the recipient's recent alerts and subscribe to
  // realtime inserts so the bell updates live. Re-runs when the signed-in user
  // resolves (initials change from the default to the real profile).
  useEffect(() => {
    if (!supabaseConfigured || !rtToken) return;
    const me = currentUser.initials;
    if (!me) return;
    const client = createClient();
    client.realtime.setAuth(rtToken);
    let cancelled = false;
    client.from("notifications").select("*").eq("recipient", me).order("created_at", { ascending: false }).limit(50).then(({ data }) => {
      if (data && !cancelled) setNotifications(data as NotificationItem[]);
    });
    const ch = client
      .channel("notif-" + me)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `recipient=eq.${me}` }, (payload) => {
        const n = payload.new as NotificationItem;
        setNotifications((list) => {
          if (list.some((x) => x.id === n.id)) return list;
          playChime();
          return [n, ...list];
        });
      })
      .subscribe();
    return () => { cancelled = true; client.removeChannel(ch); };
  }, [currentUser.initials, rtToken]);

  // Live task sync: assignments, status moves and "Платено" made by one user
  // show up in everyone else's open session without a reload (tasks is in the
  // supabase_realtime publication — migration 0019).
  useEffect(() => {
    if (!supabaseConfigured || !rtToken) return;
    const client = createClient();
    client.realtime.setAuth(rtToken);
    const toTask = (r: TaskRow): Task => { const { client_id, ...rest } = r; return { ...rest, client: client_id }; };
    const ch = client
      .channel("tasks-sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, (payload) => {
        if (payload.eventType === "INSERT") {
          const t = toTask(payload.new as TaskRow);
          setTasks((list) => (list.some((x) => x.id === t.id) ? list : [...list, t]));
        } else if (payload.eventType === "UPDATE") {
          const t = toTask(payload.new as TaskRow);
          setTasks((list) => list.map((x) => (x.id === t.id ? t : x)));
        } else if (payload.eventType === "DELETE") {
          const id = (payload.old as { id?: string })?.id;
          if (id) setTasks((list) => list.filter((x) => x.id !== id));
        }
      })
      .subscribe();
    return () => { client.removeChannel(ch); };
  }, [rtToken]);

  // Live снимачни дни: нова заявка от клиент (portal_book) или одобрение се
  // появява веднага в админ панела (shoot_bookings е в supabase_realtime — 0036).
  useEffect(() => {
    if (!supabaseConfigured || !rtToken) return;
    const client = createClient();
    client.realtime.setAuth(rtToken);
    const ch = client
      .channel("bookings-sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "shoot_bookings" }, (payload) => {
        if (payload.eventType === "INSERT") {
          const b = payload.new as ShootBooking;
          setBookings((list) => (list.some((x) => x.id === b.id) ? list : [...list, b]));
        } else if (payload.eventType === "UPDATE") {
          const b = payload.new as ShootBooking;
          setBookings((list) => list.map((x) => (x.id === b.id ? b : x)));
        } else if (payload.eventType === "DELETE") {
          const id = (payload.old as { id?: string })?.id;
          if (id) setBookings((list) => list.filter((x) => x.id !== id));
        }
      })
      .subscribe();
    return () => { client.removeChannel(ch); };
  }, [rtToken]);

  // Live заплащане: task_pay (приватно, RLS). Тригерът пълни сумите, админът ги
  // коригира/маркира платено — сливаме промените в задачите. Работникът получава
  // само своите редове (RLS), админът — всички.
  useEffect(() => {
    if (!supabaseConfigured || !rtToken) return;
    const client = createClient();
    client.realtime.setAuth(rtToken);
    const mergePay = (p: { task_id: string; amount?: number; paid?: boolean; paid_at?: string | null }) =>
      setTasks((list) => list.map((t) => (t.id === p.task_id ? { ...t, pay_amount: p.amount ?? t.pay_amount, paid: p.paid ?? t.paid, paid_at: p.paid_at ?? t.paid_at } : t)));
    const ch = client
      .channel("task-pay-sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "task_pay" }, (payload) => {
        if (payload.eventType === "DELETE") return;
        mergePay(payload.new as { task_id: string; amount: number; paid: boolean; paid_at: string | null });
      })
      .subscribe();
    return () => { client.removeChannel(ch); };
  }, [rtToken]);


  // Live продукция: смяна на етап/изпълнител/дата от един човек се появява
  // веднага при всички останали (content_items + content_cycles са в
  // supabase_realtime — миграция 0023). Собствените промени просто се
  // презаписват със същите данни — безвредно.
  useEffect(() => {
    if (!supabaseConfigured || !rtToken) return;
    const client = createClient();
    client.realtime.setAuth(rtToken);
    type ItemRow = Omit<ContentItem, "client"> & { client_id: string };
    type CycleRow = Omit<ContentCycle, "client"> & { client_id: string };
    const toItem = (r: ItemRow): ContentItem => { const { client_id, ...rest } = r; return { ...rest, client: client_id }; };
    const toCycle = (r: CycleRow): ContentCycle => { const { client_id, ...rest } = r; return { ...rest, client: client_id }; };
    const ch = client
      .channel("content-sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "content_items" }, (payload) => {
        if (payload.eventType === "INSERT") {
          const c = toItem(payload.new as ItemRow);
          setContentItems((list) => (list.some((x) => x.id === c.id) ? list : [...list, c]));
        } else if (payload.eventType === "UPDATE") {
          const c = toItem(payload.new as ItemRow);
          setContentItems((list) => list.map((x) => (x.id === c.id ? c : x)));
        } else if (payload.eventType === "DELETE") {
          const id = (payload.old as { id?: string })?.id;
          if (id) setContentItems((list) => list.filter((x) => x.id !== id));
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "content_cycles" }, (payload) => {
        if (payload.eventType === "INSERT") {
          const c = toCycle(payload.new as CycleRow);
          setCycles((list) => (list.some((x) => x.id === c.id) ? list : [c, ...list]));
        } else if (payload.eventType === "UPDATE") {
          const c = toCycle(payload.new as CycleRow);
          setCycles((list) => list.map((x) => (x.id === c.id ? c : x)));
        } else if (payload.eventType === "DELETE") {
          const id = (payload.old as { id?: string })?.id;
          if (id) setCycles((list) => list.filter((x) => x.id !== id));
        }
      })
      .subscribe();
    return () => { client.removeChannel(ch); };
  }, [rtToken]);

  // audience: 'admin' за пари/клиенти/сделки — RLS (миграция 0025) не ги
  // връща на мениджъри и сътрудници; 'team' за производствената работа.
  const logActivity = useCallback((action: string, audience: "team" | "admin" = "team") => {
    const item: ActivityItem = {
      id: "a-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      actor_name: currentUser.name, actor_initials: currentUser.initials,
      action, created_at: new Date().toISOString(), audience,
    };
    setActivity((list) => [item, ...list].slice(0, 20));
    sb()?.from("activity").insert({ actor_name: item.actor_name, actor_initials: item.actor_initials, action, audience }).then(({ error }) => {
      if (error) console.error("[BrandMotion] logActivity failed:", error);
    });
  }, [currentUser]);

  const addComment = useCallback((entityType: "client" | "task", entityId: string, body: string) => {
    const text = body.trim();
    if (!text) return;
    const item: Comment = {
      id: "c-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      entity_type: entityType, entity_id: entityId,
      author_name: currentUser.name, author_initials: currentUser.initials,
      body: text, created_at: new Date().toISOString(),
    };
    setComments((list) => [...list, item]);
    sb()?.from("comments").insert({ entity_type: entityType, entity_id: entityId, author_name: item.author_name, author_initials: item.author_initials, body: text }).then(({ error }) => {
      if (error) console.error("[BrandMotion] addComment failed:", error);
    });
  }, [currentUser]);

  // ---- Notifications ----
  // Create a "this needs you" alert for another team member. Skips self and
  // empty recipients. The recipient receives it live via their realtime channel;
  // a best-effort web push fires too (a no-op without VAPID keys / subscription).
  const notify = useCallback((recipient: string, body: string, opts: { link?: string; entity_type?: string; entity_id?: string } = {}) => {
    if (!recipient || recipient === currentUser.initials) return;
    const row = {
      id: "n-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      recipient, actor_name: currentUser.name, actor_initials: currentUser.initials,
      body, link: opts.link || "", entity_type: opts.entity_type || "", entity_id: opts.entity_id || "", read: false,
    };
    sb()?.from("notifications").insert(row).then(({ error }) => error && console.error("[BrandMotion] notify failed:", error));
    if (supabaseConfigured) {
      fetch("/api/push/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recipient, title: "BrandMotion", body, link: opts.link || "" }) }).catch(() => {});
    }
  }, [currentUser]);

  const markNotificationRead = useCallback((id: string) => {
    setNotifications((list) => list.map((n) => (n.id === id ? { ...n, read: true } : n)));
    sb()?.from("notifications").update({ read: true }).eq("id", id).then(({ error }) => error && console.error("[BrandMotion] markNotificationRead failed:", error));
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((list) => list.map((n) => ({ ...n, read: true })));
    sb()?.from("notifications").update({ read: true }).eq("recipient", currentUser.initials).eq("read", false).then(({ error }) => error && console.error("[BrandMotion] markAllNotificationsRead failed:", error));
  }, [currentUser.initials]);

  const registerPush = useCallback((sub: PushSubscriptionJSON) => {
    const endpoint = sub.endpoint;
    const keys = sub.keys;
    if (!endpoint || !keys?.p256dh || !keys?.auth) return;
    const row = { id: "ps-" + endpoint.slice(-32).replace(/[^a-zA-Z0-9]/g, ""), recipient: currentUser.initials, endpoint, p256dh: keys.p256dh, auth: keys.auth };
    sb()?.from("push_subscriptions").upsert(row, { onConflict: "endpoint" }).then(({ error }) => error && console.error("[BrandMotion] registerPush failed:", error));
  }, [currentUser.initials]);

  // ---- Leads (pipeline) ----
  // Препоръката е валидна само при source==="referral"; иначе нулираме връзката,
  // за да не увисва стар клиент/име при смяна на източника.
  const leadReferral = (f: LeadForm) => ({
    source: f.source,
    referred_by_client_id: f.source === "referral" ? (f.referred_by_client_id || null) : null,
    referred_by_name: f.source === "referral" ? f.referred_by_name : "",
  });

  const addLead = useCallback((f: LeadForm) => {
    const row = { id: "l-" + Date.now(), name: f.name, contact: f.contact, value: f.value, stage: f.stage, owner: f.owner, videos_per_month: f.videos_per_month || null, monthly_fee: f.monthly_fee || null, discovery_at: f.discovery_at ? new Date(f.discovery_at).toISOString() : null, notes: f.notes, ...leadReferral(f) };
    setLeads((list) => [...list, row]);
    sb()?.from("leads").insert(row).then(({ error }) => error && console.error("[BrandMotion] addLead failed:", error));
    logActivity(`добави клиент-възможност ${f.name}`, "admin");
    setModal(null);
  }, [logActivity]);

  const updateLead = useCallback((id: string, f: LeadForm) => {
    const patch = { name: f.name, contact: f.contact, value: f.value, stage: f.stage, owner: f.owner, videos_per_month: f.videos_per_month || null, monthly_fee: f.monthly_fee || null, discovery_at: f.discovery_at ? new Date(f.discovery_at).toISOString() : null, notes: f.notes, ...leadReferral(f) };
    setLeads((list) => list.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    sb()?.from("leads").update(patch).eq("id", id).then(({ error }) => error && console.error("[BrandMotion] updateLead failed:", error));
    setModal(null);
  }, []);

  const deleteLead = useCallback((id: string) => {
    setLeads((list) => list.filter((l) => l.id !== id));
    sb()?.from("leads").delete().eq("id", id).then(({ error }) => error && console.error("[BrandMotion] deleteLead failed:", error));
    setModal(null);
  }, []);

  // ---- Задачи по сделка (0067) ----
  const addLeadTask = useCallback((leadId: string, title: string, due: string) => {
    const t = title.trim();
    if (!t) return;
    const row: LeadTask = { id: crypto.randomUUID(), lead_id: leadId, title: t, due_date: due || null, done: false, created_at: new Date().toISOString() };
    setLeadTasks((list) => [...list, row]);
    sb()?.from("lead_tasks").insert({ id: row.id, lead_id: leadId, title: t, due_date: row.due_date, created_by: currentUser.initials })
      .then(({ error }) => { if (error) { console.error("[BrandMotion] addLeadTask failed:", error); setLeadTasks((list) => list.filter((x) => x.id !== row.id)); } });
  }, [currentUser.initials]);

  const toggleLeadTask = useCallback((id: string) => {
    const cur = leadTasks.find((x) => x.id === id);
    if (!cur) return;
    const done = !cur.done;
    setLeadTasks((list) => list.map((x) => (x.id === id ? { ...x, done, done_at: done ? new Date().toISOString() : null } : x)));
    sb()?.from("lead_tasks").update({ done }).eq("id", id).then(({ error }) => error && console.error("[BrandMotion] toggleLeadTask failed:", error));
  }, [leadTasks]);

  const deleteLeadTask = useCallback((id: string) => {
    setLeadTasks((list) => list.filter((x) => x.id !== id));
    sb()?.from("lead_tasks").delete().eq("id", id).then(({ error }) => error && console.error("[BrandMotion] deleteLeadTask failed:", error));
  }, []);

  const moveLead = useCallback((id: string, stage: LeadStage) => {
    // Четем сделката от състоянието, не от updater-а: React може да го отложи
    // и тогава прозорецът за включване на клиент не се отваряше.
    const lead = leads.find((l) => l.id === id);
    setLeads((list) => list.map((l) => (l.id === id ? { ...l, stage } : l)));
    sb()?.from("leads").update({ stage }).eq("id", id).then(({ error }) => error && console.error("[BrandMotion] moveLead failed:", error));
    if (stage === "won" && lead) {
      logActivity(`спечели сделка ${lead.name}`, "admin");
      // Won + not yet converted → open the onboarding confirm gate.
      if (!lead.client_id) setModal({ kind: "onboard", lead: { ...lead, stage: "won" } });
    }
  }, [leads, logActivity]);

  // ---- Monthly content cycle ----
  // Open a client's cycle for a month at the 'ideas' phase and ping the
  // strategist to start. This replaces dumping empty cards on the board.
  // Един цикъл на клиент за месец (0059). Ако вече има такъв, сменяме само
  // бройката му. `dbOpens` = базата сама отваря цикъла (нов клиент с бройка),
  // тук само го показваме веднага и известяваме стратега.
  const startCycle = useCallback((clientId: string, month: string, targetCount: number, dbOpens = false) => {
    const client = clients.find((c) => c.id === clientId);
    const existing = cycles.find((c) => c.client === clientId && c.month === month);
    if (existing) {
      setCycles((list) => list.map((c) => (c.id === existing.id ? { ...c, target_count: targetCount } : c)));
      sb()?.from("content_cycles").update({ target_count: targetCount }).eq("id", existing.id).then(({ error }) => {
        if (error) { console.error("[BrandMotion] startCycle failed:", error); notifyError(`Бройката за месеца не се запази: ${error.message || "неизвестна грешка"}`); }
      });
      logActivity(`смени бройката на ${client?.name || clientId} за ${monthLabel(month)} на ${targetCount}`);
      setModal(null);
      return;
    }
    const id = `cy-${month}-${clientId}`; // същият ключ, който слага и базата (bm_cycle_for)
    const row = { id, client_id: clientId, month, target_count: targetCount, phase: "ideas" as CyclePhase };
    setCycles((list) => [{ id, client: clientId, month, target_count: targetCount, phase: "ideas" }, ...list.filter((c) => c.id !== id)]);
    if (!dbOpens) {
      sb()?.from("content_cycles").upsert(row, { onConflict: "client_id,month" }).then(({ error }) => {
        if (error) { console.error("[BrandMotion] startCycle failed:", error); notifyError(`Цикълът не се запази: ${error.message || "неизвестна грешка"}`); }
      });
    }
    const strategist = team.find((m) => (m.roles || []).includes("strategy"))?.initials || client?.owner || "";
    if (strategist) notify(strategist, `Започни идеи и сценарии за ${client?.name || clientId} (${monthLabel(month)}): ${targetCount} видеа`, { entity_type: "cycle", entity_id: id });
    logActivity(`стартира месечен цикъл за ${client?.name || clientId} (${monthLabel(month)})`);
    setModal(null);
  }, [clients, cycles, team, notify, notifyError, logActivity]);

  // Цикълът за (клиент, месец): от състоянието, иначе базата го намира/отваря.
  const resolveCycle = useCallback(async (clientId: string, month: string): Promise<string | null> => {
    const known = cycles.find((c) => c.client === clientId && c.month === month);
    if (known) return known.id;
    const client = sb();
    if (!client) return null;
    const { data, error } = await client.rpc("bm_cycle_for", { p_client: clientId, p_month: month });
    if (error) { console.error("[BrandMotion] resolveCycle failed:", error); return null; }
    return (data as string) || null;
  }, [cycles]);

  // Move a cycle to a new phase and notify the role that owns it.
  const advanceCycle = useCallback((cycleId: string, toPhase: CyclePhase) => {
    let clientId = "";
    setCycles((list) => list.map((cy) => { if (cy.id === cycleId) clientId = cy.client; return cy.id === cycleId ? { ...cy, phase: toPhase } : cy; }));
    sb()?.from("content_cycles").update({ phase: toPhase }).eq("id", cycleId).then(({ error }) => error && console.error("[BrandMotion] advanceCycle failed:", error));
    const client = clients.find((c) => c.id === clientId);
    const role = cyclePhaseMeta(toPhase).role;
    const owner = role ? (team.find((m) => (m.roles || []).includes(role))?.initials || "") : "";
    if (owner) notify(owner, `${client?.name || clientId}: време е за „${cyclePhaseMeta(toPhase).label}“`, { entity_type: "cycle", entity_id: cycleId });
    logActivity(`придвижи цикъл на ${client?.name || clientId} към „${cyclePhaseMeta(toPhase).label}“`);
  }, [clients, team, notify, logActivity]);

  // Convert a won lead into a fully set-up client: client record + brand profile
  // stub + onboarding checklist (tasks) + this month's content cycle (no empty
  // cards — videos appear when scripts are imported). Idempotent via client_id.
  const onboardLead = useCallback((leadId: string, f: OnboardForm) => {
    const lead = leads.find((l) => l.id === leadId);
    const slug = f.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "client";
    const id = clients.some((c) => c.id === slug) ? slug + "-" + (Date.now() % 10000) : slug;
    const now = Date.now();

    // 1. Client with an empty brand profile (filled via the checklist).
    const clientRow = { id, name: f.name, initials: initialsFrom(f.name), industry: f.industry, status: "Onboarding" as const, mrr: f.mrr, videos_per_month: f.videos_per_month, owner: f.owner, health: "good" as const, note: lead?.contact ? `Контакт: ${lead.contact}` : "", editor: f.editor, analysis_status: "not_started" as const, analysis_notes: "", brand_voice: "", target_audience: "", brand_assets_url: "" };
    setClients((list) => [...list, clientRow as Client]);
    sb()?.from("clients").insert(clientRow).then(({ error }) => error && console.error("[BrandMotion] onboard client failed:", error));

    // 2. Onboarding checklist as tasks, assigned to the account owner.
    const taskRows = ONBOARDING_TASKS.map((t, i) => ({ id: `t-${now}-${i}`, title: t.title, client_id: id, status: "todo" as TaskStatus, priority: t.priority, assignee: f.owner || currentUser.initials, due: "До 7 дни", progress: 0 }));
    setTasks((list) => [...list, ...taskRows.map(({ client_id, ...r }) => ({ ...r, client: client_id }))]);
    sb()?.from("tasks").insert(taskRows).then(({ error }) => error && console.error("[BrandMotion] onboard tasks failed:", error));

    // 3. Цикълът за текущия месец го отваря базата от videos_per_month на
    //    клиента (0059) — тук само го показваме и известяваме стратега.
    //    No empty cards — the videos appear when scripts are imported.
    startCycle(id, monthKey(), f.videos_per_month, true);

    // 4. Link the lead to its new client (idempotency guard).
    setLeads((list) => list.map((l) => (l.id === leadId ? { ...l, stage: "won", client_id: id } : l)));
    sb()?.from("leads").update({ stage: "won", client_id: id }).eq("id", leadId).then(({ error }) => error && console.error("[BrandMotion] onboard link failed:", error));

    logActivity(`включи клиент ${f.name} · ${taskRows.length} задачи`, "admin");
    setModal(null);
  }, [leads, clients, currentUser.initials, startCycle, logActivity]);


  // ---- Production → team task board bridge ----
  // Every video keeps ONE live task on the board. Moving the card between
  // stages RETARGETS that task (title, stage, assignee) instead of piling up
  // a new task per move. A fresh task is created only when the previous one
  // was genuinely completed by its worker (justCompletedTaskId) — so his done
  // history survives — or when the video has no open task yet. Pass
  // toStage=null to only close (final publish).
  const justCompletedTaskId = useRef<string | null>(null);
  const syncStageTask = useCallback((itemId: string, title: string, clientId: string, toStage: string | null, assignee: string, kindLabel: string = "Видео") => {
    const completedId = justCompletedTaskId.current;
    justCompletedTaskId.current = null;
    // Derive from current state, not inside updaters — React may defer those.
    const open = tasks.filter((t) => t.content_item_id === itemId && t.status !== "done" && t.id !== completedId);
    const closeIds = (ids: string[]) => {
      if (!ids.length) return;
      const doneAt = new Date().toISOString();
      setTasks((list) => list.map((t) => (ids.includes(t.id) ? { ...t, status: "done" as TaskStatus, progress: 100, done_at: doneAt } : t)));
      sb()?.from("tasks").update({ status: "done", progress: 100, done_at: doneAt }).in("id", ids).then(({ error }) => {
        if (error) { console.error("[BrandMotion] syncStageTask close failed:", error); notifyError("Затварянето на предишния етап не се запази: " + error.message); }
      });
    };
    if (!toStage || !assignee) { closeIds(open.map((t) => t.id)); return; }

    const taskTitle = `${kindLabel} „${title || "(без заглавие)"}“ — ${stageMeta(toStage).label}`;
    if (open.length) {
      // Reuse the live task; surplus duplicates (from older double-creates)
      // get swept: paid/valued ones close as done, worthless ones are deleted.
      const [keep, ...extras] = open;
      // Заплащането се управлява от task_pay (тригерът пренастройва сумата към
      // ставката на новия изпълнител при смяна на assignee). Тук не пишем пари.
      const patch = { title: taskTitle, client_id: clientId, assignee, status: "todo" as TaskStatus, progress: 0, stage_key: toStage };
      setTasks((list) => list.map((t) => (t.id === keep.id ? { ...t, title: taskTitle, client: clientId, assignee, status: "todo", progress: 0, stage_key: toStage } : t)));
      sb()?.from("tasks").update(patch).eq("id", keep.id).then(({ error }) => {
        if (error) { console.error("[BrandMotion] syncStageTask retarget failed:", error); notifyError("Преместването на задачата не се запази: " + error.message); }
      });
      const junk = extras.filter((t) => !(t.time_logged || 0)).map((t) => t.id);
      const worth = extras.filter((t) => (t.time_logged || 0)).map((t) => t.id);
      if (junk.length) {
        setTasks((list) => list.filter((t) => !junk.includes(t.id)));
        sb()?.from("tasks").delete().in("id", junk).then(({ error }) => error && console.error("[BrandMotion] syncStageTask dedupe failed:", error));
      }
      closeIds(worth);
      return;
    }

    // Заплащането го попълва тригерът в task_pay (ставка на изпълнителя / €15).
    // Локално оптимистично: ставката е видима само на админа (RLS), иначе 0.
    const optimisticPay = team.find((m) => m.initials === assignee)?.pay_rate ?? 0;
    const row = {
      id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: taskTitle,
      client_id: clientId,
      status: "todo" as TaskStatus,
      priority: "medium" as const,
      assignee,
      due: "Според етапа",
      progress: 0,
      estimate_hours: 0,
      visibility: "private" as const,
      content_item_id: itemId,
      stage_key: toStage,
    };
    const { client_id: rowClientId, ...rest } = row;
    setTasks((list) => [...list, { ...rest, client: rowClientId, pay_amount: optimisticPay, paid: false, paid_at: null }]);
    sb()?.from("tasks").insert(row).then(({ error }) => {
      if (error) { console.error("[BrandMotion] syncStageTask insert failed:", error); notifyError("Задачата за следващия етап не се запази: " + error.message); }
    });
  }, [tasks, team, notifyError]);

  // ---- Content calendar ----
  const addContentItem = useCallback((clientId: string, f: ContentItemForm) => {
    const client = clients.find((c) => c.id === clientId);
    const stages = defaultStages(team, client?.editor || "", currentUser.initials, f.type);
    const date = f.date || null;
    const row = { id: "ct-" + Date.now(), client_id: clientId, date, publish_time: f.publish_time || null, type: f.type, title: f.title, notes: f.notes, script: f.script, hook: f.hook, hook_type: f.hook_type, cta: f.cta, caption: f.caption, footage_url: f.footage_url || "", thumbnail_url: f.thumbnail_url || "", final_url: f.final_url || "", published: f.published, current_stage: "strategy", stages };
    const { client_id: newClient, ...restRow } = row;
    setContentItems((list) => [...list, { ...restRow, client: newClient }]);
    // Месецът на пакета: избраният във формата, иначе базата го слага сама
    // (месецът на датата, иначе текущият). Връщаме го в състоянието веднага.
    (async () => {
      const client = sb();
      if (!client) return;
      const cycle_id = f.cycle_month && f.type !== "post" ? await resolveCycle(clientId, f.cycle_month) : null;
      // ръчно избран месец не се сменя при предаване (0065)
      const payload: typeof row & { cycle_id?: string; cycle_manual?: boolean } = cycle_id ? { ...row, cycle_id, cycle_manual: true } : row;
      const { data, error } = await client.from("content_items").insert(payload).select("id, cycle_id, delivered_at").single();
      if (error) { console.error("[BrandMotion] addContentItem failed:", error); notifyError(`Видеото не се запази: ${error.message || "неизвестна грешка"}`); return; }
      if (data) setContentItems((list) => list.map((c) => (c.id === data.id ? { ...c, cycle_id: data.cycle_id, delivered_at: data.delivered_at } : c)));
    })();
    syncStageTask(row.id, f.title, clientId, "strategy", stages.find((s) => s.key === "strategy")?.assignee || "", f.type === "post" ? "Пост" : "Видео");
    logActivity(`планира съдържание „${f.title}“`);
    setModal(null);
  }, [clients, team, currentUser.initials, syncStageTask, logActivity, resolveCycle, notifyError]);

  // Import many videos from a parsed .docx: each becomes a content item placed at
  // `startStage` with the prior stages pre-marked done (strategy + script were
  // written in the doc). Reuses defaultStages so the camera/editor owners are
  // auto-assigned — i.e. the work is distributed to the team on confirm.
  const importScripts = useCallback((clientId: string, type: ContentType, startStage: string, videos: { title: string; script: string; hook?: string; cta?: string }[], cycleId?: string, footageUrl?: string, stageAssignees?: Record<string, string>, notes?: string) => {
    if (!videos.length) return;
    const client = clients.find((c) => c.id === clientId);
    const order = stagesForType(type).map((s) => s.key);
    const ti = Math.max(0, order.indexOf(startStage));
    const base = Date.now();
    const rows = videos.map((v, i) => {
      const stages = defaultStages(team, client?.editor || "", currentUser.initials, type).map((s) => {
        const idx = order.indexOf(s.key);
        // Ръчно избраните от админа изпълнители при импорта бият дефолтите.
        return { ...s, assignee: stageAssignees?.[s.key] || s.assignee, status: (idx < ti ? "done" : idx === ti ? "doing" : "todo") as StageStatus };
      });
      // Линкът към суровия материал важи за цялата партида от този импорт.
      // При пост парснатият текст (вкл. Hook/CTA секциите) отива в caption —
      // „Текст на поста“; сценарийните полета остават празни.
      const isPost = type === "post";
      const postText = [v.hook, v.script, v.cta].filter(Boolean).join("\n\n");
      return { id: `ct-${base}-${i}`, client_id: clientId, date: null as string | null, type, title: v.title, notes: notes || "", script: isPost ? "" : v.script, hook: isPost ? "" : v.hook || "", cta: isPost ? "" : v.cta || "", caption: isPost ? postText : "", cycle_id: cycleId || null, footage_url: (footageUrl || "").trim(), published: false, current_stage: order[ti], stages };
    });
    setContentItems((list) => [...list, ...rows.map(({ client_id, ...r }) => ({ ...r, client: client_id }))]);
    sb()?.from("content_items").insert(rows).select("id, cycle_id, delivered_at").then(({ data, error }) => {
      if (error) { console.error("[BrandMotion] importScripts failed:", error); return; }
      // Базата закача всяко видео към месец-пакет (0059) — взимаме го обратно.
      const back = new Map((data || []).map((d) => [d.id as string, d]));
      setContentItems((list) => list.map((c) => { const d = back.get(c.id); return d ? { ...c, cycle_id: d.cycle_id, delivered_at: d.delivered_at } : c; }));
    });
    rows.forEach((r) => syncStageTask(r.id, r.title, clientId, r.current_stage, r.stages.find((s) => s.key === r.current_stage)?.assignee || "", type === "post" ? "Пост" : "Видео"));
    logActivity(`импортира ${videos.length} сценария за ${client?.name || clientId}`);
    // Scripts are in → flip this client's open cycle into production.
    if (cycleId) advanceCycle(cycleId, "production");
    setModal(null);
  }, [clients, team, currentUser.initials, advanceCycle, syncStageTask, logActivity]);


  // ---- Client approval (magic link) ----
  // Creates a pending approval whose id doubles as the unguessable token in
  // the public /review/<token> URL. Reuses an existing pending link if any.
  const requestApproval = useCallback(async (contentItemId: string): Promise<string | null> => {
    const existing = approvals.find((a) => a.content_item_id === contentItemId && a.status === "pending");
    if (existing) return existing.id;
    const item = contentItems.find((c) => c.id === contentItemId);
    const token = "rv" + (typeof crypto !== "undefined" && "randomUUID" in crypto ? (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "") : Math.random().toString(36).slice(2) + Date.now());
    const row: Approval = { id: token, content_item_id: contentItemId, client_id: item?.client || "", owner: currentUser.initials, status: "pending", approver_email: "", feedback: "" };
    setApprovals((list) => [row, ...list]);
    const client = sb();
    if (client) {
      const { error } = await client.from("approvals").insert(row);
      if (error) { console.error("[BrandMotion] requestApproval failed:", error); return null; }
    }
    logActivity(`изпрати „${item?.title || contentItemId}“ за одобрение от клиента`);
    return token;
  }, [approvals, contentItems, currentUser.initials, logActivity]);

  // Групов линк за одобрение: един токен (approval_batches) → много видеа. За
  // всяко видео се създава собствен pending approvals ред с batch_token, така че
  // клиентът решава per-video, а екипният код (review_decide, задачи) е непроменен.
  // Връща batch токена → линк /review/group/<token>. Видеата трябва да са на един клиент.
  const requestBatchApproval = useCallback(async (itemIds: string[]): Promise<string | null> => {
    const items = itemIds.map((id) => contentItems.find((c) => c.id === id)).filter((c): c is ContentItem => !!c);
    if (!items.length) return null;
    const clientId = items[0].client;
    const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "") : Math.random().toString(36).slice(2) + Date.now());
    const batchToken = "rb" + uid();
    const rows: Approval[] = items.map((it) => ({ id: "rv" + uid(), content_item_id: it.id, client_id: it.client, owner: currentUser.initials, status: "pending", approver_email: "", feedback: "", batch_token: batchToken }));
    setApprovals((list) => [...rows, ...list]);
    const client = sb();
    if (client) {
      const { error: bErr } = await client.from("approval_batches").insert({ token: batchToken, client_id: clientId, owner: currentUser.initials });
      if (bErr) { console.error("[BrandMotion] requestBatchApproval batch failed:", bErr); notifyError("Груповият линк не се създаде: " + bErr.message + " — провери миграция 0034."); return null; }
      const { error: aErr } = await client.from("approvals").insert(rows);
      if (aErr) { console.error("[BrandMotion] requestBatchApproval rows failed:", aErr); notifyError("Видеата не се закачиха към групата: " + aErr.message); return null; }
    }
    logActivity(`изпрати ${items.length} видеа за одобрение от клиента (групов линк)`);
    return batchToken;
  }, [contentItems, currentUser.initials, logActivity, notifyError]);

  // Изчиства предложената от клиента редакция, след като екипът я приеме или
  // отхвърли — статусът и бележката на одобрението остават.
  const dismissSuggestion = useCallback((approvalId: string) => {
    setApprovals((list) => list.map((a) => (a.id === approvalId ? { ...a, suggested_script: "" } : a)));
    sb()?.from("approvals").update({ suggested_script: "" }).eq("id", approvalId).then(({ error }) => {
      if (error) { console.error("[BrandMotion] dismissSuggestion failed:", error); notifyError("Изчистването на предложението не се запази: " + error.message); }
    });
  }, [notifyError]);

  // ---- Client portal & video results ----
  // One metrics row per video (unique on content_item_id) — the public portal
  // reads it through portal_get, the admin edits it in the content modal.
  const saveVideoMetrics = useCallback((contentItemId: string, m: { platform: string; url: string; views: number; likes: number; comments: number; shares: number; source?: "manual" | "auto" }) => {
    const row: VideoMetric = {
      id: "vm-" + contentItemId, content_item_id: contentItemId,
      platform: m.platform, url: m.url,
      views: m.views || 0, likes: m.likes || 0, comments: m.comments || 0, shares: m.shares || 0,
      source: m.source || "manual", updated_at: new Date().toISOString(),
    };
    setVideoMetrics((list) => (list.some((x) => x.content_item_id === contentItemId) ? list.map((x) => (x.content_item_id === contentItemId ? { ...x, ...row } : x)) : [...list, row]));
    sb()?.from("video_metrics").upsert(row, { onConflict: "content_item_id" }).then(({ error }) => {
      if (error) { console.error("[BrandMotion] saveVideoMetrics failed:", error); notifyError("Резултатите не се запазиха: " + error.message + " — провери миграция 0021."); }
    });
  }, [notifyError]);

  // Portal magic link for a client: reuse the active token or mint one.
  const getPortalLink = useCallback(async (clientId: string): Promise<string | null> => {
    const client = sb();
    if (!client) return null;
    const { data } = await client.from("client_portals").select("token").eq("client_id", clientId).eq("active", true).limit(1);
    if (data?.length) return data[0].token as string;
    const token = "pt" + (typeof crypto !== "undefined" && "randomUUID" in crypto ? (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "") : Math.random().toString(36).slice(2) + Date.now());
    const { error } = await client.from("client_portals").insert({ token, client_id: clientId });
    if (error) {
      console.error("[BrandMotion] getPortalLink failed:", error);
      notifyError("Порталният линк не се създаде: " + error.message + " — провери миграция 0021.");
      return null;
    }
    return token;
  }, [notifyError]);

  // ---- Снимачни дни (админ) ----
  // Ръчно добавен от админа ден е директно одобрен (той сам го е насрочил),
  // за разлика от заявките през portal_book, които влизат като pending.
  const addBooking = useCallback((clientId: string, date: string, start: string, end: string, note: string) => {
    const row: ShootBooking = {
      id: "sb-" + Date.now(), client_id: clientId, date,
      start_time: start || null, end_time: end || null, note,
      status: "approved", created_at: new Date().toISOString(), decided_at: new Date().toISOString(),
    };
    setBookings((list) => (list.some((b) => b.id === row.id) ? list : [...list, row]));
    sb()?.from("shoot_bookings").insert(row).then(({ error }) => {
      if (error) { console.error("[BrandMotion] addBooking failed:", error); notifyError("Снимачният ден не се запази: " + error.message); }
    });
    const name = clients.find((c) => c.id === clientId)?.name || clientId;
    logActivity(`добави снимачен ден ${date} за ${name}`, "admin");
  }, [clients, logActivity, notifyError]);

  const deleteBooking = useCallback((id: string) => {
    const b = bookings.find((x) => x.id === id);
    setBookings((list) => list.filter((x) => x.id !== id));
    sb()?.from("shoot_bookings").delete().eq("id", id).then(({ error }) => {
      if (error) { console.error("[BrandMotion] deleteBooking failed:", error); notifyError("Снимачният ден не се изтри: " + error.message); }
    });
    logActivity(`изтри снимачен ден ${b?.date || ""}`, "admin");
  }, [bookings, logActivity, notifyError]);

  const decideBooking = useCallback((id: string, status: "approved" | "declined") => {
    const decided_at = new Date().toISOString();
    setBookings((list) => list.map((b) => (b.id === id ? { ...b, status, decided_at } : b)));
    sb()?.from("shoot_bookings").update({ status, decided_at }).eq("id", id).then(({ error }) => {
      if (error) { console.error("[BrandMotion] decideBooking failed:", error); notifyError("Решението не се запази: " + error.message); }
    });
    const b = bookings.find((x) => x.id === id);
    logActivity(`${status === "approved" ? "одобри" : "отказа"} снимачен ден ${b?.date || ""}`, "admin");
  }, [bookings, logActivity, notifyError]);

  const approveBooking = useCallback((id: string) => decideBooking(id, "approved"), [decideBooking]);
  const declineBooking = useCallback((id: string) => decideBooking(id, "declined"), [decideBooking]);

  // Абонаментен .ics линк за личния календар: reuse активния токен или минтва нов.
  const getBookingFeedUrl = useCallback(async (): Promise<string | null> => {
    const client = sb();
    if (!client) return null;
    const { data } = await client.from("calendar_feeds").select("token").eq("active", true).limit(1);
    const token = data?.length ? (data[0].token as string)
      : "cf" + (typeof crypto !== "undefined" && "randomUUID" in crypto ? (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "") : Math.random().toString(36).slice(2) + Date.now());
    if (!data?.length) {
      const { error } = await client.from("calendar_feeds").insert({ token });
      if (error) { console.error("[BrandMotion] getBookingFeedUrl failed:", error); notifyError("Календарният линк не се създаде: " + error.message + " — провери миграция 0036."); return null; }
    }
    return `${window.location.origin}/api/bookings/ics/${token}`;
  }, [notifyError]);

  // Бранд въпросникът (таб „Бранд" + модалът за редакция/импорт). Освен
  // brand_profiles огледално обновява и трите AI полета върху clients
  // (brand_voice/target_audience/brand_assets_url) — AI контекстът ги чете.
  const saveBrandAnswers = useCallback((clientId: string, answers: BrandAnswers) => {
    const row: BrandProfile = { client_id: clientId, answers, updated_at: new Date().toISOString() };
    setBrandProfiles((list) => (list.some((p) => p.client_id === clientId) ? list.map((p) => (p.client_id === clientId ? row : p)) : [...list, row]));
    const mirror = {
      brand_voice: brandValueToText(answers.tone_of_voice) || undefined,
      target_audience: brandValueToText(answers.ideal_client) || undefined,
      brand_assets_url: (Array.isArray(answers.assets_links) && answers.assets_links.length && typeof answers.assets_links[0] === "object" && "url" in answers.assets_links[0] ? answers.assets_links[0].url : undefined),
    };
    const clientPatch = Object.fromEntries(Object.entries(mirror).filter(([, v]) => v !== undefined));
    if (Object.keys(clientPatch).length) {
      setClients((list) => list.map((c) => (c.id === clientId ? { ...c, ...clientPatch } : c)));
    }
    const client = sb();
    if (client) {
      client.from("brand_profiles").upsert(row, { onConflict: "client_id" }).then(({ error }) => {
        if (error) { console.error("[BrandMotion] saveBrandAnswers failed:", error); notifyError("Бранд профилът не се запази: " + error.message + " — провери миграция 0029."); }
      });
      if (Object.keys(clientPatch).length) client.from("clients").update(clientPatch).eq("id", clientId).then(() => {});
    }
    const name = clients.find((c) => c.id === clientId)?.name || clientId;
    logActivity(`обнови бранд профила на ${name}`, "team");
    setModal(null);
  }, [clients, logActivity, notifyError]);

  // ---- Production pipeline ----
  const persistItem = useCallback((id: string, patch: Record<string, unknown>) =>
    sb()?.from("content_items").update(patch).eq("id", id).then(({ error }) => {
      if (error) { console.error("[BrandMotion] content update failed:", error); notifyError("Промяната по видеото не се запази: " + error.message); }
    }), [notifyError]);

  const advanceStage = useCallback((itemId: string, toStage: string) => {
    const item = contentItems.find((c) => c.id === itemId);
    if (!item) return;
    const order = stagesForType(item.type).map((s) => s.key);
    const ti = order.indexOf(toStage);
    const existing = item.stages || defaultStages(team, "", currentUser.initials, item.type);
    const nextStages = existing.map((s) => {
      const idx = order.indexOf(s.key);
      return { ...s, status: (idx < ti ? "done" : idx === ti ? "doing" : "todo") as StageStatus };
    });
    setContentItems((list) => list.map((c) => (c.id === itemId ? { ...c, current_stage: toStage, stages: nextStages } : c)));
    persistItem(itemId, { current_stage: toStage, stages: nextStages });
    // Hand-off: tell whoever owns the stage it just moved into + surface it on
    // the team task board (closes the previous stage's task).
    const owner = nextStages.find((s) => s.key === toStage)?.assignee;
    syncStageTask(itemId, item.title, item.client, toStage, owner || "", item.type === "post" ? "Пост" : "Видео");
    if (owner) notify(owner, `Видео „${item.title || "(без заглавие)"}“ чака твоя етап: ${stageMeta(toStage).label}`, { entity_type: "content", entity_id: itemId, link: itemId });
  }, [contentItems, team, currentUser.initials, syncStageTask, notify, persistItem]);

  // Влачене в колоната „Приключени“: маркира видеото публикувано и затваря
  // отворените му таскове (без нов етап). Гейтва се от UI-то (canPublish).
  const completeVideo = useCallback((itemId: string) => {
    const item = contentItems.find((c) => c.id === itemId);
    if (!item || item.published) return;
    const publishedAt = new Date().toISOString();
    // Публикуваното видео има ВСИЧКИ етапи готови. Без този ред панелът
    // „кой какво прави“ оставаше с „Публикуване · В процес“ на вече качено
    // видео и объркваше всичко надолу по веригата.
    const lastKey = stagesForType(item.type).map((s) => s.key).slice(-1)[0];
    const stages = (item.stages || defaultStages(team, "", currentUser.initials, item.type))
      .map((s) => ({ ...s, status: "done" as StageStatus }));
    setContentItems((list) => list.map((c) => (c.id === itemId
      ? { ...c, published: true, published_at: publishedAt, current_stage: lastKey, stages } : c)));
    persistItem(itemId, { published: true, published_at: publishedAt, current_stage: lastKey, stages });
    syncStageTask(itemId, item.title, item.client, null, "");
    logActivity(`приключи видео „${item.title || itemId}“`);
  }, [contentItems, team, currentUser.initials, syncStageTask, logActivity, persistItem]);

  const setStageAssignee = useCallback((itemId: string, stageKey: string, assignee: string) => {
    const item = contentItems.find((c) => c.id === itemId);
    if (!item) return;
    const stages = (item.stages || []).map((s) => (s.key === stageKey ? { ...s, assignee } : s));
    setContentItems((list) => list.map((c) => (c.id === itemId ? { ...c, stages } : c)));
    persistItem(itemId, { stages });
    // Selecting who works the CURRENT stage re-targets the video's open task on
    // the team board (or creates it if the stage had no owner until now).
    if ((item.current_stage || "strategy") === stageKey) {
      const openIds = tasks.filter((t) => t.content_item_id === itemId && t.status !== "done").map((t) => t.id);
      if (openIds.length) {
        setTasks((list) => list.map((t) => (openIds.includes(t.id) ? { ...t, assignee } : t)));
        sb()?.from("tasks").update({ assignee }).in("id", openIds).then(({ error }) => {
          if (error) { console.error("[BrandMotion] stage task reassign failed:", error); notifyError("Смяната на изпълнителя не се запази: " + error.message); }
        });
        if (assignee) notify(assignee, `Видео „${item.title || "(без заглавие)"}“ е при теб: ${stageMeta(stageKey).label}`, { entity_type: "content", entity_id: itemId, link: itemId });
      } else if (assignee) {
        syncStageTask(itemId, item.title, item.client, stageKey, assignee, item.type === "post" ? "Пост" : "Видео");
      }
    }
  }, [contentItems, tasks, syncStageTask, notify, notifyError, persistItem]);

  // Приема само „done“ на ТЕКУЩИЯ етап — това придвижва видеото нататък.
  // Другите състояния не се задават на ръка (виж края на функцията).
  const setStageStatus = useCallback((itemId: string, stageKey: string, status: StageStatus) => {
    const c = contentItems.find((x) => x.id === itemId);
    if (!c) return;
    const order = stagesForType(c.type).map((s) => s.key);
    const cur = c.current_stage || order[0];
    // Auto-advance: marking the CURRENT stage "done" moves the video forward.
    if (status === "done" && stageKey === cur) {
      const idx = order.indexOf(cur);
      const nextKey = idx < order.length - 1 ? order[idx + 1] : cur;
      const isLast = idx >= order.length - 1;
      const ti = order.indexOf(nextKey);
      const stages = (c.stages || []).map((s) => {
        const i = order.indexOf(s.key);
        if (isLast) return { ...s, status: i <= idx ? "done" as StageStatus : s.status };
        return { ...s, status: i < ti ? "done" as StageStatus : i === ti ? "doing" as StageStatus : "todo" as StageStatus };
      });
      const published = isLast ? true : c.published;
      const publishedAt = isLast && !c.published ? new Date().toISOString() : c.published_at ?? null;
      setContentItems((list) => list.map((x) => (x.id === itemId ? { ...x, current_stage: nextKey, stages, published, published_at: publishedAt } : x)));
      persistItem(itemId, { current_stage: nextKey, stages, published, published_at: publishedAt });
      // Завършеният етап затваря СВОЯ таск като done (историята на работника
      // остава), за да не бъде преизползван за следващия етап.
      const stageTask = tasks.find((t) => t.content_item_id === itemId && t.stage_key === cur && t.status !== "done");
      if (stageTask) {
        const doneAt = new Date().toISOString();
        justCompletedTaskId.current = stageTask.id;
        setTasks((list) => list.map((t) => (t.id === stageTask.id ? { ...t, status: "done" as TaskStatus, progress: 100, done_at: doneAt } : t)));
        sb()?.from("tasks").update({ status: "done", progress: 100, done_at: doneAt }).eq("id", stageTask.id).then(({ error }) => error && console.error("[BrandMotion] stage task close failed:", error));
      }
      const to = isLast ? "" : stages.find((s) => s.key === nextKey)?.assignee || "";
      syncStageTask(itemId, c.title, c.client, isLast ? null : nextKey, to, c.type === "post" ? "Пост" : "Видео");
      if (!isLast && to) notify(to, `Видео „${c.title || "(без заглавие)"}“ чака твоя етап: ${stageMeta(nextKey).label}`, { entity_type: "content", entity_id: itemId, link: itemId });
      return;
    }
    // Всичко друго се ИГНОРИРА. Състоянието на етап вече не е самостоятелно
    // поле, което се въвежда — то е позицията му спрямо текущия етап и се
    // преизчислява от advanceStage / completeVideo. Оставено е само
    // придвижването нагоре, защото то е реално действие, а не описание.
  }, [contentItems, tasks, syncStageTask, notify, persistItem]);

  // ---- Корекции по монтажа ----
  // Нарочно НЕ минават през формата на модала (updateContentItem): правата са
  // различни (пише Прегледът, отмята монтажистът) и общият „Запази“ би
  // презаписвал чужди корекции с остарял снимък от отворен формуляр.
  const saveCorrections = useCallback((itemId: string, text: string) => {
    const c = contentItems.find((x) => x.id === itemId);
    if (!c) return;
    const body = text.trim();
    const changed = body !== (c.corrections || "");
    const patch = {
      corrections: body,
      // Нов текст връща видеото „за поправка“; изчистването пази старото състояние.
      corrections_done: body ? (changed ? false : c.corrections_done ?? false) : c.corrections_done ?? false,
      corrections_by: body ? currentUser.initials : c.corrections_by ?? "",
      corrections_at: body ? new Date().toISOString() : c.corrections_at ?? null,
    };
    setContentItems((list) => list.map((x) => (x.id === itemId ? { ...x, ...patch } : x)));
    persistItem(itemId, patch);
    if (body && changed) {
      const key = c.type === "post" ? "design" : "edit";
      const editor = (c.stages || []).find((s) => s.key === key)?.assignee;
      if (editor) notify(editor, `Корекции по „${c.title || "(без заглавие)"}“`, { entity_type: "content", entity_id: itemId, link: itemId });
    }
  }, [contentItems, currentUser.initials, notify, persistItem]);

  const setCorrectionsDone = useCallback((itemId: string, done: boolean) => {
    const c = contentItems.find((x) => x.id === itemId);
    if (!c) return;
    setContentItems((list) => list.map((x) => (x.id === itemId ? { ...x, corrections_done: done } : x)));
    persistItem(itemId, { corrections_done: done });
    if (done && c.corrections_by) notify(c.corrections_by, `Корекциите по „${c.title || "(без заглавие)"}“ са отстранени`, { entity_type: "content", entity_id: itemId, link: itemId });
  }, [contentItems, notify, persistItem]);

  // ---- Защо стои видеото (0061) ----
  // Причината важи за текущия етап — базата я чисти сама при преместване.
  const setWaiting = useCallback((itemId: string, reason: WaitingOn, note = "") => {
    const patch = { waiting_on: reason, waiting_note: reason ? note.trim() : "" };
    setContentItems((list) => list.map((x) => (x.id === itemId ? { ...x, ...patch, waiting_since: reason ? (x.waiting_on === reason ? x.waiting_since : new Date().toISOString()) : null } : x)));
    persistItem(itemId, patch);
  }, [persistItem]);

  // Историята на етапите се чете при отваряне на видеото — не се държи в паметта за всички.
  const loadStageEvents = useCallback(async (itemId: string): Promise<StageEvent[]> => {
    const client = sb();
    if (!client) return [];
    const { data, error } = await client.from("content_stage_events").select("*").eq("content_item_id", itemId).order("changed_at", { ascending: true });
    if (error) { console.error("[BrandMotion] loadStageEvents failed:", error); return []; }
    return (data || []) as StageEvent[];
  }, []);

  // ---- Дневник на напомнянията за плащане (0064) ----
  const loadReminderLog = useCallback(async (): Promise<ReminderLogRow[]> => {
    const client = sb();
    if (!client) return [];
    const { data, error } = await client.from("reminder_log").select("invoice_id, stage, channel, sent_by, sent_at").order("sent_at", { ascending: false });
    if (error) { console.error("[BrandMotion] loadReminderLog failed:", error); return []; }
    return (data || []) as ReminderLogRow[];
  }, []);
  const logReminder = useCallback(async (invoiceId: string, stage: ReminderStage, channel: string): Promise<ReminderLogRow | null> => {
    const row: ReminderLogRow = { invoice_id: invoiceId, stage, channel, sent_by: currentUser.initials, sent_at: new Date().toISOString() };
    const client = sb();
    if (client) {
      const { error } = await client.from("reminder_log").upsert(row, { onConflict: "invoice_id,stage" });
      if (error) { notifyError("Напомнянето не се отбеляза: " + error.message); return null; }
    }
    logActivity(`напомни за плащане по ${invoiceId}`, "admin");
    return row;
  }, [currentUser.initials, logActivity, notifyError]);

  // ---- Преглед от клиента в портала ----
  // Видеото става видимо за клиента (линк + бутони Одобрявам / Искам промени)
  // чак когато екипът го изпрати оттук. Решението идва обратно през RPC
  // portal_review и пристига по realtime канала на content_items.
  const sendToClientReview = useCallback((itemId: string, url: string): boolean => {
    const c = contentItems.find((x) => x.id === itemId);
    const link = url.trim();
    if (!c) return false;
    if (!/^https?:\/\//i.test(link)) { notifyError("Сложи валиден линк към видеото (започващ с https://)."); return false; }
    const patch = {
      client_review_status: "sent" as const,
      client_review_url: link,
      client_review_feedback: "",
      client_review_by: currentUser.initials,
      client_review_sent_at: new Date().toISOString(),
      client_review_decided_at: null,
    };
    setContentItems((list) => list.map((x) => (x.id === itemId ? { ...x, ...patch } : x)));
    persistItem(itemId, patch);
    const name = clients.find((cl) => cl.id === c.client)?.name || c.client;
    logActivity(`изпрати „${c.title || "(без заглавие)"}“ за преглед от ${name}`, "team");
    return true;
  }, [contentItems, clients, currentUser.initials, persistItem, logActivity, notifyError]);

  const withdrawClientReview = useCallback((itemId: string) => {
    const patch = { client_review_status: "" as const, client_review_decided_at: null };
    setContentItems((list) => list.map((x) => (x.id === itemId ? { ...x, ...patch } : x)));
    persistItem(itemId, patch);
  }, [persistItem]);

  // Profile edits go through RLS: without the "profiles admin update" policy
  // (migration 0020) an admin's update of ANOTHER member matches 0 rows and
  // Supabase reports success — so we select the row back and treat 0 rows as
  // a failed save instead of silently losing the change.
  const updateProfile = useCallback((memberId: string, patch: Record<string, unknown>, what: string) => {
    sb()?.from("profiles").update(patch).eq("id", memberId).select("id").then(({ data, error }) => {
      if (error || !data?.length) {
        console.error(`[BrandMotion] ${what} failed:`, error || "0 rows updated (RLS?)");
        notifyError(`Промяната (${what}) не се запази${error ? ": " + error.message : " — приложи миграция 0020 (права за админ върху профили)."}`);
      }
    });
  }, [notifyError]);

  const updateMemberRoles = useCallback((memberId: string, roles: string[]) => {
    setTeam((list) => list.map((m) => (m.id === memberId ? { ...m, roles } : m)));
    updateProfile(memberId, { roles }, "роли в продукция");
  }, [updateProfile]);

  const updateMemberRole = useCallback((memberId: string, role: AccessRole) => {
    setTeam((list) => list.map((m) => (m.id === memberId ? { ...m, role } : m)));
    updateProfile(memberId, { role }, "ниво на достъп");
  }, [updateProfile]);

  const updateMemberClients = useCallback((memberId: string, clientIds: string[]) => {
    setTeam((list) => list.map((m) => (m.id === memberId ? { ...m, client_ids: clientIds } : m)));
    updateProfile(memberId, { client_ids: clientIds }, "достъп до клиенти");
  }, [updateProfile]);

  // Профилна снимка: смаляваме до 128px квадрат JPEG в браузъра (няколко KB) и
  // пазим самия base64 директно в profiles.avatar_url — БЕЗ Supabase Storage,
  // за да няма постоянни рикуести/egress. Снимката се зарежда веднъж, заедно с
  // профилите. Малкият екип прави общия размер на текста пренебрежим.
  const uploadMemberAvatar = useCallback(async (memberId: string, file: File) => {
    try {
      const dataUrl = await resizeToSquareDataUrl(file, 128);
      setTeam((list) => list.map((m) => (m.id === memberId ? { ...m, avatar_url: dataUrl } : m)));
      updateProfile(memberId, { avatar_url: dataUrl }, "профилна снимка");
    } catch (e) {
      notifyError("Снимката не се качи: " + (e as Error).message);
    }
  }, [updateProfile, notifyError]);

  const removeMemberAvatar = useCallback((memberId: string) => {
    setTeam((list) => list.map((m) => (m.id === memberId ? { ...m, avatar_url: undefined } : m)));
    updateProfile(memberId, { avatar_url: null }, "премахване на снимка");
  }, [updateProfile]);

  // Смяна на парола: първо проверява текущата (someone-at-your-desk защита),
  // после я обновява през Supabase Auth. Връща текст на грешка или null.
  const changePassword = useCallback(async (current: string, next: string): Promise<string | null> => {
    const client = sb();
    if (!client) return "Няма връзка със сървъра.";
    const { data: u } = await client.auth.getUser();
    const email = u.user?.email;
    if (!email) return "Няма активна сесия — влез отново.";
    const { error: verifyErr } = await client.auth.signInWithPassword({ email, password: current });
    if (verifyErr) return "Текущата парола е грешна.";
    const { error } = await client.auth.updateUser({ password: next });
    if (error) return error.message;
    return null;
  }, []);

  // Одобрява чакаща регистрация: маркира профила и чак тогава изпраща
  // валидиращия имейл (resend на signup потвърждението).
  const approveMember = useCallback(async (memberId: string) => {
    const m = team.find((x) => x.id === memberId);
    if (!m) return;
    setTeam((list) => list.map((x) => (x.id === memberId ? { ...x, approved: true } : x)));
    updateProfile(memberId, { approved: true }, "одобрение на акаунт");
    if (m.email) {
      const { error } = await sb()!.auth.resend({ type: "signup", email: m.email });
      if (error) notifyError("Акаунтът е одобрен, но валидиращият имейл не тръгна: " + error.message);
    }
    logActivity(`одобри акаунта на ${m.name}`, "admin");
  }, [team, updateProfile, notifyError, logActivity]);

  // Изтрива акаунта на потребител (auth + профил) — SECURITY DEFINER функция,
  // която пуска само админ и никога самия него (миграция 0029).
  const deleteMember = useCallback((memberId: string) => {
    const name = team.find((m) => m.id === memberId)?.name || memberId;
    sb()?.rpc("admin_delete_user", { p_user_id: memberId }).then(({ data, error }) => {
      const err = error?.message || (data && !data.ok ? String(data.error) : "");
      if (err) {
        console.error("[BrandMotion] deleteMember failed:", err);
        notifyError(`Акаунтът не се изтри: ${err === "not_admin" ? "само админ може" : err === "self" ? "не можеш да изтриеш себе си" : err}`);
        return;
      }
      setTeam((list) => list.filter((m) => m.id !== memberId));
      logActivity(`изтри акаунта на ${name}`, "admin");
    });
  }, [team, notifyError, logActivity]);

  // The clients THIS user is allowed to see — drives every client dropdown and
  // the calendar/production/ideas filtering.
  const me = team.find((m) => m.initials === currentUser.initials);
  // Архивираните не се предлагат за избор никъде (падащи менюта, бордове).
  // Анализите четат `clients` направо, за да не изчезне миналият им приход.
  const visibleClients = visibleClientsFor(currentUser.level, me?.client_ids, activeClients(clients));

  const updateContentItem = useCallback((id: string, f: ContentItemForm) => {
    const date = f.date || null;
    const prev = contentItems.find((c) => c.id === id);
    // Първото минаване през "публикувано" печата published_at — по него бордът
    // архивира картата след BOARD_RETENTION_DAYS.
    const publishedAt = f.published ? (prev?.published ? prev.published_at ?? null : new Date().toISOString()) : null;
    const patch = { date, publish_time: f.publish_time || null, type: f.type, title: f.title, notes: f.notes, script: f.script, hook: f.hook, hook_type: f.hook_type, cta: f.cta, caption: f.caption, footage_url: f.footage_url || "", thumbnail_url: f.thumbnail_url || "", final_url: f.final_url || "", published: f.published, published_at: publishedAt };
    setContentItems((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    // Смяна на месеца на пакета (само за видеа): намираме/отваряме цикъла.
    const curMonth = cycles.find((c) => c.id === prev?.cycle_id)?.month || "";
    const moveMonth = f.type !== "post" && !!f.cycle_month && f.cycle_month !== curMonth;
    (async () => {
      const client = sb();
      if (!client) return;
      const cycle_id = moveMonth && prev ? await resolveCycle(prev.client, f.cycle_month) : null;
      const payload: typeof patch & { cycle_id?: string; cycle_manual?: boolean } = cycle_id ? { ...patch, cycle_id, cycle_manual: true } : patch;
      const { data, error } = await client.from("content_items").update(payload).eq("id", id).select("id, cycle_id, delivered_at").single();
      if (error) { console.error("[BrandMotion] updateContentItem failed:", error); notifyError(`Промяната по видеото не се запази: ${error.message || "неизвестна грешка"}`); return; }
      if (data) setContentItems((list) => list.map((c) => (c.id === data.id ? { ...c, cycle_id: data.cycle_id, delivered_at: data.delivered_at } : c)));
    })();
    setModal(null);
  }, [contentItems, cycles, resolveCycle, notifyError]);

  // SIMULATED connect/disconnect until real OAuth is wired (see /api/oauth).
  const setClientConnection = useCallback((clientId: string, provider: ChannelProvider, connected: boolean) => {
    const label = connected ? "Демо акаунт" : "";
    setClientConnections((list) => {
      const exists = list.some((x) => x.client_id === clientId && x.provider === provider);
      return exists
        ? list.map((x) => (x.client_id === clientId && x.provider === provider ? { ...x, connected, account_label: label } : x))
        : [...list, { client_id: clientId, provider, connected, account_label: label }];
    });
    sb()?.from("client_connections").upsert({ client_id: clientId, provider, connected, account_label: label, updated_at: new Date().toISOString() }).then(({ error }) => error && console.error("[BrandMotion] setClientConnection failed:", error));
  }, []);

  const scheduleContent = useCallback((id: string, date: string | null) => {
    setContentItems((list) => list.map((c) => (c.id === id ? { ...c, date } : c)));
    sb()?.from("content_items").update({ date }).eq("id", id).then(({ error }) => error && console.error("[BrandMotion] scheduleContent failed:", error));
  }, []);

  // Изтриването на видео маха и стъпка-задачите му. Без това те оставаха като
  // призраци по бордовете (tasks.content_item_id няма foreign key) и продължаваха
  // да начисляват пари за видео, което вече не съществува.
  const deleteContentItem = useCallback((id: string) => {
    setContentItems((list) => list.filter((c) => c.id !== id));
    setTasks((list) => list.filter((t) => t.content_item_id !== id));
    sb()?.from("tasks").delete().eq("content_item_id", id).then(({ error }) => {
      if (error) { console.error("[BrandMotion] deleteContentItem tasks failed:", error); notifyError("Задачите на видеото не се изтриха: " + error.message); }
    });
    sb()?.from("content_items").delete().eq("id", id).then(({ error }) => error && console.error("[BrandMotion] deleteContentItem failed:", error));
    setModal(null);
  }, [notifyError]);

  const signOut = useCallback(async () => {
    if (supabaseConfigured) { try { await createClient().auth.signOut(); } catch (e) { console.error(e); } }
    window.location.href = "/login";
  }, []);

  // ---- Clients ----
  // Cyrillic names transliterate before slugging — otherwise „Евро Програми“
  // and every other кирилско име collapse to the same id ("client") and the
  // second insert dies on the duplicate primary key.
  const translit = (s: string) => {
    const map: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sht", ъ: "a", ь: "y", ю: "yu", я: "ya" };
    return s.toLowerCase().replace(/[а-яё]/g, (ch) => map[ch] ?? "");
  };
  const addClient = useCallback((f: ClientForm) => {
    const base = translit(f.name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "client-" + (Date.now() % 100000);
    setClients((list) => {
      const id = list.some((c) => c.id === base) ? base + "-" + (Date.now() % 10000) : base;
      const row = { id, name: f.name, initials: initialsFrom(f.name), industry: f.industry, status: f.status, mrr: f.mrr, owner: f.owner, health: f.health, note: f.note, editor: f.editor, analysis_status: f.analysis_status, analysis_notes: f.analysis_notes, brand_voice: f.brand_voice, target_audience: f.target_audience, brand_assets_url: f.brand_assets_url, videos_per_month: f.videos_per_month || null, payment_terms_days: f.payment_terms_days, billing_email: f.billing_email };
      sb()?.from("clients").insert(row).then(({ error }) => {
        if (error) {
          console.error("[BrandMotion] addClient failed:", error.message || error);
          notifyError(`Клиентът не се запази: ${error.message || "неизвестна грешка"}`);
          setClients((cur) => cur.filter((c) => c.id !== id));
        }
      });
      return [...list, row as Client];
    });
    logActivity(`добави клиент ${f.name}`, "admin");
    setModal(null);
  }, [logActivity, notifyError]);

  // ---- CRM v2: бърз клиент + гъвкав пакет ----
  const writePackageHistory = useCallback((clientId: string, pkg: ClientPackage) => {
    const row = { client_id: clientId, valid_from: ymNow(), videos_per_month: pkg.videos_per_month, price: pkg.price, platforms: pkg.platforms, services: pkg.services };
    sb()?.from("client_package_history").upsert(row, { onConflict: "client_id,valid_from" }).then(({ error }) => error && console.error("[BrandMotion] package history failed:", error));
  }, []);

  const createClientQuick = useCallback(async (f: QuickClientForm): Promise<string | null> => {
    const base = translit(f.name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "client-" + (Date.now() % 100000);
    const id = clients.some((c) => c.id === base) ? base + "-" + (Date.now() % 10000) : base;
    const row = {
      id, name: f.name.trim(), initials: initialsFrom(f.name), industry: f.industry.trim(), status: "Onboarding" as const,
      mrr: Math.round(f.price || 0), owner: f.owner || currentUser.initials, health: "good" as const, note: f.note || "",
      editor: f.editor || "", analysis_status: "not_started" as const, analysis_notes: "", brand_voice: "", target_audience: "", brand_assets_url: "",
      videos_per_month: f.videos_per_month || null, platforms: f.platforms, services: f.services,
      contract_months: f.contract_months || null, contract_start: f.contract_start || todayISO(),
      payment_terms_days: f.payment_terms_days ?? 7, billing_email: f.billing_email || null, website: f.website || null,
      onboarding: f.onboarding || {},
    };
    const client = sb();
    if (client) {
      const { error } = await client.from("clients").insert(row);
      if (error) { notifyError(`Клиентът не се запази: ${error.message || "неизвестна грешка"}`); return null; }
    }
    setClients((list) => [...list, row as Client]);
    writePackageHistory(id, { videos_per_month: f.videos_per_month || null, price: f.price || 0, platforms: f.platforms, services: f.services });
    // Тригерът bm_client_quota_sync създава цикъла за текущия месец с целта от пакета.
    if (f.videos_per_month) setCycles((list) => [{ id: `cy-${ymNow()}-${id}`, client: id, month: ymNow(), target_count: f.videos_per_month!, phase: "ideas" }, ...list]);
    logActivity(`добави клиент ${row.name} · ${f.videos_per_month || "?"} видеа/мес`, "admin");
    return id;
  }, [clients, currentUser.initials, logActivity, notifyError, writePackageHistory]);

  const saveClientPackage = useCallback((clientId: string, pkg: ClientPackage) => {
    const patch: Partial<Client> = { videos_per_month: pkg.videos_per_month, mrr: Math.round(pkg.price || 0), platforms: pkg.platforms, services: pkg.services };
    if (pkg.contract_months !== undefined) patch.contract_months = pkg.contract_months;
    setClients((list) => list.map((c) => (c.id === clientId ? { ...c, ...patch } : c)));
    if (pkg.videos_per_month) {
      const ym = ymNow();
      setCycles((list) => list.some((x) => x.client === clientId && x.month === ym)
        ? list.map((x) => (x.client === clientId && x.month === ym ? { ...x, target_count: pkg.videos_per_month! } : x))
        : [{ id: `cy-${ym}-${clientId}`, client: clientId, month: ym, target_count: pkg.videos_per_month!, phase: "ideas" }, ...list]);
    }
    sb()?.from("clients").update(patch).eq("id", clientId).then(({ error }) => {
      if (error) notifyError(`Пакетът не се запази: ${error.message || "неизвестна грешка"}`);
    });
    writePackageHistory(clientId, pkg);
    logActivity(`смени пакета на ${clients.find((c) => c.id === clientId)?.name || clientId}: ${pkg.videos_per_month || "?"} видеа/мес`, "admin");
  }, [clients, logActivity, notifyError, writePackageHistory]);

  const setClientStatus = useCallback((clientId: string, status: Client["status"]) => {
    const churned_at = status === "Churned" ? new Date().toISOString() : null;
    setClients((list) => list.map((c) => (c.id === clientId ? { ...c, status, churned_at } : c)));
    sb()?.from("clients").update({ status, churned_at }).eq("id", clientId).then(({ error }) => error && notifyError(`Статусът не се запази: ${error.message}`));
  }, [notifyError]);

  // Постоянен ↔ проектен клиент (0065). Проектният остава с историята си, но
  // излиза от месечните сметки, пакета и напомнянията.
  const setClientEngagement = useCallback((clientId: string, engagement: "retainer" | "project") => {
    const c = clients.find((x) => x.id === clientId);
    setClients((list) => list.map((x) => (x.id === clientId ? { ...x, engagement } : x)));
    sb()?.from("clients").update({ engagement }).eq("id", clientId).then(({ error }) => {
      if (error) { notifyError(`Промяната не се запази: ${error.message}`); setClients((list) => list.map((x) => (x.id === clientId ? { ...x, engagement: c?.engagement } : x))); }
    });
    logActivity(`${engagement === "project" ? "премести в проектни" : "върна като постоянен"} клиент ${c?.name || clientId}`, "admin");
  }, [clients, logActivity, notifyError]);

  const setOnboardingCheck = useCallback((clientId: string, key: string, done: boolean) => {
    const cur = clients.find((c) => c.id === clientId)?.onboarding || {};
    const next = { ...cur, [key]: done };
    setClients((list) => list.map((c) => (c.id === clientId ? { ...c, onboarding: next } : c)));
    sb()?.from("clients").update({ onboarding: next }).eq("id", clientId).then(({ error }) => error && notifyError(`Чеклистът не се запази: ${error.message}`));
  }, [clients, notifyError]);

  // Пуска агента Strategist през Telegram бота: нов ред в client_pipeline със
  // статус strategy_requested (тригерът уведомява бота, ботът пуска агента).
  const startStrategy = useCallback(async (clientId: string) => {
    const c = clients.find((x) => x.id === clientId);
    const client = sb();
    if (!c || !client) return false;
    const brief = [`Клиент с подписан договор: ${c.name} (${c.industry}).`, c.website ? `Сайт/профил: ${c.website}` : "", c.videos_per_month ? `Пакет: ${c.videos_per_month} видеа/мес, ${c.mrr} €/мес.` : "", c.note || ""].filter(Boolean).join("\n");
    const { data, error } = await client.from("client_pipeline").insert({ name: c.name, client_id: c.id, brief, status: "strategy_requested" }).select("id, client_id, name, status, updated_at").single();
    if (error) { notifyError(`Стратегията не тръгна: ${error.message}`); return false; }
    setPipeline((list) => [data as PipelineRow, ...list]);
    logActivity(`пусна стратегия за ${c.name}`, "admin");
    return true;
  }, [clients, logActivity, notifyError]);

  const updateClient = useCallback((id: string, f: ClientForm) => {
    // „Напуснал" печата дата на напускане (за задържане/churn); връщане към
    // активен статус я изчиства. Пази съществуващата дата при повторно записване.
    const prev = clients.find((c) => c.id === id);
    const churned_at = f.status === "Churned" ? (prev?.churned_at || new Date().toISOString()) : null;
    const patch = { name: f.name, initials: initialsFrom(f.name), industry: f.industry, status: f.status, mrr: f.mrr, owner: f.owner, health: f.health, note: f.note, editor: f.editor, analysis_status: f.analysis_status, analysis_notes: f.analysis_notes, brand_voice: f.brand_voice, target_audience: f.target_audience, brand_assets_url: f.brand_assets_url, churned_at, videos_per_month: f.videos_per_month || null, payment_terms_days: f.payment_terms_days, billing_email: f.billing_email };
    setClients((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    sb()?.from("clients").update(patch).eq("id", id).then(({ error }) => {
      if (error) { console.error("[BrandMotion] updateClient failed:", error.message || error); notifyError(`Промяната по клиента не се запази: ${error.message || "неизвестна грешка"}`); }
    });
    logActivity(`обнови клиент ${f.name}`, "admin");
    setModal(null);
  }, [clients, logActivity, notifyError]);

  // АРХИВИРА, не трие (0048). Триенето каскадно отнасяше фактурите — платена
  // фактура е исторически факт и не бива да изчезва, защото клиентът си е тръгнал.
  const deleteClient = useCallback((id: string) => {
    const name = clients.find((c) => c.id === id)?.name || id;
    const now = new Date().toISOString();
    setClients((list) => list.map((c) => (c.id === id ? { ...c, archived_at: now } : c)));
    sb()?.rpc("bm_archive_client", { p_client: id, p_archived: true }).then(({ error }) => {
      if (error) {
        console.error("[BrandMotion] archiveClient failed:", error);
        notifyError(`Клиентът не се архивира: ${error.message || "неизвестна грешка"}`);
        setClients((list) => list.map((c) => (c.id === id ? { ...c, archived_at: null } : c)));
      }
    });
    logActivity(`архивира клиент ${name}`, "admin");
    setModal(null);
  }, [clients, logActivity, notifyError]);

  const restoreClient = useCallback((id: string) => {
    const name = clients.find((c) => c.id === id)?.name || id;
    setClients((list) => list.map((c) => (c.id === id ? { ...c, archived_at: null } : c)));
    sb()?.rpc("bm_archive_client", { p_client: id, p_archived: false }).then(({ error }) => {
      if (error) { console.error("[BrandMotion] restoreClient failed:", error); notifyError(`Клиентът не се върна: ${error.message}`); }
    });
    logActivity(`върна клиент ${name} от архива`, "admin");
  }, [clients, logActivity, notifyError]);

  // ---- Invoices ----
  const addInvoice = useCallback((f: InvoiceForm) => {
    const amount = Math.round((f.amount || 0) * 100) / 100; // до стотинки, без float артефакти
    setInvoices((list) => {
      // ID = най-голям съществуващ номер + 1 (не по брой — иначе след триене на
      // фактура следващото добавяне регенерира зает ID и удря duplicate key 409).
      const maxNum = list.reduce((mx, iv) => {
        const n = parseInt(String(iv.id).replace(/\D/g, ""), 10);
        return Number.isNaN(n) ? mx : Math.max(mx, n);
      }, 1051);
      const id = "INV-" + (maxNum + 1);
      // Реални дати: issued = кога е издадена, paid_at = кога са влезли парите
      // (по нея карат месечните сметки). Празно paid_at за неплатена фактура.
      const issued = f.issued || todayISO();
      const paid_at = f.status === "paid" ? (f.paid_at || todayISO()) : null;
      // period = ЗА кой месец е плащането (не кога е дошло) — по него е „По месеци“.
      const period = f.period || issued.slice(0, 7);
      const due_date = f.due_date || addDaysISO(issued, clients.find((c) => c.id === f.client)?.payment_terms_days ?? 7);
      const row = { id, client_id: f.client, amount, status: f.status, issued, due: f.due || "—", due_date, paid_at, period };
      sb()?.from("invoices").insert(row).then(({ error }) => { if (error) { console.error("[BrandMotion] addInvoice failed:", error); notifyError("Фактурата не се запази: " + error.message); } });
      return [{ id, client: f.client, amount, status: f.status, issued, due: f.due || "—", due_date, paid_at, period }, ...list];
    });
    logActivity(`създаде фактура за ${clients.find((c) => c.id === f.client)?.name || f.client}`, "admin");
    setModal(null);
  }, [clients, logActivity, notifyError]);

  const updateInvoice = useCallback((id: string, f: InvoiceForm) => {
    const amount = Math.round((f.amount || 0) * 100) / 100;
    const issued = f.issued || todayISO();
    const paid_at = f.status === "paid" ? (f.paid_at || todayISO()) : null;
    const period = f.period || issued.slice(0, 7);
    const due_date = f.due_date || addDaysISO(issued, clients.find((c) => c.id === f.client)?.payment_terms_days ?? 7);
    const patch = { client_id: f.client, amount, status: f.status, issued, due: f.due || "—", due_date, paid_at, period };
    setInvoices((list) => list.map((iv) => (iv.id === id ? { ...iv, client: f.client, amount, status: f.status, issued, due: f.due || "—", due_date, paid_at, period } : iv)));
    sb()?.from("invoices").update(patch).eq("id", id).then(({ error }) => error && console.error("[BrandMotion] updateInvoice failed:", error));
    logActivity(`обнови фактура ${id}`, "admin");
    setModal(null);
  }, [clients, logActivity]);

  const deleteInvoice = useCallback((id: string) => {
    setInvoices((list) => list.filter((iv) => iv.id !== id));
    sb()?.from("invoices").delete().eq("id", id).then(({ error }) => error && console.error("[BrandMotion] deleteInvoice failed:", error));
    logActivity(`изтри фактура ${id}`, "admin");
    setModal(null);
  }, [logActivity]);

  const markPaid = useCallback((id: string) => {
    // Денят на маркиране е денят на събиране — оттук идват месечните суми.
    const paid_at = todayISO();
    setInvoices((list) => list.map((iv) => (iv.id === id ? { ...iv, status: "paid", paid_at } : iv)));
    sb()?.from("invoices").update({ status: "paid", paid_at }).eq("id", id).then(({ error }) => error && console.error("[BrandMotion] markPaid failed:", error));
    logActivity(`отбеляза ${id} като платена`, "admin");
  }, [logActivity]);

  // Корекция на очакваното от клиент за конкретен месец; null връща таксата.
  const setMonthTarget = useCallback((clientId: string, month: string, amount: number | null, note = "") => {
    if (amount === null) {
      setMonthTargets((list) => list.filter((t) => !(t.client_id === clientId && t.month === month)));
      sb()?.from("client_month_targets").delete().eq("client_id", clientId).eq("month", month).then(({ error }) => { if (error) notifyError("Корекцията не се изтри: " + error.message); });
      return;
    }
    const row: MonthTarget = { client_id: clientId, month, amount: Math.max(0, Math.round(amount * 100) / 100), note: note.trim() };
    setMonthTargets((list) => [...list.filter((t) => !(t.client_id === clientId && t.month === month)), row]);
    sb()?.from("client_month_targets").upsert({ ...row, updated_at: new Date().toISOString() }).then(({ error }) => { if (error) notifyError("Корекцията не се запази: " + error.message); });
  }, [notifyError]);

  // ---- Tasks ----
  // Admin-created tasks are private (admin + assignee) unless "видима за целия
  // екип" is checked; everyone else's tasks stay team-visible as before.
  const addTask = useCallback((f: TaskForm) => {
    const assignee = (currentUser.isAdmin || currentUser.level === "manager") && f.assignee ? f.assignee : currentUser.initials;
    const visibility = currentUser.isAdmin && !f.team_visible ? ("private" as const) : ("team" as const);
    const row = { id: "t-" + Date.now(), title: f.title, client_id: f.client, status: "todo" as TaskStatus, priority: f.priority, assignee, due: f.due || "Soon", progress: 0, estimate_hours: f.estimate_hours || 0, visibility };
    const { client_id: rowClient, ...rest } = row;
    setTasks((list) => [...list, { ...rest, client: rowClient, pay_amount: 0, paid: false, paid_at: null }]);
    sb()?.from("tasks").insert(row).then(({ error }) => {
      if (error) { console.error("[BrandMotion] addTask failed:", error); notifyError("Задачата не се запази и няма да стигне до изпълнителя: " + error.message); }
    });
    if (assignee !== currentUser.initials) notify(assignee, `Нова задача за теб: „${f.title}“`, { entity_type: "task", entity_id: row.id });
    logActivity(`създаде задача „${f.title}“`);
    setModal(null);
  }, [currentUser.initials, currentUser.isAdmin, currentUser.level, notify, notifyError, logActivity]);

  const updateTask = useCallback((id: string, f: TaskForm) => {
    const prev = tasks.find((t) => t.id === id);
    const canAssign = currentUser.isAdmin || currentUser.level === "manager";
    const assignee = canAssign && f.assignee ? f.assignee : prev?.assignee || currentUser.initials;
    const visibility = currentUser.isAdmin ? (f.team_visible ? ("team" as const) : ("private" as const)) : prev?.visibility || "team";
    const patch = { title: f.title, client_id: f.client, priority: f.priority, due: f.due || "Soon", estimate_hours: f.estimate_hours || 0, assignee, visibility };
    setTasks((list) => list.map((t) => (t.id === id ? { ...t, title: f.title, client: f.client, priority: f.priority, due: f.due || "Soon", estimate_hours: f.estimate_hours || 0, assignee, visibility } : t)));
    sb()?.from("tasks").update(patch).eq("id", id).then(({ error }) => {
      if (error) { console.error("[BrandMotion] updateTask failed:", error); notifyError("Промяната по задачата не се запази: " + error.message); }
    });
    if (prev && assignee !== prev.assignee && assignee !== currentUser.initials) notify(assignee, `Задача „${f.title}“ е прехвърлена на теб`, { entity_type: "task", entity_id: id });
    logActivity(`обнови задача „${f.title}“`);
    setModal(null);
  }, [tasks, currentUser.initials, currentUser.isAdmin, currentUser.level, notify, notifyError, logActivity]);

  const deleteTask = useCallback((id: string) => {
    const title = tasks.find((t) => t.id === id)?.title || id;
    setTasks((list) => list.filter((t) => t.id !== id));
    sb()?.from("tasks").delete().eq("id", id).then(({ error }) => error && console.error("[BrandMotion] deleteTask failed:", error));
    logActivity(`изтри задача „${title}“`);
    setModal(null);
  }, [tasks, logActivity]);

  // Completing a production task (done column / toggle) closes its stage too —
  // setStageStatus then auto-advances the video and opens the next worker's
  // task. justCompletedTaskId keeps this task out of syncStageTask's "reuse"
  // path, so the worker's done card survives and the next stage gets a fresh one.
  const completeStageFor = useCallback((t: Task | undefined) => {
    if (t && t.status !== "done" && t.content_item_id && t.stage_key) {
      justCompletedTaskId.current = t.id;
      setStageStatus(t.content_item_id, t.stage_key, "done");
    }
  }, [setStageStatus]);

  const moveTask = useCallback((id: string, status: TaskStatus) => {
    const cur = tasks.find((t) => t.id === id);
    const patch = status === "done" ? { status, done_at: new Date().toISOString() } : { status, done_at: null };
    setTasks((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    sb()?.from("tasks").update(patch).eq("id", id).then(({ error }) => {
      if (error) { console.error("[BrandMotion] moveTask failed:", error); notifyError("Смяната на статуса не се запази: " + error.message); }
    });
    if (status === "done") completeStageFor(cur);
  }, [tasks, completeStageFor, notifyError]);

  const toggleDone = useCallback((id: string) => {
    // Compute from state, not inside the updater — React may defer updaters, so
    // `next` would still be null when the DB write below fires.
    const cur = tasks.find((t) => t.id === id);
    if (!cur) return;
    const next = cur.status === "done"
      ? { status: "todo" as TaskStatus, progress: Math.min(cur.progress, 90), done_at: null }
      : { status: "done" as TaskStatus, progress: 100, done_at: new Date().toISOString() };
    setTasks((list) => list.map((t) => (t.id === id ? { ...t, ...next } : t)));
    sb()?.from("tasks").update(next).eq("id", id).then(({ error }) => {
      if (error) { console.error("[BrandMotion] toggleDone failed:", error); notifyError("Смяната на статуса не се запази: " + error.message); }
    });
    if (next.status === "done") completeStageFor(cur);
  }, [tasks, completeStageFor, notifyError]);

  // ⚠️ НАСЛЕДЕНО (до 0046). Плащането вече минава през `payVideos`/`payAllFor`
  // и таблицата payouts. Тези две остават само заради стари task_pay данни.
  // Settle a worker's dues: mark every DONE unpaid task of theirs as paid and
  // tell them. The per-task paid flag keeps history (what was paid when).
  const markWorkerPaid = useCallback((initials: string) => {
    const now = new Date().toISOString();
    // Compute from state, not inside the updater (see toggleDone) — this is why
    // "Платено" used to revert: `ids` was empty when the DB write was skipped.
    const due = tasks.filter((t) => t.assignee === initials && t.status === "done" && !t.paid);
    if (!due.length) return;
    const ids = due.map((t) => t.id);
    const total = due.reduce((a, t) => a + (t.pay_amount || 0), 0);
    setTasks((list) => list.map((t) => (ids.includes(t.id) ? { ...t, paid: true, paid_at: now } : t)));
    // Плащането живее в приватната task_pay (не в tasks).
    sb()?.from("task_pay").update({ paid: true, paid_at: now }).in("task_id", ids).then(({ error }) => {
      if (error) { console.error("[BrandMotion] markWorkerPaid failed:", error); notifyError("„Платено“ не се запази: " + error.message); }
    });
    notify(initials, `Плащане към теб е отбелязано: €${Math.round(total).toLocaleString("bg-BG")} за ${ids.length} задачи`, { entity_type: "pay", entity_id: initials });
    logActivity(`отбеляза плащане €${Math.round(total).toLocaleString("bg-BG")} към ${initials}`, "admin");
  }, [tasks, notify, notifyError, logActivity]);

  // Ръчна корекция на сумата за конкретна задача (само админ; редактира се от
  // таба Възнаграждения). Пише в приватната task_pay.
  const setTaskPay = useCallback((taskId: string, amount: number) => {
    const amt = Math.round((amount || 0) * 100) / 100;
    setTasks((list) => list.map((t) => (t.id === taskId ? { ...t, pay_amount: amt } : t)));
    sb()?.from("task_pay").upsert({ task_id: taskId, amount: amt }, { onConflict: "task_id" }).then(({ error }) => {
      if (error) { console.error("[BrandMotion] setTaskPay failed:", error); notifyError("Сумата не се запази: " + error.message); }
    });
  }, [notifyError]);

  // Дефолтна ставка на работник (worker_rates). Само админ. Отразява се на новите
  // стъпка-задачи през тригера; съществуващите неплатени се пренастройват при
  // следваща смяна на изпълнител.
  const setMemberRate = useCallback((profileId: string, rate: number) => {
    const r = Math.round((rate || 0) * 100) / 100;
    setTeam((list) => list.map((m) => (m.id === profileId ? { ...m, pay_rate: r } : m)));
    sb()?.from("worker_rates").upsert({ profile_id: profileId, rate: r }, { onConflict: "profile_id" }).then(({ error }) => {
      if (error) { console.error("[BrandMotion] setMemberRate failed:", error); notifyError("Ставката не се запази: " + error.message); }
    });
  }, [notifyError]);

  // ==========================================================================
  // ПЛАЩАНЕ ПО ВИДЕО (0046)
  // Сметките живеят в базата (тригер + RPC), защото са пари: клиентът само
  // праща намерение и препрочита резултата. Локалният ъпдейт е оптимистичен —
  // realtime каналът така или иначе донася истината след миг.
  // ==========================================================================

  const refetchPay = useCallback(async () => {
    const client = sb();
    if (!client) return;
    const [ve, pp, wo, wpk] = await Promise.all([
      client.from("v_earning_full").select("*"),
      client.from("v_package_progress").select("*"),
      client.from("v_worker_owed").select("*").order("owed", { ascending: false }),
      client.from("worker_packages").select("*"),
    ]);
    if (ve.data) setVideoEarnings(ve.data as VideoEarning[]);
    if (pp.data) setPackageProgress(pp.data as PackageProgress[]);
    if (wo.data) setWorkerOwed(wo.data as WorkerOwed[]);
    if (wpk.data) setWorkerPackages(wpk.data as WorkerPackage[]);
  }, []);

  // Live пари по видео. ВАЖНО: payload-ът носи СУРОВИЯ ред от video_earnings,
  // а екранът работи с обогатения от v_earning_full (title, role_label,
  // client_name, payable, timeline). Залепването на суровия ред изтриваше тези
  // полета и редът се показваше без заглавие, с „editor" вместо роля.
  // Затова тук само отбелязваме, че нещо се е променило, и презареждаме изгледите.
  // `payouts` е обикновена таблица без изглед — там суровият ред е верен.
  useEffect(() => {
    if (!supabaseConfigured || !rtToken) return;
    const client = createClient();
    client.realtime.setAuth(rtToken);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefetch = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void refetchPay(); }, 250);  // сливаме поредица от промени
    };
    const ch = client
      .channel("video-pay-sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "video_earnings" }, scheduleRefetch)
      .on("postgres_changes", { event: "*", schema: "public", table: "worker_packages" }, scheduleRefetch)
      .on("postgres_changes", { event: "*", schema: "public", table: "payouts" }, (payload) => {
        if (payload.eventType === "DELETE") {
          const oldId = (payload.old as { id?: string } | null)?.id;
          if (oldId) setPayouts((list) => list.filter((r) => r.id !== oldId));
          return;
        }
        const row = payload.new as Payout;
        setPayouts((list) => (list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [row, ...list]));
        scheduleRefetch();
      })
      .subscribe();
    return () => { if (timer) clearTimeout(timer); client.removeChannel(ch); };
  }, [rtToken, refetchPay]);

  // Обща обвивка: извикай RPC, покажи грешката на екрана, презареди.
  const payRpc = useCallback((fn: string, args: Record<string, unknown>, failMsg: string, done?: () => void) => {
    const client = sb();
    if (!client) return;
    client.rpc(fn, args).then(({ error }) => {
      if (error) { console.error(`[BrandMotion] ${fn} failed:`, error); notifyError(`${failMsg}: ${error.message}`); return; }
      done?.();
      void refetchPay();
    });
  }, [notifyError, refetchPay]);

  // Ръчна сума на конкретно видео. Заключва се — тарифата вече не я пипа.
  const setVideoPrice = useCallback((earningId: number, price: number) => {
    const p = Math.round((price || 0) * 100) / 100;
    setVideoEarnings((list) => list.map((e) => (e.id === earningId ? { ...e, price: p, price_locked: true } : e)));
    sb()?.rpc("bm_set_video_price", { p_earning: earningId, p_price: p }).then(({ error }) => {
      if (error) { console.error("[BrandMotion] setVideoPrice failed:", error); notifyError("Сумата не се запази: " + error.message); }
    });
  }, [notifyError]);

  // Смяна на тарифа = НОВ ред в video_rates. Вече заработените си пазят цената.
  const setVideoRate = useCallback((profileId: string, price: number, roleKey?: string | null, clientId?: string | null) => {
    const p = Math.round((price || 0) * 100) / 100;
    sb()?.rpc("bm_set_rate", { p_profile: profileId, p_price: p, p_role: roleKey ?? null, p_client: clientId ?? null })
      .then(({ error }) => {
        if (error) { console.error("[BrandMotion] setVideoRate failed:", error); notifyError("Тарифата не се запази: " + error.message); return; }
        setVideoEarnings((list) => list.map((e) =>
          e.profile_id === profileId && !e.payout_id && !e.price_locked
            && (!roleKey || e.role_key === roleKey) && (!clientId || e.client_id === clientId)
            ? { ...e, price: p } : e));
      });
    logActivity(`смени тарифа на €${p}`, "admin");
  }, [notifyError, logActivity]);

  // Плащане на ИЗБРАНИ видеа и/или пакети → един ред в payouts.
  const payVideos = useCallback((profileId: string, earningIds: number[], packageIds: number[], method?: string, reference?: string) => {
    const person = team.find((m) => m.id === profileId);
    const total = videoEarnings.filter((e) => earningIds.includes(e.id)).reduce((a, e) => a + (e.price || 0), 0)
      + workerPackages.filter((w) => packageIds.includes(w.id)).reduce((a, w) => a + (w.total_price || 0), 0);
    if (total <= 0) return;
    sb()?.rpc("bm_pay_videos", {
      p_profile: profileId, p_earnings: earningIds, p_packages: packageIds,
      p_method: method ?? null, p_reference: reference ?? null, p_note: null,
    }).then(({ data, error }) => {
      if (error) { console.error("[BrandMotion] payVideos failed:", error); notifyError("Плащането не се запази: " + error.message); return; }
      const payoutId = data as unknown as string;
      setVideoEarnings((list) => list.map((e) => (earningIds.includes(e.id) ? { ...e, payout_id: payoutId } : e)));
      setWorkerPackages((list) => list.map((w) => (packageIds.includes(w.id) ? { ...w, payout_id: payoutId, status: "paid" as const } : w)));
      setPayouts((list) => [{ id: payoutId, profile_id: profileId, amount: total, method: method ?? null, reference: reference ?? null, paid_at: new Date().toISOString() }, ...list]);
      void refetchPay();
      if (person) {
        notify(person.initials, `Плащане към теб: €${total.toLocaleString("bg-BG")} за ${earningIds.length + packageIds.length} позиции`, { entity_type: "pay", entity_id: person.initials });
        logActivity(`плати €${total.toLocaleString("bg-BG")} на ${person.name}`, "admin");
      }
    });
  }, [team, videoEarnings, workerPackages, notify, notifyError, logActivity, refetchPay]);

  // Всичко дължимо на един човек наведнъж.
  const payAllFor = useCallback((profileId: string, method?: string, reference?: string) => {
    const ids = videoEarnings.filter((e) => e.profile_id === profileId && e.earned_at && !e.payout_id && !e.package_id).map((e) => e.id);
    const pkgs = workerPackages.filter((w) => w.profile_id === profileId && w.status === "completed" && !w.payout_id).map((w) => w.id);
    if (!ids.length && !pkgs.length) return;
    payVideos(profileId, ids, pkgs, method, reference);
  }, [videoEarnings, workerPackages, payVideos]);

  // Отмяна: плащането остава в историята като voided, сумите се връщат в дължимо.
  const undoPayout = useCallback((payoutId: string) => {
    sb()?.rpc("bm_undo_payout", { p_payout: payoutId }).then(({ error }) => {
      if (error) { console.error("[BrandMotion] undoPayout failed:", error); notifyError("Отмяната не се запази: " + error.message); return; }
      setVideoEarnings((list) => list.map((e) => (e.payout_id === payoutId ? { ...e, payout_id: null } : e)));
      setWorkerPackages((list) => list.map((w) => (w.payout_id === payoutId ? { ...w, payout_id: null, status: "completed" as const } : w)));
      setPayouts((list) => list.map((p) => (p.id === payoutId ? { ...p, voided_at: new Date().toISOString() } : p)));
      void refetchPay();
      logActivity("отмени плащане", "admin");
    });
  }, [notifyError, logActivity, refetchPay]);

  // Пакет: N видеа за X€ — поема наличните незаплатени начисления на човека.
  const createPackage = useCallback((profileId: string, target: number, total: number, label?: string,
      roleKey?: string | null, clientId?: string | null, basePrice?: number | null, bonusPerVideo?: number,
      earningIds?: number[], autoFill?: boolean) => {
    payRpc("bm_create_package", {
      p_profile: profileId, p_target: target, p_total: Math.round((total || 0) * 100) / 100,
      p_label: label ?? "", p_role: roleKey ?? null, p_client: clientId ?? null,
      p_base: basePrice ?? null, p_bonus: Math.round((bonusPerVideo || 0) * 100) / 100,
      p_earnings: earningIds ?? [], p_auto: !!autoFill,
    }, "Пакетът не се запази", () => logActivity(`създаде пакет ${target} видеа за €${total}`, "admin"));
  }, [payRpc, logActivity]);

  // Месечната сметка. Не се пази в state — дърпа се при отваряне на панела, за
  // да е винаги прясна; парите не бива да идват от кеш.
  const loadSettlement = useCallback(async (month: string | null) => {
    const client = sb();
    if (!client) return null;
    const [l, c] = await Promise.all([
      client.rpc("bm_month_settlement", { p_month: month }),
      client.rpc("bm_settlement_check", { p_month: month }),
    ]);
    if (l.error || c.error) {
      console.error("[BrandMotion] loadSettlement failed:", l.error || c.error);
      notifyError("Сметката не се зареди: " + (l.error || c.error)?.message);
      return null;
    }
    return { lines: (l.data || []) as SettlementLine[], checks: (c.data || []) as SettlementCheck[] };
  }, [notifyError]);

  // Видео влиза и излиза от пакет по всяко време, докато не е платено.
  // При излизане цената се връща към тарифата (освен ако е ръчно заключена).
  const addToPackage = useCallback((earningId: number, packageId: number) => {
    payRpc("bm_add_to_package", { p_earning: earningId, p_package: packageId }, "Видеото не влезе в пакета");
  }, [payRpc]);

  const removeFromPackage = useCallback((earningId: number) => {
    payRpc("bm_remove_from_package", { p_earning: earningId }, "Видеото не излезе от пакета");
  }, [payRpc]);

  // ==========================================================================
  // СРОКОВЕ И ПРЕМИИ (0050)
  // Всичко, което мени пари или решава премия, чака отговор от базата и
  // презарежда. Оптимистично се пипат само козметичните полета.
  // ==========================================================================
  // Работникът казва „готово“ — часовникът спира тук, колкото и да се бави прегледът.
  const submitVideo = useCallback((earningId: number) => {
    payRpc("bm_submit_video", { p_earning: earningId }, "Маркирането не се запази");
  }, [payRpc]);

  const acceptVideo = useCallback((earningId: number) => {
    const e = videoEarnings.find((x) => x.id === earningId);
    payRpc("bm_accept_video", { p_earning: earningId }, "Приемането не се запази", () => {
      if (e?.initials) notify(e.initials, `„${e.title}“ е прието`, { entity_type: "pay", entity_id: e.initials });
    });
  }, [videoEarnings, payRpc, notify]);

  const returnVideo = useCallback((earningId: number, reason: string) => {
    const e = videoEarnings.find((x) => x.id === earningId);
    payRpc("bm_return_video", { p_earning: earningId, p_reason: reason }, "Връщането не се запази", () => {
      if (e?.initials) notify(e.initials, `„${e.title}“ е върнато за преправка: ${reason}`, { entity_type: "task", entity_id: e.content_item_id || "" });
    });
  }, [videoEarnings, payRpc, notify]);

  const grantBonus = useCallback((earningId: number, reason: string) => {
    payRpc("bm_grant_bonus", { p_earning: earningId, p_reason: reason }, "Премията не се запази");
  }, [payRpc]);

  const waiveBonus = useCallback((earningId: number, reason?: string) => {
    payRpc("bm_waive_bonus", { p_earning: earningId, p_reason: reason ?? null }, "Промяната не се запази");
  }, [payRpc]);

  const setDue = useCallback((earningId: number, due: string) => {
    payRpc("bm_set_due", { p_earning: earningId, p_due: due }, "Срокът не се запази");
  }, [payRpc]);

  const setBonus = useCallback((earningId: number, amount: number) => {
    payRpc("bm_set_bonus", { p_earning: earningId, p_amount: Math.round((amount || 0) * 100) / 100 }, "Премията не се запази");
  }, [payRpc]);

  const value: Store = {
    pipeline, createClientQuick, saveClientPackage, setClientStatus, setOnboardingCheck, setClientEngagement, startStrategy, setWaiting, loadStageEvents, loadReminderLog, logReminder,
    clients, invoices, tasks, payRoles, videoEarnings, workerPackages, packageProgress, workerOwed, payouts, videoRates, activity, notifications, team, comments, leads, leadTasks, addLeadTask, toggleLeadTask, deleteLeadTask, contentItems, cycles, approvals, currentUser, loading, usingMock: !supabaseConfigured, signOut,
    requestApproval, requestBatchApproval, dismissSuggestion,
    addComment, notify, markNotificationRead, markAllNotificationsRead, registerPush, addLead, updateLead, deleteLead, moveLead, onboardLead, startCycle, advanceCycle,
    addContentItem, updateContentItem, deleteContentItem, importScripts, scheduleContent, clientConnections, setClientConnection,
    advanceStage, completeVideo, setStageAssignee, setStageStatus, saveCorrections, setCorrectionsDone, sendToClientReview, withdrawClientReview, monthTargets, setMonthTarget, updateMemberRoles, updateMemberRole, updateMemberClients, uploadMemberAvatar, removeMemberAvatar, deleteMember, approveMember, changePassword, visibleClients,
    videoMetrics, saveVideoMetrics, getPortalLink, brandProfiles, saveBrandAnswers,
    bookings, addBooking, deleteBooking, approveBooking, declineBooking, getBookingFeedUrl,
    modal, openModal: setModal, closeModal: () => setModal(null),
    addClient, updateClient, deleteClient, restoreClient,
    addInvoice, updateInvoice, deleteInvoice, markPaid,
    addTask, updateTask, deleteTask, moveTask, toggleDone, markWorkerPaid, setTaskPay, setMemberRate,
    setVideoPrice, setVideoRate, payVideos, payAllFor, undoPayout, createPackage,
    submitVideo, acceptVideo, returnVideo, grantBonus, waiveBonus, setDue, setBonus,
    addToPackage, removeFromPackage, loadSettlement,
  };

  return (
    <StoreContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div style={{ position: "fixed", bottom: 16, right: 16, zIndex: "var(--bm-z-toast)" as unknown as number, display: "flex", flexDirection: "column", gap: 8, maxWidth: 380 }}>
          {toasts.map((t) => (
            <div key={t.id} className="bm-alert bm-alert--danger" role="alert" style={{ boxShadow: "var(--bm-shadow-lg)", cursor: "pointer" }} onClick={() => setToasts((list) => list.filter((x) => x.id !== t.id))}>
              {t.msg}
            </div>
          ))}
        </div>
      )}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx;
}
