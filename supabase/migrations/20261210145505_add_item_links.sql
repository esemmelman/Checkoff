alter table public.checkoff_todo_items_v1
  add column checkoff_links jsonb not null default '[]'::jsonb,
  add constraint checkoff_links_array_v1 check (jsonb_typeof(checkoff_links) = 'array');
