"use client";

import { useStore } from "@/components/store";
import { Avatar } from "@/components/Avatar";
import { Money } from "@/components/MoneyLock";
import { PRODUCTION_ROLES, ROLE_LABELS, memberTitle, videoPriceFor, type AccessRole } from "@/lib/data";

const ROLE_HELP: Record<AccessRole, string> = {
  admin: "Пълен достъп до всичко, вкл. фактури и анализи.",
  manager: "Разпределя работата: задачи, продукция, съдържание, социални и екип. Без пари, фактури, клиентска база и сделки.",
  worker: "Само своите задачи, съдържание и продукция за зачислените клиенти. Без финанси.",
};

export default function TeamPage() {
  const { team, tasks, clients, usingMock, currentUser, updateMemberRole, updateMemberRoles, updateMemberClients, uploadMemberAvatar, removeMemberAvatar, setMemberRate, setVideoRate, videoRates, deleteMember, approveMember, openModal } = useStore();
  // Показваната тарифа: общият ред във video_rates (0046), инак старата ставка.
  const rateOf = (m: { id: string; pay_rate?: number }) => videoPriceFor(videoRates, m.id, "", null, m.pay_rate ?? 15);
  // Новите регистрации чакат одобрение; в основната таблица влизат само одобрените.
  const pending = team.filter((m) => m.approved === false);
  const members = team.filter((m) => m.approved !== false);

  const toggleRole = (memberId: string, roles: string[], roleId: string) => {
    const next = roles.includes(roleId) ? roles.filter((r) => r !== roleId) : [...roles, roleId];
    updateMemberRoles(memberId, next);
  };

  const toggleClient = (memberId: string, clientIds: string[], clientId: string) => {
    const next = clientIds.includes(clientId) ? clientIds.filter((c) => c !== clientId) : [...clientIds, clientId];
    updateMemberClients(memberId, next);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-5)" }}>
      <div>
        <h1>Екип и достъп</h1>
        <p className="bm-text-muted" style={{ margin: "4px 0 0" }}>
          {team.length} {team.length === 1 ? "член" : "членове"}{usingMock ? " · демо данни" : ""}. Новите потребители влизат като „Сътрудник“, докато не им смениш ролята.
        </p>
      </div>

      {currentUser.isAdmin && (
        <div className="bm-alert bm-alert--info" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-1)" }}>
          <div style={{ fontSize: "var(--bm-text-sm)" }}>• <b>Администратор</b> — {ROLE_HELP.admin}</div>
          <div style={{ fontSize: "var(--bm-text-sm)" }}>• <b>Мениджър</b> — {ROLE_HELP.manager}</div>
          <div style={{ fontSize: "var(--bm-text-sm)" }}>• <b>Сътрудник</b> — {ROLE_HELP.worker}</div>
        </div>
      )}

      {currentUser.isAdmin && pending.length > 0 && (
        <div className="bm-card" style={{ border: "1px solid var(--bm-warning-500)" }}>
          <div className="bm-card__header"><h3>Чакащи одобрение</h3><span className="bm-badge bm-badge--warning">{pending.length}</span></div>
          <div className="bm-card__body" style={{ display: "flex", flexDirection: "column", gap: "var(--bm-space-3)" }}>
            {pending.map((m) => (
              <div key={m.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--bm-space-3)", flexWrap: "wrap", borderBottom: "1px solid var(--bm-border)", paddingBottom: "var(--bm-space-3)" }}>
                <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <Avatar initials={m.initials} />
                  <span style={{ minWidth: 0 }}>
                    <span style={{ fontWeight: 600, fontSize: "var(--bm-text-sm)", display: "block" }}>{m.name}</span>
                    <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>{m.email}</span>
                  </span>
                </span>
                <span style={{ display: "flex", gap: "var(--bm-space-2)" }}>
                  <button className="bm-btn bm-btn--primary bm-btn--sm" onClick={() => approveMember(m.id)} title="Одобрява акаунта и изпраща валидиращия имейл">Одобри</button>
                  <button className="bm-btn bm-btn--ghost bm-btn--sm" onClick={() => openModal({ kind: "confirm", title: "Отказване на заявка?", message: `Изтрий заявката на ${m.name} (${m.email})? Акаунтът се премахва завинаги.`, confirmLabel: "Изтрий", onConfirm: () => deleteMember(m.id) })}>Откажи</button>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bm-table-wrap">
        <table className="bm-table">
          <thead><tr><th>Член</th><th>Ниво на достъп</th><th>Роли в продукция</th>{currentUser.isAdmin && <th>Достъп до клиенти</th>}{currentUser.isAdmin && <th className="bm-table__num" title="Дефолтна ставка на видео — попълва се автоматично при насрочване">Ставка (€)</th>}<th className="bm-table__num">Отворени задачи</th>{currentUser.isAdmin && <th />}</tr></thead>
          <tbody>
            {members.map((m) => {
              const open = tasks.filter((t) => t.assignee === m.initials && t.status !== "done").length;
              const isMe = m.initials === currentUser.initials;
              return (
                <tr key={m.id}>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: "var(--bm-space-3)" }}>
                      {(currentUser.isAdmin || isMe) ? (
                        <label className="tm-avatar-edit" title="Смени профилна снимка">
                          <Avatar initials={m.initials} />
                          <span className="tm-avatar-edit__cam" aria-hidden="true">📷</span>
                          <input
                            type="file"
                            accept="image/*"
                            style={{ display: "none" }}
                            onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMemberAvatar(m.id, f); e.currentTarget.value = ""; }}
                          />
                        </label>
                      ) : (
                        <Avatar initials={m.initials} />
                      )}
                      <div>
                        <div style={{ fontWeight: 600 }}>{m.name} {isMe && <span className="bm-text-subtle" style={{ fontWeight: 400 }}>(вие)</span>}</div>
                        <div className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>
                          {m.initials} · {memberTitle(m)}
                          {(currentUser.isAdmin || isMe) && m.avatar_url && (
                            <> · <button className="tm-avatar-remove" onClick={() => removeMemberAvatar(m.id)}>махни снимката</button></>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    {currentUser.isAdmin ? (
                      <select className="bm-select" style={{ width: "auto", minWidth: 140 }} value={m.role} disabled={isMe} title={isMe ? "Не можеш да смениш своята роля" : ""} onChange={(e) => updateMemberRole(m.id, e.target.value as AccessRole)}>
                        <option value="admin">{ROLE_LABELS.admin}</option>
                        <option value="manager">{ROLE_LABELS.manager}</option>
                        <option value="worker">{ROLE_LABELS.worker}</option>
                      </select>
                    ) : (
                      <span className={"bm-badge " + (m.role === "admin" ? "bm-badge--brand" : m.role === "manager" ? "bm-badge--info" : "bm-badge--neutral")}>{ROLE_LABELS[m.role]}</span>
                    )}
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {PRODUCTION_ROLES.map((r) => {
                        const on = (m.roles || []).includes(r.id);
                        if (!currentUser.isAdmin) return on ? <span key={r.id} className="bm-badge bm-badge--brand">{r.label}</span> : null;
                        return (
                          <button key={r.id} onClick={() => toggleRole(m.id, m.roles || [], r.id)} className={"bm-badge " + (on ? "bm-badge--brand" : "bm-badge--neutral")} style={{ cursor: "pointer", border: "none" }}>{r.label}</button>
                        );
                      })}
                      {!currentUser.isAdmin && (m.roles || []).length === 0 && <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>—</span>}
                    </div>
                  </td>
                  {currentUser.isAdmin && (
                  <td>
                    {m.role === "admin" ? (
                      <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>всички</span>
                    ) : (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", maxWidth: 320 }}>
                        {clients.map((c) => {
                          const on = (m.client_ids || []).includes(c.id);
                          if (!currentUser.isAdmin) return on ? <span key={c.id} className="bm-badge bm-badge--info">{c.name}</span> : null;
                          return (
                            <button key={c.id} onClick={() => toggleClient(m.id, m.client_ids || [], c.id)} className={"bm-badge " + (on ? "bm-badge--info" : "bm-badge--neutral")} style={{ cursor: "pointer", border: "none" }}>{c.name}</button>
                          );
                        })}
                        {(m.client_ids || []).length === 0 && (
                          <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)", alignSelf: "center" }}>{m.role === "worker" ? "няма достъп" : "всички (без ограничение)"}</span>
                        )}
                      </div>
                    )}
                  </td>
                  )}
                  {currentUser.isAdmin && (
                    <td className="bm-table__num">
                      {m.role === "admin" ? (
                        <span className="bm-text-subtle" style={{ fontSize: "var(--bm-text-xs)" }}>—</span>
                      ) : (
                        <Money><input
                          type="number" step="0.01" min="0"
                          defaultValue={rateOf(m)}
                          key={rateOf(m)}
                          onBlur={(e) => { const v = parseFloat(e.currentTarget.value); if (!Number.isNaN(v) && v !== (rateOf(m))) { setMemberRate(m.id, v); setVideoRate(m.id, v); } }}
                          style={{ width: 74, textAlign: "right", padding: "4px 6px", border: "1px solid var(--bm-border)", borderRadius: "var(--bm-radius-sm)", background: "var(--bm-surface)", color: "var(--bm-text)" }}
                          title="Тарифа по подразбиране на видео. Отделните роли и клиенти могат да имат своя цена."
                        /></Money>
                      )}
                    </td>
                  )}
                  <td className="bm-table__num">{open}</td>
                  {currentUser.isAdmin && (
                    <td style={{ textAlign: "right" }}>
                      {!isMe && (
                        <button
                          className="bm-btn bm-btn--ghost bm-btn--sm"
                          title="Изтрива акаунта завинаги — за нежелани регистрации"
                          onClick={() => openModal({ kind: "confirm", title: "Изтриване на акаунт?", message: `Изтрий акаунта на ${m.name}? Той няма да може да влиза повече. Действието е необратимо.`, confirmLabel: "Изтрий акаунта", onConfirm: () => deleteMember(m.id) })}
                        >Премахни</button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
            {members.length === 0 && <tr><td colSpan={currentUser.isAdmin ? 7 : 4} style={{ textAlign: "center", color: "var(--bm-text-subtle)", padding: "var(--bm-space-8)" }}>Все още няма членове.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
