-- =============================================================
--  중개사 아이디 로그인 (2026-12-24)   broker_accounts.sql 다음에 한 번만 실행
--  · 로그인은 짧은 아이디, 이메일은 인증·비밀번호 찾기용. (이메일로도 로그인된다)
--  · 아이디: 영문 소문자로 시작, 소문자·숫자 4~20자. 중복 불가.
--  · 인증을 하루 넘게 안 한 신청이 잡고 있던 아이디는 다른 사람이 쓸 수 있다.
-- =============================================================
begin;
alter table public.broker_accounts add column login_id text check (login_id ~ '^[a-z][a-z0-9]{3,19}$');
create unique index broker_accounts_login_id on public.broker_accounts(login_id);

-- 중복 확인: ok / bad(형식) / used(사용 중)
create function public.check_login_id(p_id text) returns text
language sql stable security definer set search_path = '' as $fn$
  select case
    when p_id is null or p_id !~ '^[a-z][a-z0-9]{3,19}$' then 'bad'
    when p_id ~ '^(admin|manager|master|agugu|root|system|support|partner|operator|test)' then 'used'
    when exists (select 1 from public.broker_accounts b join auth.users u on u.id = b.user_id
                 where b.login_id = p_id and (u.email_confirmed_at is not null or u.created_at > now() - interval '1 day')) then 'used'
    else 'ok' end
$fn$;

create or replace function public.broker_form_write(p_user uuid, p_email text, p jsonb) returns void
language plpgsql security definer set search_path = '' as $fn$
declare la double precision; ln double precision; lid text := nullif(p->>'login_id','');
begin
  begin la := (p->>'lat')::double precision; ln := (p->>'lng')::double precision; exception when others then la := null; ln := null; end;
  if la is null or ln is null or la not between 32 and 40 or ln not between 123 and 133 then la := null; ln := null; end if;
  if lid is not null and exists (select 1 from public.broker_accounts where user_id = p_user and login_id is not null) then lid := null; end if;  -- 아이디는 처음 한 번만 정한다
  if lid is not null then
    if public.check_login_id(lid) <> 'ok' then raise exception '이미 쓰는 아이디이거나 쓸 수 없는 아이디입니다'; end if;
    delete from auth.users u using public.broker_accounts b where b.login_id = lid and u.id = b.user_id and u.id <> p_user and u.email_confirmed_at is null;
  end if;
  insert into public.broker_accounts as b (user_id, email, login_id, name, phone, office_name, reg_no, biz_no, addr, addr_detail, lat, lng, agree_version, marketing_agreed)
  values (p_user, left(coalesce(p_email,''),200), lid, public.clean_txt(p->>'name',50), public.clean_txt(p->>'phone',30),
          public.clean_txt(p->>'office_name',80), public.clean_txt(p->>'reg_no',50), public.clean_txt(p->>'biz_no',30),
          public.clean_txt(p->>'addr',200), public.clean_txt(p->>'addr_detail',100), la, ln,
          left(p->>'agree_version',20), coalesce(p->>'marketing_agreed','') = 'true')
  on conflict (user_id) do update set
    login_id = coalesce(b.login_id, excluded.login_id),
    name = excluded.name, phone = excluded.phone, office_name = excluded.office_name, reg_no = excluded.reg_no, biz_no = excluded.biz_no,
    addr = excluded.addr, addr_detail = excluded.addr_detail, lat = excluded.lat, lng = excluded.lng,
    status = 'pending', reject_memo = null, updated_at = now()
  where b.status <> 'approved';
end $fn$;

-- 아이디로 로그인: 비밀번호가 맞을 때만 이메일을 돌려준다(아이디만으로는 이메일을 알 수 없다).
-- 15분에 아이디당 10번, 같은 곳에서 30번 틀리면 'LOCK'. (이메일 로그인은 그대로 된다)
create table public.login_tries (k text primary key, fails int not null default 0, since timestamptz not null default now());
alter table public.login_tries enable row level security;
revoke all on public.login_tries from anon, authenticated;

create function public.broker_login_email(p_id text, p_pw text) returns text
language plpgsql volatile security definer set search_path = '' as $fn$
declare ip text; em text; hash text; ks text[]; bad boolean;
begin
  if p_id is null or p_id !~ '^[a-z][a-z0-9]{3,19}$' or p_pw is null or length(p_pw) > 72 then return null; end if;
  begin ip := current_setting('request.headers', true)::json->>'cf-connecting-ip'; exception when others then ip := null; end;
  ks := array['id:'||p_id, 'ip:'||coalesce(left(ip,60),'-')];
  delete from public.login_tries where since < now() - interval '15 minutes';
  insert into public.login_tries(k) select unnest(ks) order by 1 on conflict (k) do nothing;
  perform 1 from public.login_tries where k = any(ks) order by k for update;   -- 동시에 여러 번 찔러도 하나씩만
  select bool_or(fails >= case when k like 'id:%' then 10 else 30 end) into bad from public.login_tries where k = any(ks);
  if bad then return 'LOCK'; end if;
  select u.email, u.encrypted_password into em, hash from public.broker_accounts b join auth.users u on u.id = b.user_id where b.login_id = p_id;
  if em is not null and coalesce(hash,'') <> '' and extensions.crypt(p_pw, hash) = hash then
    delete from public.login_tries where k = ks[1]; return em;
  end if;
  update public.login_tries set fails = fails + 1 where k = any(ks);
  return null;
end $fn$;

revoke all on function public.check_login_id(text), public.broker_login_email(text,text) from public;
grant execute on function public.check_login_id(text), public.broker_login_email(text,text) to anon, authenticated;
revoke all on function public.broker_form_write(uuid, text, jsonb) from public, anon, authenticated;
commit;
