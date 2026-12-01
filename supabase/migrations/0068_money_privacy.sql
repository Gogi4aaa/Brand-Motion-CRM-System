-- ============================================================================
-- 0068 — ПАРИТЕ СЕ ВИЖДАТ САМО ОТ АДМИНИСТРАТОРА (и на ниво база)
--
-- Досега сътрудник/мениджър не виждаше суми на клиенти по екраните, но можеше
-- да ги прочете от базата: clients.mrr идваше с всеки ред на клиент, до който
-- има достъп. Тук това се затваря.
--   1. clients.mrr — колоната не се чете директно от никого през API-то.
--      Админът я получава през изгледа v_client_money (редове само при is_admin()).
--      Останалите колони на clients се четат както досега.
--   2. client_package_history (цена на пакета по месеци) — четене само за админ.
--   3. bm_video_price() — вътрешна функция (ставка на човек); вече не може да се
--      вика отвън. Вътрешните функции, които я ползват, работят както преди.
-- Не се трият и не се променят данни. Идемпотентна.
--
-- ВНИМАНИЕ: прилага се СЛЕД като кодът с изричния списък колони е качен —
-- старият код чете clients със select("*") и ще спре да зарежда клиентите.
-- Нова колона в clients трябва да получи: grant select (колона) on clients to authenticated;
-- ============================================================================

-- 1. clients.mrr -------------------------------------------------------------
create or replace view public.v_client_money as
  select c.id, c.mrr from public.clients c where public.is_admin();
revoke all on public.v_client_money from anon, public;
grant select on public.v_client_money to authenticated;

revoke select on public.clients from anon, authenticated;
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'clients' and column_name <> 'mrr';
  execute format('grant select (%s) on public.clients to authenticated', cols);
end $$;

-- 2. История на пакета (цена) -------------------------------------------------
drop policy if exists "pkg read" on public.client_package_history;
create policy "pkg read" on public.client_package_history for select using (public.is_admin());

-- 3. Ставка на човек -----------------------------------------------------------
revoke execute on function public.bm_video_price(uuid, text, text) from public, anon, authenticated;
