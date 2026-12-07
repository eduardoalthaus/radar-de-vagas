-- Filtro para quem não tem graduação/pós-graduação na área: oculta vagas que exigem diploma
alter table public.perfil_busca
  add column if not exists sem_graduacao boolean not null default false;
