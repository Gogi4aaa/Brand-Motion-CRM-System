"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "./Icon";
import { Avatar } from "./Avatar";
import { useStore } from "./store";
import { fmtK, canAccess, memberTitle, inCurrentMonth } from "@/lib/data";
import { Money } from "@/components/MoneyLock";

// Отгоре е всекидневната работа на админа; отдолу — екипните неща, които с
// AI автоматизацията се ползват рядко.
const NAV: { href: string; label: string; icon: IconName; group?: "team" }[] = [
  { href: "/dashboard", label: "Днес", icon: "dashboard" },
  { href: "/clients", label: "Клиенти", icon: "clients" },
  { href: "/production", label: "Продукция", icon: "production" },
  { href: "/posts", label: "Публикации", icon: "video" },
  { href: "/pipeline", label: "Продажби", icon: "pipeline" },
  { href: "/invoices", label: "Фактури", icon: "invoices" },
  { href: "/analytics", label: "Анализи", icon: "analytics" },
  { href: "/bookings", label: "Снимачни дни", icon: "calendar", group: "team" },
  { href: "/payouts", label: "Възнаграждения", icon: "invoices", group: "team" },
  { href: "/team", label: "Екип", icon: "team", group: "team" },
];

export function Sidebar({ open = false, onClose }: { open?: boolean; onClose?: () => void }) {
  const pathname = usePathname();
  const { invoices, clients, currentUser, signOut, team, uploadMemberAvatar } = useStore();
  const me = team.find((m) => m.initials === currentUser.initials);
  const myTitle = me ? memberTitle(me) : currentUser.role;

  // Събрано ТОЗИ месец срещу целта (сборът от месечните такси на активните
  // клиенти) — реални числа вместо закования някога „Юни · 72%“.
  const collected = invoices.filter((i) => i.status === "paid" && inCurrentMonth(i.paid_at)).reduce((a, b) => a + b.amount, 0);
  // Целта = договореното от всички клиенти, по които работим (не само „Активен“).
  const target = clients.filter((c) => !c.archived_at && c.status !== "Churned" && c.engagement !== "project").reduce((a, b) => a + b.mrr, 0);
  const pct = target > 0 ? Math.min(100, Math.round((collected / target) * 100)) : null;
  const monthName = new Date().toLocaleDateString("bg-BG", { month: "long" });

  return (
    <aside className={"bm-sidebar" + (open ? " bm-sidebar--open" : "")}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--bm-space-3)", padding: "var(--bm-space-2)" }}>
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: "var(--bm-radius-md)",
            background: "linear-gradient(135deg, var(--bm-brand-500), var(--bm-brand-700))",
            display: "grid",
            placeItems: "center",
            color: "#fff",
            fontWeight: 700,
          }}
        >
          B
        </div>
        <span style={{ fontWeight: 700, letterSpacing: "var(--bm-tracking-tight)", fontSize: "var(--bm-text-base)" }}>
          BrandMotion
        </span>
      </div>

      <nav className="bm-nav bm-noscrollbar">
        <span
          style={{
            fontSize: "var(--bm-text-xs)",
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: "var(--bm-tracking-wide)",
            color: "var(--bm-text-subtle)",
            padding: "0 var(--bm-space-3) var(--bm-space-1)",
          }}
        >
          Работно пространство
        </span>
        {NAV.filter((item) => canAccess(currentUser.level, item.href.replace("/", ""))).map((item, i, list) => {
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          const firstTeam = currentUser.isAdmin && item.group === "team" && list[i - 1]?.group !== "team";
          return (
            <React.Fragment key={item.href}>
              {firstTeam && (
                <span style={{ fontSize: "var(--bm-text-xs)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "var(--bm-tracking-wide)", color: "var(--bm-text-subtle)", padding: "var(--bm-space-4) var(--bm-space-3) var(--bm-space-1)" }}>Екип</span>
              )}
              <Link href={item.href} onClick={onClose} className={"bm-nav__item" + (active ? " bm-nav__item--active" : "")}>
                <Icon name={item.icon} /> {item.label}
              </Link>
            </React.Fragment>
          );
        })}
      </nav>

      <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: "var(--bm-space-3)" }}>
        {currentUser.isAdmin && (
        <div
          style={{
            background: "var(--bm-surface-2)",
            borderRadius: "var(--bm-radius-lg)",
            padding: "var(--bm-space-4)",
            display: "flex",
            flexDirection: "column",
            gap: "var(--bm-space-2)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <span style={{ fontSize: "var(--bm-text-xs)", color: "var(--bm-text-subtle)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "var(--bm-tracking-wide)" }}>
              Събрано · {monthName}
            </span>
            {pct !== null && <span style={{ fontSize: "var(--bm-text-xs)", color: "var(--bm-success-600)", fontWeight: 700 }} title="Спрямо сбора от месечните такси на активните клиенти">{pct}%</span>}
          </div>
          <div style={{ fontSize: "var(--bm-text-xl)", fontWeight: 700, letterSpacing: "var(--bm-tracking-tight)" }}><Money>{fmtK(collected)}</Money></div>
          <div className="bm-progress">
            <div className="bm-progress__bar" style={{ width: (pct ?? 0) + "%" }} />
          </div>
        </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: "var(--bm-space-3)", padding: "var(--bm-space-3)", borderTop: "1px solid var(--bm-border)" }}>
          {/* Клик върху собствения аватар = смяна на профилната снимка. Единственият
              път за това извън /team, която сътрудниците не виждат. */}
          {me ? (
            <label className="tm-avatar-edit" title="Смени профилна снимка">
              <Avatar initials={currentUser.initials} size="md" />
              <span className="tm-avatar-edit__cam" aria-hidden="true">📷</span>
              <input
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMemberAvatar(me.id, f); e.currentTarget.value = ""; }}
              />
            </label>
          ) : (
            <Avatar initials={currentUser.initials} size="md" />
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: "var(--bm-text-sm)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{currentUser.name}</div>
            <div className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>{myTitle}</div>
          </div>
          <button className="bm-btn bm-btn--ghost bm-btn--icon" onClick={signOut} aria-label="Изход" title="Изход">
            <Icon name="back" size={16} />
          </button>
        </div>
      </div>
    </aside>
  );
}
