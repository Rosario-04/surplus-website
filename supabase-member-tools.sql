-- Household money snapshots and monthly check-ins.
-- Safe to run on its own when public.members and public.erase_ended_member_profile
-- already exist. Running it again is safe.
--
-- Members enter monthly amounts, or one paycheck plus how often it is paid.
-- A household can have several income lines. Yearly totals are calculated in
-- the app, not stored as something the member typed.
-- Only the server service role can read or write these tables.

create table if not exists public.member_money_snapshots (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  household_type text not null,
  money_split text,
  answers jsonb not null default '{}'::jsonb,
  plan jsonb not null default '{}'::jsonb,
  plan_version integer not null default 1,
  detail_level text not null default 'incomplete',
  created_at timestamptz not null default now(),
  constraint member_money_snapshots_household_type_check
    check (household_type in ('just_me', 'with_partner')),
  constraint member_money_snapshots_money_split_check
    check (
      (household_type = 'just_me' and money_split is null)
      or (
        household_type = 'with_partner'
        and money_split in ('share_everything', 'split_some', 'separate')
      )
    ),
  constraint member_money_snapshots_answers_object_check
    check (jsonb_typeof(answers) = 'object'),
  constraint member_money_snapshots_plan_object_check
    check (jsonb_typeof(plan) = 'object'),
  constraint member_money_snapshots_lists_check
    check (
      jsonb_typeof(answers -> 'income') = 'array'
      and jsonb_typeof(answers -> 'bills') = 'array'
      and jsonb_typeof(answers -> 'debts') = 'array'
    ),
  constraint member_money_snapshots_no_yearly_keys_check
    check (
      not answers ?| array[
        'yearly',
        'perYear',
        'per_year',
        'annual',
        'yearlyAmount',
        'usualCheck',
        'lowestCheck',
        'paycheck'
      ]
    ),
  constraint member_money_snapshots_plan_version_check
    check (plan_version >= 1),
  constraint member_money_snapshots_detail_level_check
    check (detail_level in ('incomplete', 'quick', 'detailed'))
);

create index if not exists member_money_snapshots_member_created_idx
  on public.member_money_snapshots (member_id, created_at desc);

comment on table public.member_money_snapshots is
  'One row each time a member saves a household money snapshot. The latest row is the current plan.';
comment on column public.member_money_snapshots.answers is
  'Household answers. Income is a list of streams. Amounts are monthly, except a stream amount, which is one paycheck or a monthly average when pay varies.';
comment on column public.member_money_snapshots.detail_level is
  'quick is a rough snapshot. detailed means bills, debts, set-asides, or a retirement-match answer were added. incomplete means a paycheck or the bill total is still missing.';
comment on column public.member_money_snapshots.money_split is
  'Blank for Just me. With a partner this version writes share_everything or separate. split_some is allowed so a later version can use it without a new migration.';

create table if not exists public.member_checkins (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  month date not null,
  debt_total numeric(12, 2),
  savings_total numeric(12, 2),
  side_income numeric(12, 2),
  take_home numeric(12, 2),
  by_person jsonb,
  win text,
  share_win boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint member_checkins_member_month_key unique (member_id, month),
  constraint member_checkins_month_is_first_check
    check (month = date_trunc('month', month)::date),
  constraint member_checkins_debt_total_check
    check (debt_total is null or debt_total >= 0),
  constraint member_checkins_savings_total_check
    check (savings_total is null or savings_total >= 0),
  constraint member_checkins_side_income_check
    check (side_income is null or side_income >= 0),
  constraint member_checkins_take_home_check
    check (take_home is null or take_home >= 0),
  constraint member_checkins_by_person_check
    check (by_person is null or jsonb_typeof(by_person) = 'object'),
  constraint member_checkins_win_length_check
    check (win is null or char_length(win) <= 280)
);

comment on column public.member_checkins.debt_total is
  'Debt still owed at this monthly check-in, in dollars.';
comment on column public.member_checkins.savings_total is
  'Cash savings at this monthly check-in, in dollars.';
comment on column public.member_checkins.side_income is
  'Side income for this month, in dollars. Not a yearly total.';
comment on column public.member_checkins.take_home is
  'Take-home pay for this month, in dollars. Not a yearly total.';
comment on column public.member_checkins.by_person is
  'Optional me and partner amounts for this same month. Not yearly totals.';


create table if not exists public.member_plan_settings (
  member_id uuid primary key references public.members (id) on delete cascade,
  last_checkin_at timestamptz,
  checkin_reminder text not null default 'email',
  updated_at timestamptz not null default now(),
  constraint member_plan_settings_reminder_check
    check (checkin_reminder in ('email', 'off'))
);

comment on table public.member_plan_settings is
  'One row per member for the monthly check-in reminder. This table does not send email.';
comment on column public.member_plan_settings.last_checkin_at is
  'When the member last saved a monthly check-in.';
comment on column public.member_plan_settings.checkin_reminder is
  'email or off. New rows default to email. Sending the reminder is a later change.';

alter table public.member_money_snapshots enable row level security;
alter table public.member_checkins enable row level security;
alter table public.member_plan_settings enable row level security;
alter table public.member_money_snapshots force row level security;
alter table public.member_checkins force row level security;
alter table public.member_plan_settings force row level security;

revoke all on table public.member_money_snapshots from public;
revoke all on table public.member_money_snapshots from anon;
revoke all on table public.member_money_snapshots from authenticated;
revoke all on table public.member_checkins from public;
revoke all on table public.member_checkins from anon;
revoke all on table public.member_checkins from authenticated;
revoke all on table public.member_plan_settings from public;
revoke all on table public.member_plan_settings from anon;
revoke all on table public.member_plan_settings from authenticated;

grant select, insert, update, delete on table public.member_money_snapshots to service_role;
grant select, insert, update, delete on table public.member_checkins to service_role;
grant select, insert, update, delete on table public.member_plan_settings to service_role;

-- The member row stays locked so a renewal cannot land between the check and the delete.
create or replace function public.erase_ended_member_profile(
  p_member_id uuid,
  p_now timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  locked public.members%rowtype;
  removed_count integer;
begin
  select *
  into locked
  from public.members
  where id = p_member_id
  for update;

  if not found then
    return false;
  end if;

  if locked.subscription_status is distinct from 'canceled' then
    return false;
  end if;

  if locked.current_period_end is not null and locked.current_period_end > p_now then
    return false;
  end if;

  delete from public.member_auth_tokens where member_id = p_member_id;
  delete from public.member_sessions where member_id = p_member_id;
  delete from public.discord_role_revocations where member_id = p_member_id;
  delete from public.discord_sync_leases where member_id = p_member_id;
  delete from public.referral_events
  where referrer_member_id = p_member_id
     or referred_member_id = p_member_id;
  delete from public.analytics_events where member_id = p_member_id;
  delete from public.member_money_snapshots where member_id = p_member_id;
  delete from public.member_checkins where member_id = p_member_id;
  delete from public.member_plan_settings where member_id = p_member_id;

  delete from public.members
  where id = p_member_id
    and subscription_status = 'canceled'
    and (current_period_end is null or current_period_end <= p_now);

  get diagnostics removed_count = row_count;
  return removed_count = 1;
end;
$$;

revoke all on function public.erase_ended_member_profile(uuid, timestamptz) from public;
revoke all on function public.erase_ended_member_profile(uuid, timestamptz) from anon;
revoke all on function public.erase_ended_member_profile(uuid, timestamptz) from authenticated;
grant execute on function public.erase_ended_member_profile(uuid, timestamptz) to service_role;
