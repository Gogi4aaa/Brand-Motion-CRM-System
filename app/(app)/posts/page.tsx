"use client";

// „Публикации“ — админ панел за постовете: какво е насрочено, какво е публикувано, грешки.
// Редакция на текст / хаштагове / час / корица, отмяна и ръчно насрочване на ново видео.
// Публикуването става от meta-publish (Facebook/Instagram, Meta API) и Zernio (TikTok);
// тук само се управлява графикът. Всички операции минават през RPC с проверка is_admin().
// Стилът е в globals.css (pb-*) и ползва само дизайн-токени → тъмният режим работи сам.

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient, supabaseConfigured } from "@/lib/supabase/client";
import { Icon } from "@/components/Icon";
import { useStore } from "@/components/store";
import {
  type Post, type PostsData, type Candidate, type Channel,
  PLATFORM_LABEL, STATUS_TABS, platformState, hasProblem, isoToSofiaLocal, sofiaLocalToIso,
  countHashtags, humanError, toCoverJpeg, TZ,
} from "@/lib/posts";

const sb = () => (supabaseConfigured ? createClient() : null);
type TabKey = (typeof STATUS_TABS)[number]["key"];

// ---------------------------------------------------------------- време (София)
const dayKey = (iso: string) => isoToSofiaLocal(iso).slice(0, 10);
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("bg-BG", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("bg-BG", { timeZone: TZ, day: "2-digit", month: "2-digit" });
function dayLabel(key: string, todayKey: string): string {
  const diff = Math.round((Date.parse(key + "T12:00:00Z") - Date.parse(todayKey + "T12:00:00Z")) / 86400000);
  if (diff === 0) return "Днес";
  if (diff === 1) return "Утре";
  if (diff === -1) return "Вчера";
  return new Date(key + "T12:00:00Z").toLocaleDateString("bg-BG", { weekday: "long", day: "numeric", month: "long" });
}
function localAt(dayOffset: number, time: string, nowMs: number): string {
  const d = new Date(nowMs + dayOffset * 86400000);
  return `${isoToSofiaLocal(d.toISOString()).slice(0, 10)}T${time}`;
}

// ---------------------------------------------------------------- страница
export default function PostsPage() {
  const { currentUser } = useStore();
  const [data, setData] = useState<PostsData | null>(null);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<TabKey>("scheduled");
  const [client, setClient] = useState("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    const c = sb();
    if (!c) { setErr("Няма връзка със Supabase."); return; }
    const { data: d, error } = await c.rpc("bm_posts_list", { p_days: 120 });
    if (error) { setErr(humanError(error.message)); return; }
    setErr("");
    setData(d as PostsData);
    setNow(Date.now());
  }, []);

  useEffect(() => {
    const run = () => { void load(); };
    const first = setTimeout(run, 0);
    const t = setInterval(run, 30000); // статусите се сменят сами (cron/Zernio) — опресняваме тихо
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  const posts = useMemo(() => data?.posts ?? [], [data]);
  const clients = useMemo(() => {
    const m = new Map<string, string>();
    posts.forEach((p) => m.set(p.client_id, p.client_name || p.client_id));
    data?.candidates.forEach((c) => m.set(c.client_id, c.client_name || c.client_id));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], "bg"));
  }, [posts, data]);

  const inClient = posts.filter((p) => client === "all" || p.client_id === client);
  const current = STATUS_TABS.find((t) => t.key === tab)!;
  const list = inClient.filter(current.match).sort((a, b) => {
    const ta = Date.parse(a.scheduled_at || a.updated_at), tb = Date.parse(b.scheduled_at || b.updated_at);
    return tab === "scheduled" || tab === "waiting" ? ta - tb : tb - ta;
  });
  const todayKey = dayKey(new Date(now).toISOString());
  // групиране по ден (София)
  const groups: { key: string; items: Post[] }[] = [];
  for (const p of list) {
    const k = dayKey(p.scheduled_at || p.updated_at);
    const last = groups[groups.length - 1];
    if (last && last.key === k) last.items.push(p); else groups.push({ key: k, items: [p] });
  }

  const count = (k: TabKey) => inClient.filter(STATUS_TABS.find((t) => t.key === k)!.match).length;
  const next = inClient.filter((p) => p.status === "scheduled" && p.scheduled_at && Date.parse(p.scheduled_at) > now)
    .sort((a, b) => Date.parse(a.scheduled_at!) - Date.parse(b.scheduled_at!))[0];
  const published30 = inClient.filter((p) => p.status === "published" && p.scheduled_at && Date.parse(p.scheduled_at) > now - 30 * 86400000).length;
  const openPost = openId ? posts.find((p) => p.id === openId) || null : null;

  if (!currentUser.isAdmin) {
    return <div className="bm-card"><div className="bm-card__body bm-text-subtle">Панелът „Публикации“ е само за администратори.</div></div>;
  }

  return (
    <div className="pb-page">
      <div className="pb-head">
        <div>
          <h1>Публикации</h1>
          <p className="bm-text-muted" style={{ margin: "4px 0 0" }}>Графикът за Facebook, Instagram и TikTok — промени текст, час или корица без код.</p>
        </div>
        <div className="pb-head__actions">
          <select className="bm-select" value={client} onChange={(e) => setClient(e.target.value)} aria-label="Клиент">
            <option value="all">Всички клиенти</option>
            {clients.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <button className="bm-btn bm-btn--primary" onClick={() => setCreating(true)} disabled={!data}>
            <Icon name="plus" size={16} /> Нов пост
          </button>
        </div>
      </div>

      {data && data.meta_publish !== "on" && (
        <div className="bm-alert bm-alert--warning">Публикуването към Facebook/Instagram е спряно (главният прекъсвач е изключен). Насроченото там няма да излезе.</div>
      )}
      {err && <div className="bm-alert bm-alert--danger">{err}</div>}

      <div className="pb-stats">
        <button className="pb-stat" aria-pressed={tab === "scheduled"} onClick={() => setTab("scheduled")}>
          <span className="pb-stat__label">Насрочени</span>
          <span className="pb-stat__value">{count("scheduled")}</span>
          <span className="pb-stat__sub">{next ? `Следващ: ${dayLabel(dayKey(next.scheduled_at!), todayKey).toLowerCase()} ${hhmm(next.scheduled_at!)}` : "Нищо в графика"}</span>
        </button>
        <button className="pb-stat pb-stat--success" aria-pressed={tab === "published"} onClick={() => setTab("published")}>
          <span className="pb-stat__label">Публикувани</span>
          <span className="pb-stat__value">{published30}</span>
          <span className="pb-stat__sub">последните 30 дни</span>
        </button>
        <button className={"pb-stat" + (count("problems") ? " pb-stat--danger" : "")} aria-pressed={tab === "problems"} onClick={() => setTab("problems")}>
          <span className="pb-stat__label">Проблеми</span>
          <span className="pb-stat__value">{count("problems")}</span>
          <span className="pb-stat__sub">{count("problems") ? "Изискват внимание" : "Всичко е наред"}</span>
        </button>
        <button className="pb-stat" aria-pressed={tab === "waiting"} onClick={() => setTab("waiting")}>
          <span className="pb-stat__label">Чакат подготовка</span>
          <span className="pb-stat__value">{count("waiting")}</span>
          <span className="pb-stat__sub">без текст/корица още</span>
        </button>
      </div>

      <div className="pb-toolbar">
        <div className="pb-seg" role="tablist">
          {STATUS_TABS.map((t) => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
              {t.label} <span className="pb-seg__n">{count(t.key)}</span>
            </button>
          ))}
        </div>
        <button className="bm-btn bm-btn--ghost" onClick={load} title="Опресни"><Icon name="clock" size={16} /> Опресни</button>
      </div>

      {!data && !err && <div style={{ display: "grid", placeItems: "center", padding: 40 }}><span className="bm-spinner" style={{ color: "var(--bm-primary)" }} /></div>}

      {data && list.length === 0 && (
        <div className="pb-empty">
          <Icon name="calendar" size={28} />
          <div>{tab === "scheduled" ? "Нищо не е насрочено." : "Няма постове тук."}</div>
          {tab === "scheduled" && <button className="bm-btn bm-btn--secondary" onClick={() => setCreating(true)}><Icon name="plus" size={16} /> Насрочи пост</button>}
        </div>
      )}

      <div className="pb-list">
        {groups.map((g) => (
          <div key={g.key} className="pb-day">
            <div className="pb-day__label">{dayLabel(g.key, todayKey)}</div>
            {g.items.map((p) => <PostCard key={p.id} p={p} onOpen={() => setOpenId(p.id)} />)}
          </div>
        ))}
      </div>

      {openPost && data && (
        <PostEditor key={openPost.id} post={openPost} channels={data.channels} onClose={() => setOpenId(null)} onChanged={load} />
      )}
      {creating && data && (
        <NewPost
          candidates={data.candidates.filter((c) => client === "all" || c.client_id === client)}
          channels={data.channels}
          onClose={() => setCreating(false)}
          onCreated={async () => { setCreating(false); setTab("scheduled"); await load(); }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- малки части
function PlatIcon({ platform }: { platform: string }) {
  const t: Record<string, string> = { facebook: "f", instagram: "IG", tiktok: "TT", youtube: "YT" };
  return <span className={"pb-plat__ic pb-plat__ic--" + platform} aria-hidden="true">{t[platform] || platform.slice(0, 2).toUpperCase()}</span>;
}

function PlatformPill({ p, platform }: { p: Post; platform: string }) {
  const s = platformState(p, platform);
  const inner = (<><PlatIcon platform={platform} />{s.label}</>);
  const title = `${PLATFORM_LABEL[platform] || platform}: ${s.label}${s.note ? " — " + s.note : ""}`;
  return s.link
    ? <a className={"pb-plat pb-plat--" + s.tone} href={s.link} target="_blank" rel="noreferrer" title={title + " (отвори поста)"} onClick={(e) => e.stopPropagation()}>{inner} ↗</a>
    : <span className={"pb-plat pb-plat--" + s.tone} title={title}>{inner}</span>;
}

function Thumb({ url, className = "pb-thumb" }: { url: string | null; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img className={className} src={url} alt="" loading="lazy" /> : <div className={className}><Icon name="video" size={18} /></div>;
}

function PostCard({ p, onOpen }: { p: Post; onOpen: () => void }) {
  const when = p.scheduled_at || p.updated_at;
  const problem = hasProblem(p);
  return (
    <button className={"pb-card" + (problem ? " pb-card--problem" : "")} onClick={onOpen}>
      <div className="pb-time">
        <span className="pb-time__h">{p.scheduled_at ? hhmm(when) : "—"}</span>
        <span className="pb-time__d">{shortDate(when)}</span>
      </div>
      <Thumb url={p.cover_url} />
      <div className="pb-body">
        <div className="pb-title">{p.title || "Без заглавие"}</div>
        <div className="pb-meta">
          <span className="pb-client"><span className="pb-client__dot" />{p.client_name}</span>
          <span className="bm-show-xs-inline">· {p.scheduled_at ? `${shortDate(when)} ${hhmm(when)}` : "без час"}</span>
        </div>
        {p.caption && <div className="pb-cap">{p.caption.split("\n")[0]}</div>}
        <div className="pb-plats">
          {p.platforms.length ? p.platforms.map((pl) => <PlatformPill key={pl} p={p} platform={pl} />) : <span className="pb-plat">няма платформи</span>}
        </div>
        {p.error && p.status !== "cancelled" && <div className="pb-err">{p.error}</div>}
      </div>
      <Icon name="chevronRight" />
    </button>
  );
}

// ---------------------------------------------------------------- корица
async function uploadCover(file: File, clientId: string, itemId: string): Promise<string> {
  const c = sb();
  if (!c) throw new Error("Няма връзка със Supabase.");
  const blob = await toCoverJpeg(file);
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_") || "x";
  const path = `manual/${safe(clientId)}/${safe(itemId)}-${Date.now()}.jpg`;
  const { error } = await c.storage.from("covers").upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error(error.message);
  return c.storage.from("covers").getPublicUrl(path).data.publicUrl;
}

function PhonePreview({ cover, handle, caption, hashtags }: { cover: string | null; handle: string; caption: string; hashtags: string }) {
  return (
    <div className="pb-phone">
      <div className="pb-phone__screen">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {cover ? <img src={cover} alt="Корица" /> : <div className="pb-phone__empty">Няма корица</div>}
        {(caption || hashtags) && (
          <div className="pb-phone__shade"><strong>{handle}</strong>{caption.split("\n").slice(0, 3).join("\n")}{hashtags ? "\n" + hashtags : ""}</div>
        )}
      </div>
    </div>
  );
}

function CoverActions({ cover, video, editable, busy, onFile }: { cover: string | null; video: string | null; editable: boolean; busy: boolean; onFile: (f: File) => void }) {
  return (
    <div className="pb-preview__btns">
      {editable && (
        <label className="bm-btn bm-btn--secondary" style={{ cursor: busy ? "wait" : "pointer" }}>
          {busy ? <span className="bm-spinner" /> : <Icon name="plus" size={16} />} {busy ? "Качвам…" : "Смени корицата"}
          <input type="file" accept="image/*" style={{ display: "none" }} disabled={busy}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.currentTarget.value = ""; }} />
        </label>
      )}
      {video && <a className="bm-btn bm-btn--ghost" href={video} target="_blank" rel="noreferrer"><Icon name="video" size={16} /> Видеото</a>}
      {cover && <a className="bm-btn bm-btn--ghost" href={cover} target="_blank" rel="noreferrer">Корицата ↗</a>}
    </div>
  );
}

function CaptionFields({ caption, hashtags, setCaption, setHashtags, disabled, hasInstagram }: {
  caption: string; hashtags: string; setCaption: (v: string) => void; setHashtags: (v: string) => void; disabled?: boolean; hasInstagram: boolean;
}) {
  const tags = countHashtags(hashtags) + countHashtags(caption);
  const total = caption.length + (hashtags ? hashtags.length + 2 : 0);
  return (
    <>
      <div className="bm-field">
        <label className="bm-label">Текст</label>
        <textarea className="bm-textarea" rows={7} value={caption} onChange={(e) => setCaption(e.target.value)} disabled={disabled} />
        <div className={"pb-counter" + (total > 2200 ? " pb-counter--warn" : "")}><span>Първият ред се вижда най-много</span><span>{total} / 2200</span></div>
      </div>
      <div className="bm-field">
        <label className="bm-label">Хаштагове</label>
        <input className="bm-input" value={hashtags} onChange={(e) => setHashtags(e.target.value)} disabled={disabled} placeholder="#Peugeot2008 #AutoElite" />
        <div className={"pb-counter" + (hasInstagram && tags > 5 ? " pb-counter--warn" : "")}>
          <span>{hasInstagram && tags > 5 ? "Instagram приема до 5 — излишните отпадат там" : "Разделени с интервал"}</span><span>{tags} хаштага</span>
        </div>
      </div>
    </>
  );
}

function WhenField({ when, setWhen, disabled, nowMs, defaultTime }: { when: string; setWhen: (v: string) => void; disabled?: boolean; nowMs: number; defaultTime: string }) {
  const quick = [
    { l: `Днес ${defaultTime}`, v: localAt(0, defaultTime, nowMs) },
    { l: "Утре 11:30", v: localAt(1, "11:30", nowMs) },
    { l: `Утре ${defaultTime}`, v: localAt(1, defaultTime, nowMs) },
  ].filter((q) => Date.parse(sofiaLocalToIso(q.v)) > nowMs + 5 * 60000);
  return (
    <div className="bm-field">
      <label className="bm-label">Дата и час (София)</label>
      <input className="bm-input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} disabled={disabled} />
      {!disabled && quick.length > 0 && (
        <div className="pb-quick">{quick.map((q) => <button key={q.l} type="button" onClick={() => setWhen(q.v)}>{q.l}</button>)}</div>
      )}
    </div>
  );
}

function channelSub(c: Channel | undefined, platform: string) {
  if (!c) return "";
  const name = platform === "facebook" ? c.handle : "@" + (c.handle || "");
  return `${name || "—"} · през ${c.provider === "meta" ? "Meta" : "Zernio"}`;
}

// ---------------------------------------------------------------- редакция на пост
function PostEditor({ post, channels, onClose, onChanged }: { post: Post; channels: Channel[]; onClose: () => void; onChanged: () => Promise<void> }) {
  const [openedAt] = useState(() => Date.now());
  const editable = post.status === "scheduled" && !!post.scheduled_at && Date.parse(post.scheduled_at) > openedAt + 3 * 60000;
  const ch = channels.filter((c) => c.client_id === post.client_id);
  const [caption, setCaption] = useState(post.caption || "");
  const [hashtags, setHashtags] = useState(post.hashtags || "");
  const [when, setWhen] = useState(post.scheduled_at ? isoToSofiaLocal(post.scheduled_at) : "");
  const [cover, setCover] = useState(post.cover_url);
  const [busy, setBusy] = useState<"" | "save" | "now" | "cancel" | "cover">("");
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const dirty = caption !== (post.caption || "") || hashtags !== (post.hashtags || "") || cover !== post.cover_url ||
    (post.scheduled_at ? when !== isoToSofiaLocal(post.scheduled_at) : false);
  const handle = ch.find((c) => c.platform === "instagram")?.handle || ch.find((c) => c.platform === "tiktok")?.handle || post.client_name || "";
  const defTime = (ch.map((c) => c.default_time || "18:00").sort()[0] || "18:00").slice(0, 5);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const save = async (opts?: { now?: boolean }) => {
    const c = sb(); if (!c) return;
    setBusy(opts?.now ? "now" : "save"); setMsg(null);
    const iso = opts?.now ? new Date(Date.now() + 4 * 60000).toISOString() : sofiaLocalToIso(when);
    const { error } = await c.rpc("bm_post_save", { p_queue: post.id, p_caption: caption, p_hashtags: hashtags, p_scheduled_at: iso, p_cover_url: cover || "" });
    setBusy("");
    if (error) { setMsg({ tone: "danger", text: humanError(error.message) }); return; }
    if (opts?.now) setWhen(isoToSofiaLocal(iso));
    const tiktok = post.zernio_post_id ? " TikTok се обновява от Mac-а до минута." : "";
    setMsg({ tone: "success", text: (opts?.now ? "Излиза след ~4 минути." : "Запазено.") + tiktok });
    await onChanged();
  };
  const cancel = async () => {
    const c = sb(); if (!c) return;
    setBusy("cancel"); setMsg(null);
    const { error } = await c.rpc("bm_post_cancel", { p_queue: post.id });
    setBusy(""); setConfirmCancel(false);
    if (error) { setMsg({ tone: "danger", text: humanError(error.message) }); return; }
    setMsg({ tone: "success", text: "Отменя се — до минута излиза от графика и се връща в етап Публикуване." });
    await onChanged();
  };
  const onCover = async (f: File) => {
    setBusy("cover"); setMsg(null);
    try { setCover(await uploadCover(f, post.client_id, post.content_item_id)); }
    catch (e) { setMsg({ tone: "danger", text: "Корицата не се качи: " + (e as Error).message }); }
    setBusy("");
  };

  return (
    <div className="bm-modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bm-modal pb-modal" role="dialog" aria-modal="true">
        <div className="bm-modal__header">
          <div className="pb-modal__head">
            <Thumb url={cover} className="pb-thumb" />
            <div style={{ minWidth: 0 }}>
              <h3>{post.title}</h3>
              <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-sm)" }}>{post.client_name}</span>
            </div>
          </div>
          <button className="bm-btn bm-btn--ghost bm-btn--icon" onClick={onClose} aria-label="Затвори"><Icon name="close" /></button>
        </div>
        <div className="bm-modal__body">
          <div className="pb-editor">
            <div className="pb-preview">
              <PhonePreview cover={cover} handle={handle} caption={caption} hashtags={hashtags} />
              <CoverActions cover={cover} video={post.video_url} editable={editable} busy={busy === "cover"} onFile={onCover} />
            </div>
            <div className="pb-form">
              {!editable && post.status === "scheduled" && <div className="bm-alert bm-alert--info">Постът излиза до минути — промени вече не са възможни.</div>}
              {!editable && post.status !== "scheduled" && <div className="bm-alert bm-alert--info">Само за преглед — постът не е в графика.</div>}
              <WhenField when={when} setWhen={setWhen} disabled={!editable} nowMs={openedAt} defaultTime={defTime} />
              <div className="pb-section">
                <span className="pb-section__t">Къде излиза</span>
                {post.platforms.map((pl) => {
                  const s = platformState(post, pl);
                  return (
                    <div key={pl} className="pb-target">
                      <PlatIcon platform={pl} />
                      <div className="pb-target__main">
                        <span className="pb-target__name">{PLATFORM_LABEL[pl] || pl}</span>
                        <span className="pb-target__sub">{channelSub(ch.find((c) => c.platform === pl), pl)}{s.note ? " · " + s.note : ""}</span>
                      </div>
                      {s.link ? <a className={"pb-plat pb-plat--" + s.tone} href={s.link} target="_blank" rel="noreferrer">{s.label} ↗</a>
                        : <span className={"pb-plat pb-plat--" + s.tone}>{s.label}</span>}
                    </div>
                  );
                })}
              </div>
              <CaptionFields caption={caption} hashtags={hashtags} setCaption={setCaption} setHashtags={setHashtags}
                disabled={!editable} hasInstagram={post.platforms.includes("instagram")} />
              {post.error && post.status !== "cancelled" && <div className="bm-alert bm-alert--danger">{post.error}</div>}
              {msg && <div className={"bm-alert bm-alert--" + msg.tone}>{msg.text}</div>}
            </div>
          </div>
        </div>
        <div className="bm-modal__footer pb-footer">
          {editable && !confirmCancel && (
            <button className="bm-btn bm-btn--ghost" style={{ color: "var(--bm-danger-600)" }} onClick={() => setConfirmCancel(true)} disabled={!!busy}>Отмени поста</button>
          )}
          {editable && confirmCancel && (
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span style={{ fontSize: "var(--bm-text-sm)" }}>Да го махна от графика?</span>
              <button className="bm-btn bm-btn--danger" onClick={cancel} disabled={!!busy}>{busy === "cancel" ? "Отменям…" : "Да, отмени"}</button>
              <button className="bm-btn bm-btn--ghost" onClick={() => setConfirmCancel(false)}>Не</button>
            </div>
          )}
          <div className="pb-footer__right">
            {!editable && <button className="bm-btn bm-btn--secondary" onClick={onClose}>Затвори</button>}
            {editable && (
              <>
                <button className="bm-btn bm-btn--secondary" onClick={() => save({ now: true })} disabled={!!busy} title="Насрочва за след ~4 минути">
                  {busy === "now" ? "…" : "Публикувай сега"}
                </button>
                <button className="bm-btn bm-btn--primary" onClick={() => save()} disabled={!!busy || !dirty}>{busy === "save" ? "Запазвам…" : "Запази"}</button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- нов пост (ръчно насрочване)
function NewPost({ candidates, channels, onClose, onCreated }: {
  candidates: Candidate[]; channels: Channel[]; onClose: () => void; onCreated: () => Promise<void>;
}) {
  const [openedAt] = useState(() => Date.now());
  const [q, setQ] = useState("");
  const [item, setItem] = useState<Candidate | null>(null);
  const ch = item ? channels.filter((c) => c.client_id === item.client_id) : [];
  const [plats, setPlats] = useState<string[]>([]);
  const [caption, setCaption] = useState("");
  const [hashtags, setHashtags] = useState("");
  const [cover, setCover] = useState<string | null>(null);
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState<"" | "create" | "cover">("");
  const [msg, setMsg] = useState("");
  const defTime = (ch.map((c) => c.default_time || "18:00").sort()[0] || "18:00").slice(0, 5);
  const handle = ch.find((c) => c.platform === "instagram")?.handle || ch.find((c) => c.platform === "tiktok")?.handle || item?.client_name || "";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pick = (it: Candidate) => {
    const cc = channels.filter((c) => c.client_id === it.client_id);
    const t = (cc.map((c) => c.default_time || "18:00").sort()[0] || "18:00").slice(0, 5);
    let w = localAt(0, t, openedAt);
    if (Date.parse(sofiaLocalToIso(w)) < openedAt + 30 * 60000) w = localAt(1, t, openedAt);
    setItem(it); setPlats(cc.map((c) => c.platform)); setCaption(it.caption || ""); setHashtags(it.hashtags || "");
    setCover(it.cover_url || null); setWhen(w); setMsg("");
  };
  const onCover = async (f: File) => {
    if (!item) return;
    setBusy("cover"); setMsg("");
    try { setCover(await uploadCover(f, item.client_id, item.id)); }
    catch (e) { setMsg("Корицата не се качи: " + (e as Error).message); }
    setBusy("");
  };
  const create = async () => {
    const c = sb(); if (!c || !item) return;
    setBusy("create"); setMsg("");
    const { error } = await c.rpc("bm_post_create", {
      p_content_item: item.id, p_platforms: plats, p_scheduled_at: sofiaLocalToIso(when),
      p_caption: caption, p_hashtags: hashtags, p_cover_url: cover || "",
    });
    setBusy("");
    if (error) { setMsg(humanError(error.message)); return; }
    await onCreated();
  };
  const filtered = candidates.filter((c) => !q || `${c.title} ${c.client_name}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="bm-modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bm-modal pb-modal" role="dialog" aria-modal="true">
        <div className="bm-modal__header">
          <div className="pb-modal__head">
            {item && <button className="bm-btn bm-btn--ghost bm-btn--icon" onClick={() => setItem(null)} aria-label="Назад"><Icon name="back" /></button>}
            <div style={{ minWidth: 0 }}>
              <h3>{item ? item.title : "Нов пост"}</h3>
              <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-sm)" }}>{item ? item.client_name : "Избери видео с готов финал"}</span>
            </div>
          </div>
          <button className="bm-btn bm-btn--ghost bm-btn--icon" onClick={onClose} aria-label="Затвори"><Icon name="close" /></button>
        </div>
        <div className="bm-modal__body">
          {!item && (
            <div className="pb-form">
              <input className="bm-input" placeholder="Търси видео или клиент…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
              <div className="pb-pick">
                {filtered.map((c) => (
                  <button key={c.id} className="pb-pick__item" onClick={() => pick(c)}>
                    <Thumb url={c.cover_url || null} />
                    <div style={{ minWidth: 0 }}>
                      <div className="pb-title">{c.title}</div>
                      <div className="pb-target__sub">{c.client_name}{c.date ? " · " + new Date(c.date + "T12:00:00Z").toLocaleDateString("bg-BG", { day: "2-digit", month: "2-digit" }) : ""}{c.cover_url ? "" : " · без корица"}</div>
                    </div>
                  </button>
                ))}
                {filtered.length === 0 && <div className="pb-empty">Няма видеа с линк към финала, които да не са в графика.</div>}
              </div>
            </div>
          )}
          {item && (
            <div className="pb-editor">
              <div className="pb-preview">
                <PhonePreview cover={cover} handle={handle} caption={caption} hashtags={hashtags} />
                <CoverActions cover={cover} video={item.video_url} editable busy={busy === "cover"} onFile={onCover} />
              </div>
              <div className="pb-form">
                <WhenField when={when} setWhen={setWhen} nowMs={openedAt} defaultTime={defTime} />
                <div className="pb-section">
                  <span className="pb-section__t">Къде да излезе</span>
                  {ch.length === 0 && <span className="bm-text-subtle">Клиентът няма свързани акаунти.</span>}
                  {ch.map((c) => (
                    <label key={c.platform} className="pb-target pb-target--check">
                      <input type="checkbox" className="bm-checkbox" checked={plats.includes(c.platform)}
                        onChange={(e) => setPlats((p) => (e.target.checked ? [...p, c.platform] : p.filter((x) => x !== c.platform)))} />
                      <PlatIcon platform={c.platform} />
                      <div className="pb-target__main">
                        <span className="pb-target__name">{PLATFORM_LABEL[c.platform] || c.platform}</span>
                        <span className="pb-target__sub">{channelSub(c, c.platform)}</span>
                      </div>
                    </label>
                  ))}
                </div>
                <CaptionFields caption={caption} hashtags={hashtags} setCaption={setCaption} setHashtags={setHashtags} hasInstagram={plats.includes("instagram")} />
                {!cover && <div className="bm-alert bm-alert--warning">Качи корица — без нея не може да се насрочи.</div>}
                {msg && <div className="bm-alert bm-alert--danger">{msg}</div>}
              </div>
            </div>
          )}
        </div>
        <div className="bm-modal__footer pb-footer">
          <div className="pb-footer__right">
            <button className="bm-btn bm-btn--secondary" onClick={onClose}>Отказ</button>
            {item && (
              <button className="bm-btn bm-btn--primary" onClick={create} disabled={!cover || !plats.length || !when || !!busy}>
                {busy === "create" ? "Насрочвам…" : "Насрочи"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
