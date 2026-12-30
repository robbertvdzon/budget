-- Een post waarvan je wilt uitzoeken of er op te besparen valt (een mobiel abonnement bijvoorbeeld), met een notitie.
alter table post add column save_check boolean not null default false;
alter table post add column save_note varchar(300) not null default '';
