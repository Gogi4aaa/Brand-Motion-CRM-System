-- ============================================================================
-- 0067 — ПРОДАЖБИ: Discovery call + задачи със срок по потенциалните клиенти
--
-- За хората преди офертата: да се вижда кога е разговорът, какво трябва да се
-- свърши за тях и до кога.
--   * leads.stage приема и 'discovery' (колона „Discovery call" след
--     „Потенциални клиенти")
--   * leads.discovery_at — дата и час на разговора
--   * leads.notes        — бележки от разговора (нужди, бюджет, кой решава)
--   * lead_tasks         — задачи по сделката със срок и отметка „готово"
-- Само добавя; не мести нито една сделка. Идемпотентна.
-- ============================================================================

alter table leads drop constraint if exists leads_stage_check;
alter table leads add constraint leads_stage_check
  check (stage in ('new', 'discovery', 'meeting', 'proposal', 'won', 'lost', 'waiting'));

alter table leads add column if not exists discovery_at timestamptz;
alter table leads add column if not exists notes text not null default '';

create table if not exists lead_tasks (
  id         uuid primary key default gen_random_uuid(),
  lead_id    text not null references leads(id) on delete cascade,
  title      text not null check (length(trim(title)) > 0),
  due_date   date,
  done       boolean not null default false,
  done_at    timestamptz,
  created_by text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists lead_tasks_lead_idx on lead_tasks (lead_id);
create index if not exists lead_tasks_open_due_idx on lead_tasks (due_date) where not done;

-- Достъп като при сделките: само администратор.
alter table lead_tasks enable row level security;
drop policy if exists "lead_tasks admin" on lead_tasks;
create policy "lead_tasks admin" on lead_tasks for all using (is_admin()) with check (is_admin());
grant select, insert, update, delete on lead_tasks to authenticated;

-- „Готово" печата кога е свършено; връщането го чисти.
create or replace function public.bm_lead_task_done()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.done and (tg_op = 'INSERT' or not old.done) then
    new.done_at := coalesce(new.done_at, now());
  elsif not new.done then
    new.done_at := null;
  end if;
  return new;
end $$;
drop trigger if exists trg_bm_lead_task_done on lead_tasks;
create trigger trg_bm_lead_task_done before insert or update on lead_tasks
  for each row execute function public.bm_lead_task_done();
