// Панел „Публикации“ — типове и помощни функции (данните идват от RPC bm_posts_list в Supabase).

export type MetaRow = {
  platform: "facebook" | "instagram";
  status: "queued" | "processing" | "publishing" | "published" | "failed" | "cancelled";
  permalink: string | null;
  error: string | null;
  page_id: string | null;
  ig_id: string | null;
  published_at: string | null;
};

export type Post = {
  id: string;
  status: string;
  client_id: string;
  client_name: string | null;
  content_item_id: string;
  title: string | null;
  video_url: string | null;
  cover_url: string | null;
  caption: string | null;
  hashtags: string | null;
  platforms: string[];
  scheduled_at: string | null;
  published_urls: Record<string, string> | null;
  error: string | null;
  zernio_post_id: string | null;
  zernio_sync: boolean;
  meta: boolean;
  verified_at: string | null;
  updated_at: string;
  meta_posts: MetaRow[];
};

export type Channel = {
  client_id: string;
  platform: string;
  provider: "meta" | "zernio";
  handle: string | null;
  page_id: string | null;
  account_id: string | null;
  default_time: string | null;
};

export type Candidate = {
  id: string;
  title: string | null;
  client_id: string;
  client_name: string | null;
  date: string | null;
  video_url: string | null;
  cover_url: string | null;
  caption: string | null;
  hashtags: string | null;
};

export type PostsData = { posts: Post[]; channels: Channel[]; candidates: Candidate[]; meta_publish: string | null };

export const PLATFORM_LABEL: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
};

export const TZ = "Europe/Sofia";

// --- време: всичко в CRM-а е по София, независимо от часовата зона на браузъра ---
function tzOffsetMs(date: Date): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(date)
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - date.getTime();
}
/** "2026-11-21T11:30" (София) -> ISO UTC */
export function sofiaLocalToIso(local: string): string {
  const guess = new Date(local + ":00Z");
  const off = tzOffsetMs(new Date(guess.getTime() - tzOffsetMs(guess)));
  return new Date(guess.getTime() - off).toISOString();
}
/** ISO -> "2026-11-21T11:30" (София) за <input type="datetime-local"> */
export function isoToSofiaLocal(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() + tzOffsetMs(d)).toISOString().slice(0, 16);
}
export function fmtWhen(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("bg-BG", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export type PlatformState = { label: string; tone: "success" | "info" | "warning" | "danger" | "neutral"; link?: string; note?: string };

/** Състояние на поста за всяка платформа поотделно. */
export function platformState(p: Post, platform: string): PlatformState {
  const m = p.meta_posts.find((r) => r.platform === platform);
  const url = p.published_urls?.[platform];
  if (m) {
    switch (m.status) {
      case "published": return { label: "Публикувано", tone: "success", link: m.permalink || url };
      case "failed": return { label: "Грешка", tone: "danger", note: m.error || undefined };
      case "cancelled": return { label: "Отменено", tone: "neutral" };
      case "processing": return { label: "Подготвя се", tone: "info" };
      case "publishing": return { label: "Публикува се", tone: "info" };
      default: return { label: "Насрочено", tone: "info" };
    }
  }
  if (url) return { label: "Публикувано", tone: "success", link: url };
  if (p.status === "cancelled") return { label: "Отменено", tone: "neutral" };
  if (p.status === "failed") return { label: "Грешка", tone: "danger", note: p.error || undefined };
  if (p.status === "published") return { label: "Публикувано", tone: "success" };
  if (p.zernio_sync) return { label: "Синхронизира се", tone: "warning", note: "Чака Mac-а да обнови поста в Zernio" };
  if (p.zernio_post_id && p.status === "scheduled") return { label: "Насрочено", tone: "info" };
  if (p.status === "cancel_requested") return { label: "Отменя се", tone: "warning" };
  return { label: "Чака подготовка", tone: "neutral" };
}

export const STATUS_TABS = [
  { key: "scheduled", label: "Насрочени", match: (p: Post) => ["scheduled", "cancel_requested", "auto_preparing", "scheduling"].includes(p.status) && !hasProblem(p) },
  { key: "published", label: "Публикувани", match: (p: Post) => p.status === "published" && !hasProblem(p) },
  { key: "problems", label: "Проблеми", match: (p: Post) => hasProblem(p) },
  { key: "waiting", label: "Чакат подготовка", match: (p: Post) => ["new", "preparing", "awaiting_approval", "approved", "revising"].includes(p.status) },
  { key: "cancelled", label: "Отменени", match: (p: Post) => ["cancelled", "rejected"].includes(p.status) },
] as const;

export function hasProblem(p: Post): boolean {
  return p.status === "failed" || (!!p.error && p.status !== "cancelled") || p.meta_posts.some((m) => m.status === "failed");
}

export function countHashtags(text: string): number {
  return (text.match(/#[\p{L}\p{N}_]+/gu) || []).length;
}

export const ERROR_TEXT: Record<string, string> = {
  forbidden: "Нямаш права за това (само администратор).",
  not_scheduled: "Постът вече не е насрочен.",
  too_late: "Твърде късно — постът се публикува до минути.",
  time_in_past: "Часът трябва да е поне 3 минути напред.",
  bad_cover: "Корицата трябва да е качена тук (в хранилището на CRM-а).",
  no_video: "Видеото няма линк към финала (Drive).",
  no_platforms: "Избери поне една платформа.",
  already_queued: "Това видео вече е в графика.",
};
export function humanError(msg: string): string {
  for (const [k, v] of Object.entries(ERROR_TEXT)) if (msg.includes(k)) return v;
  if (msg.includes("no_channel_")) return "Клиентът няма свързан акаунт за " + (PLATFORM_LABEL[msg.split("no_channel_")[1]?.trim()] || "тази платформа") + ".";
  return msg;
}

/** Смалява/конвертира корицата до JPEG (макс. 1080×1920) в браузъра. */
export async function toCoverJpeg(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("Файлът не е снимка."));
      i.src = url;
    });
    const scale = Math.min(1, 1080 / img.width, 1920 / img.height);
    const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d")!.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Не успях да обработя снимката."))), "image/jpeg", 0.9));
  } finally {
    URL.revokeObjectURL(url);
  }
}
