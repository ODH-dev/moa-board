-- 모아보드 Supabase 설정. Supabase 대시보드 → SQL Editor 에 전체를 붙여 넣고 한 번 실행한다.

create table public.boards (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  description text check (char_length(description) <= 200),
  created_at timestamptz not null default now()
);

create table public.cards (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards on delete cascade,
  author_name text not null check (char_length(author_name) between 1 and 20),
  content text not null check (char_length(content) between 1 and 1000),
  color text not null check (color in ('butter', 'peach', 'mint', 'sky', 'lilac', 'paper')),
  image_path text check (image_path ~ ('^' || board_id::text || '/[0-9a-f-]{36}\.jpg$')),
  created_at timestamptz not null default now()
);
create index on public.cards (board_id, created_at desc);

-- 권한: 표를 직접 읽는 것은 보드 주인만. 참여자는 아래 함수로 보드 id를 알아야 읽는다.
alter table public.boards enable row level security;
alter table public.cards enable row level security;

revoke all on public.boards, public.cards from anon, authenticated;
grant select on public.boards, public.cards to authenticated;
grant insert (title, description) on public.boards to authenticated;
grant insert (board_id, author_name, content, color, image_path) on public.cards to anon, authenticated;
grant delete on public.cards to authenticated;

create policy "내 보드 읽기" on public.boards for select to authenticated using (owner = auth.uid());
create policy "내 보드 만들기" on public.boards for insert to authenticated with check (owner = auth.uid());

create policy "누구나 카드 붙이기" on public.cards for insert to anon, authenticated with check (true);
create policy "주인만 카드 읽기" on public.cards for select to authenticated
  using (exists (select 1 from public.boards b where b.id = board_id and b.owner = auth.uid()));
create policy "주인만 카드 지우기" on public.cards for delete to authenticated
  using (exists (select 1 from public.boards b where b.id = board_id and b.owner = auth.uid()));

create function public.get_board(p_id uuid)
returns table (id uuid, title text, description text, is_owner boolean)
language sql stable security definer set search_path = '' as $$
  select b.id, b.title, b.description, coalesce(b.owner = auth.uid(), false)
  from public.boards b where b.id = p_id
$$;

create function public.list_cards(p_board uuid)
returns setof public.cards
language sql stable security definer set search_path = '' as $$
  select * from public.cards c where c.board_id = p_board order by c.created_at desc limit 300
$$;

-- 카드가 생기거나 지워지면 그 보드를 보는 화면에 신호만 보낸다 (내용은 화면이 list_cards로 다시 읽는다)
create function public.notify_board()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'changed', 'board:' || coalesce(new.board_id, old.board_id)::text, false);
  return null;
end $$;

create trigger cards_changed after insert or delete on public.cards
  for each row execute function public.notify_board();

-- 사진 저장 공간: 512KB 이하 JPEG만. 앱은 올리기 전에 긴 변 800px로 줄인다.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 524288, array['image/jpeg']);

create function public.board_exists(p_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.boards b where b.id::text = p_id)
$$;

create policy "있는 보드에 사진 올리기" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'photos' and public.board_exists((storage.foldername(name))[1]));
create policy "주인만 사진 조회" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and exists (
    select 1 from public.boards b where b.id::text = (storage.foldername(name))[1] and b.owner = auth.uid()));
create policy "주인만 사진 지우기" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and exists (
    select 1 from public.boards b where b.id::text = (storage.foldername(name))[1] and b.owner = auth.uid()));
